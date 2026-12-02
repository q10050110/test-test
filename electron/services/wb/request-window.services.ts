import { app, type Session } from 'electron'
import { randomUUID } from 'node:crypto'
import { BrowserWindowService } from '../common/browser-window.services.js'
import { executePageJavaScript } from '../common/page-readiness.services.js'
import { TaskScope } from '../common/task-scope.services.js'
import {
  WbRequestRecovery,
  type WbResponse,
  type WbTransport,
} from './request-recovery.services.js'
import type { VerificationState } from '../ozon/request-window.services.js'
import { WB_REFRESH_SCRIPT } from './request-scripts.js'
import { readWbPageState, waitForWbPage } from './page-readiness.services.js'
import { configureWbBrowser } from './browser-profile.services.js'

function requestTarget(url: string) {
  const target = new URL(url)
  if (
    target.protocol !== 'https:' ||
    target.username ||
    target.password ||
    target.port ||
    !(
      target.hostname === 'www.wildberries.ru' ||
      /^basket-\d+\.wbcontent\.net$/.test(target.hostname)
    )
  )
    throw new Error('WB 请求地址无效')
  return target
}

class WbRequestWindow extends BrowserWindowService implements WbTransport {
  private readonly lifetime = new TaskScope()
  private opening?: Promise<void>
  constructor(
    private readonly session: Session,
    private readonly onState: (state: VerificationState) => void,
  ) {
    super()
  }
  private ready() {
    if (this.opening) return this.opening
    const opening = this.lifetime
      .run(
        async (signal) => {
          let win = this.browserWindow
          if (!win || win.isDestroyed()) {
            win = this.createBrowserWindow({
              show: false,
              webPreferences: { session: this.session },
            })
            configureWbBrowser(win.webContents, app.getName())
            await this.loadWindow(win, 'https://www.wildberries.ru/', {
              event: 'dom-ready',
              readyDelayMs: 1000,
              timeoutMs: 60000,
              signal,
              allowHttpErrorPage: true,
            })
          }
          const target = win
          await waitForWbPage(
            (active) => readWbPageState(target.webContents, 'request', active),
            signal,
            this.onState,
          )
        },
        310_000,
        '准备 WB 请求页面',
      )
      .catch((error) => {
        this.releaseWindow()
        throw error
      })
      .finally(() => {
        this.opening = undefined
      })
    this.opening = opening
    return opening
  }
  async prepare(signal: AbortSignal, url: string) {
    signal.throwIfAborted()
    // 公共 CDN 商品卡片不依赖 WB 首页或 SDK，会话准备仅用于站内接口。
    if (requestTarget(url).hostname !== 'www.wildberries.ru') return
    const scope = new TaskScope(signal)
    try {
      await scope.run(() => this.ready(), 0)
    } finally {
      scope.stop()
    }
  }
  canRefresh(url: string) {
    return requestTarget(url).hostname === 'www.wildberries.ru'
  }
  private async evaluate(body: string, signal: AbortSignal) {
    const scope = new TaskScope(AbortSignal.any([signal, this.lifetime.signal]))
    try {
      await scope.run(() => this.ready(), 0)
      const wc = this.browserWindow!.webContents
      const id = JSON.stringify(randomUUID())
      const abort = () => {
        if (!wc.isDestroyed())
          void executePageJavaScript(wc, `window.__wbRequests?.get(${id})?.abort()`).catch(
            () => undefined,
          )
      }
      scope.signal.addEventListener('abort', abort, { once: true })
      try {
        return await scope.run(
          () =>
            executePageJavaScript(
              wc,
              `(async () => {
          const requests = window.__wbRequests ||= new Map();
          const controller = new AbortController(); requests.set(${id}, controller);
          try { ${body} } finally { requests.delete(${id}); }
        })()`,
            ),
          0,
        )
      } finally {
        scope.signal.removeEventListener('abort', abort)
      }
    } finally {
      scope.stop()
    }
  }
  async request(url: string, signal: AbortSignal): Promise<WbResponse> {
    const target = requestTarget(url)
    const native = target.hostname === 'www.wildberries.ru'
    const active = AbortSignal.any([signal, this.lifetime.signal])
    active.throwIfAborted()
    try {
      if (!native) {
        // 与插件相同，公共 card.json 不携带账号 Cookie。使用当前 Session 的
        // Chromium 网络栈读取，避免页面跨域请求被 CORS 或站点 fetch 包装器拦截。
        const response = await this.session.fetch(url, { credentials: 'omit', signal: active })
        const text = await response.text()
        active.throwIfAborted()
        let data: any
        try {
          data = JSON.parse(text)
        } catch {
          data = text
        }
        return {
          status: response.status,
          contentType: response.headers.get('content-type') || '',
          data,
        }
      }
      return await this.evaluate(
        `
      const deviceId = localStorage.getItem('wbx__sessionID');
      const response = await fetch(${JSON.stringify(url)}, {
        credentials: 'include', signal: controller.signal,
        headers: deviceId ? { Deviceid: deviceId } : {}
      });
      const text = await response.text();
      let data; try { data = JSON.parse(text); } catch { data = text; }
      return { status: response.status, contentType: response.headers.get('content-type') || '', data };
    `,
        active,
      )
    } catch (error) {
      active.throwIfAborted()
      const detail = error instanceof Error ? error.message : String(error)
      throw new Error(`WB ${native ? 'SKU 接口' : '商品卡片'}请求失败：${url}；${detail}`, {
        cause: error,
      })
    }
  }
  async refresh(signal: AbortSignal) {
    const refreshed = await this.evaluate(WB_REFRESH_SCRIPT, signal)
    if (!refreshed) {
      const win = this.browserWindow
      if (!win || win.isDestroyed()) throw new Error('WB 请求窗口已关闭')
      await this.loadWindow(win, 'https://www.wildberries.ru/', {
        event: 'dom-ready',
        readyDelayMs: 1500,
        signal,
        timeoutMs: 60000,
        allowHttpErrorPage: true,
      })
      await waitForWbPage(
        (active) => readWbPageState(win.webContents, 'request', active),
        signal,
        this.onState,
      )
    }
  }
  override destroy() {
    this.lifetime.stop()
    super.destroy()
  }
}

const sessions = new WeakMap<
  Session,
  { owners: number; window: WbRequestWindow; recovery: WbRequestRecovery }
>()
export function acquireWbRequests(
  session: Session,
  onVerification?: (state: VerificationState) => void,
) {
  let shared = sessions.get(session)
  if (!shared) {
    let recovery!: WbRequestRecovery
    const window = new WbRequestWindow(session, (state) => recovery.reportPageState(state))
    recovery = new WbRequestRecovery(window)
    shared = { owners: 0, window, recovery }
    sessions.set(session, shared)
  }
  shared.owners++
  if (onVerification) shared.recovery.listeners.add(onVerification)
  const owner = shared
  let released = false
  return {
    json: (url: string, signal: AbortSignal, valid: (data: any) => boolean) => {
      if (released) return Promise.reject(new Error('WB 请求服务已释放'))
      return owner.recovery.json(url, signal, valid)
    },
    release() {
      if (released) return
      released = true
      if (onVerification) owner.recovery.listeners.delete(onVerification)
      if (--owner.owners === 0) {
        owner.recovery.destroy()
        owner.window.destroy()
        sessions.delete(session)
      }
    },
  }
}
