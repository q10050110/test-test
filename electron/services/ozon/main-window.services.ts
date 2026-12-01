import { BrowserWindowService } from '../common/browser-window.services.js'
import { SliderVerificationService } from '../common/slider-verification.services.js'
import type { VerificationState } from './request-window.services.js'
import { acquireOzonRequests } from './shared-request.services.js'
import log from '../../log/business.js'
import { TaskScope } from '../common/task-scope.services.js'
import { session } from 'electron'

/** 采集与巡查的业务窗口只读取页面；接口统一交给共享请求窗口。 */
export class OzonWindowService extends BrowserWindowService {
  private readonly requests = new Map<string, ReturnType<typeof acquireOzonRequests>>()
  private readonly slider = new SliderVerificationService()
  private disposed = false

  constructor(onClosed: () => void, private readonly onVerification?: (state: VerificationState) => void) {
    super(onClosed)
  }

  async checkPage(signal?: AbortSignal) {
    if (this.browserWindow && !this.browserWindow.isDestroyed())
      await this.slider.checkPage(this.browserWindow.webContents, signal)
  }

  override async getHTML(signal?: AbortSignal) {
    const scope = new TaskScope(signal)
    try {
      await this.checkPage(scope.signal)
      return await scope.run(inner => super.getHTML(inner), 30_000, '读取业务页面')
    } finally { scope.stop() }
  }

  async getSellingData(url: string, signal?: AbortSignal) {
    signal?.throwIfAborted()
    if (this.disposed) throw new Error('OZON 任务请求已释放')
    const wc = this.browserWindow && !this.browserWindow.isDestroyed() ? this.browserWindow.webContents : undefined
    const origin = new URL(url).origin
    let requests = this.requests.get(origin)
    if (!requests) {
      const pageUrl = wc?.getURL()
      const entry = pageUrl && new URL(pageUrl).origin === origin ? pageUrl : origin + '/'
      // 类目模式没有业务窗口，仍与默认 Session 下的采集/巡查共用同一委托窗口。
      requests = acquireOzonRequests(wc?.session ?? session.defaultSession, entry, state => {
        this.onVerification?.(state)
      })
      this.requests.set(origin, requests)
    }
    return requests.request(url, signal)
  }

  getDataByApi(id: string, signal?: AbortSignal) {
    return this.getSellingData(`https://www.ozon.ru/api/entrypoint-api.bx/page/json/v2?url=%2Fproduct%2Flastik-dlya-obuvi-sredstvo-dlya-suhoy-chistki-obuvi-${encodeURIComponent(id)}`, signal)
  }

  override destroy() {
    this.disposed = true
    for (const requests of this.requests.values()) requests.release()
    this.requests.clear()
    super.destroy()
  }
}
