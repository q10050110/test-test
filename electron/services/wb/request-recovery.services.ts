import { TaskScope, abortableDelay } from '../common/task-scope.services.js'
import type { VerificationState } from '../ozon/request-window.services.js'

export interface WbResponse {
  status: number
  data: any
  contentType?: string
}
export interface WbTransport {
  prepare?(signal: AbortSignal, url: string): Promise<void>
  request(url: string, signal: AbortSignal): Promise<WbResponse>
}
export class WbRiskError extends Error {
  constructor(message = 'WB 页面风控验证未通过，请在 WB 页面完成验证后重新执行任务') {
    super(message)
    this.name = 'WbRiskError'
  }
}

/** 页面就绪后请求数据；只重试网络和服务端错误，不根据响应推断风控或刷新会话。 */
export class WbRequestRecovery {
  private readonly lifetime = new TaskScope()
  readonly listeners = new Set<(state: VerificationState) => void>()
  constructor(
    private readonly transport: WbTransport,
    private readonly timing = { request: 12000, retry: 700 },
  ) {}
  private notify(state: VerificationState) {
    for (const listener of this.listeners) {
      try {
        listener(state)
      } catch {}
    }
  }
  reportPageState(state: VerificationState) {
    this.notify(state)
  }
  async json(url: string, signal: AbortSignal, valid: (data: any) => boolean) {
    const scope = new TaskScope(AbortSignal.any([signal, this.lifetime.signal]))
    try {
      const request = async () => {
        for (let attempt = 0; ; attempt++) {
          scope.check()
          // 页面风控倒计时不占用 12 秒的接口网络时限，也不触发网络重试。
          if (this.transport.prepare)
            await scope.run(
              (active) => this.transport.prepare!(active, url),
              310_000,
              '等待 WB 页面就绪',
            )
          try {
            const response = await scope.run(
              (active) => this.transport.request(url, active),
              this.timing.request,
              `WB 请求（${url}）`,
            )
            if ((response.status === 408 || response.status >= 500) && attempt < 2) {
              await abortableDelay(this.timing.retry * 2 ** attempt, scope.signal)
              continue
            }
            return response
          } catch (error) {
            scope.check()
            if (attempt >= 2) throw error
            await abortableDelay(this.timing.retry * 2 ** attempt, scope.signal)
          }
        }
      }
      const response = await request()
      if (response.status === 404) return undefined
      const accepted = (res: WbResponse) => res.status >= 200 && res.status < 300 && valid(res.data)
      if (accepted(response)) return response.data
      if (response.status >= 500 || response.status === 408)
        throw new Error(`WB 请求失败：${url}；HTTP ${response.status}`)
      const label = new URL(url).hostname === 'www.wildberries.ru' ? 'SKU 接口' : '商品卡片'
      throw new Error(
        `WB ${label}响应无效：${url}；HTTP ${response.status}；${response.contentType || '未知内容类型'}；响应数据不符合预期`,
      )
    } finally {
      scope.stop()
    }
  }
  destroy() {
    this.lifetime.stop()
    this.listeners.clear()
  }
}
