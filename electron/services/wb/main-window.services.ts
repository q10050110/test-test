import { BrowserWindowService } from '../common/browser-window.services.js'
import { executePageJavaScript } from '../common/page-readiness.services.js'
import { isWbListUrl } from '../collection/platform.js'
import { WbSpuLoader, type WbListCard, type WbGoodsFailureObserver } from './data.services.js'
import { acquireWbRequests } from './request-window.services.js'
import type { VerificationState } from '../ozon/request-window.services.js'
import { readWbPageState, waitForWbPage } from './page-readiness.services.js'
import { app } from 'electron'
import { configureWbBrowser } from './browser-profile.services.js'
import log from '../../log/business.js'

export class WbWindowService extends BrowserWindowService {
  private readonly lifetime = new AbortController()
  private requests?: ReturnType<typeof acquireWbRequests>
  private loader?: WbSpuLoader
  constructor(
    onClosed?: () => void,
    private readonly onVerification?: (state: VerificationState) => void,
  ) {
    super(onClosed)
  }

  async createCollectionWindow(url: string, signal?: AbortSignal) {
    if (!isWbListUrl(url)) throw new Error('请输入 www.wildberries.ru 域名的 HTTPS 链接')
    const win = this.createBrowserWindow({ webPreferences: { partition: 'persist:wb-collection' } })
    try {
      const userAgent = configureWbBrowser(win.webContents, app.getName())
      log.info('WB 浏览器环境:', { userAgent, chromium: process.versions.chrome, electron: process.versions.electron })
      await this.loadWindow(win, url, {
        event: 'dom-ready',
        signal,
        timeoutMs: 120_000,
        allowHttpErrorPage: true,
      })
      await this.waitForCards(signal)
      this.requests = acquireWbRequests(win.webContents.session, this.onVerification)
      this.loader = new WbSpuLoader(this.requests)
      return win
    } catch (error) {
      this.destroy()
      throw error
    }
  }

  private async waitForCards(signal?: AbortSignal) {
    const active = signal ? AbortSignal.any([signal, this.lifetime.signal]) : this.lifetime.signal
    await waitForWbPage(
      async (signal) => {
        const win = this.browserWindow
        if (!win || win.isDestroyed()) throw new Error('WB 采集窗口已关闭')
        return readWbPageState(win.webContents, 'collection', signal)
      },
      active,
      this.onVerification,
    )
  }

  override async getHTML(signal?: AbortSignal) {
    await this.waitForCards(signal)
    return super.getHTML(signal)
  }

  async scrollPage() {
    if (await this.scrollWindow()) return true
    const win = this.browserWindow
    if (!win || win.isDestroyed()) throw new Error('WB 采集窗口已关闭')
    const next = await executePageJavaScript(
      win.webContents,
      `document.querySelector('a.pagination__next:not(.disabled):not([aria-disabled="true"])')?.href || ''`,
    )
    if (!next) return false
    await this.changeUrl(next, true, this.lifetime.signal)
    return true
  }

  async changeUrl(url: string, _waitForLoad = true, signal?: AbortSignal) {
    const win = this.browserWindow
    if (!win || win.isDestroyed()) throw new Error('WB 采集窗口已关闭')
    const target = new URL(url, await this.getDomain()).href
    if (!isWbListUrl(target)) throw new Error('WB 列表跳转链接无效')
    await this.loadWindow(win, target, { event: 'dom-ready', signal, allowHttpErrorPage: true })
    await this.waitForCards(signal)
    return true
  }

  async getDataByApi(_id: string, _signal?: AbortSignal): Promise<any> {
    throw new Error('WB 不支持 OZON 详情接口')
  }
  async getSellingData(_url: string, _signal?: AbortSignal): Promise<any> {
    throw new Error('WB 不支持 OZON 跟卖接口')
  }
  async loadWbSpus(cards: WbListCard[], signal: AbortSignal, onFailure?: WbGoodsFailureObserver) {
    if (!this.loader) throw new Error('WB 采集窗口尚未就绪')
    return this.loader.load(cards, AbortSignal.any([signal, this.lifetime.signal]), onFailure)
  }
  override destroy() {
    this.lifetime.abort()
    this.loader?.destroy()
    this.requests?.release()
    this.loader = undefined
    this.requests = undefined
    super.destroy()
  }
}
