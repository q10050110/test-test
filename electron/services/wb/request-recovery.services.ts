import { TaskScope, abortableDelay } from '../common/task-scope.services.js'
import type { VerificationState } from '../ozon/request-window.services.js'

export interface WbResponse {
  status: number
  data: any
  contentType?: string
}
export interface WbTransport {
  prepare?(signal: AbortSignal, url: string): Promise<void>
  canRefresh?(url: string): boolean
  request(url: string, signal: AbortSignal): Promise<WbResponse>
  refresh(signal: AbortSignal): Promise<void>
}
export class WbRiskError extends Error {
  constructor() {
    super('WB 风控或会话恢复失败，请在 WB 页面完成验证后重新执行任务')
    this.name = 'WbRiskError'
  }
}

/** 同一 Session 共用刷新门闩；恢复期间新请求等待，原请求只重放一次。 */
export class WbRequestRecovery {
  private readonly lifetime = new TaskScope()
  private refreshing?: Promise<void>
  private generation = 0
  private failure?: WbRiskError
  readonly listeners = new Set<(state: VerificationState) => void>()
  constructor(
    private readonly transport: WbTransport,
    private readonly timing = { request: 12000, refresh: 60000, retry: 700 },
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
  private refresh() {
    if (this.refreshing) return this.refreshing
    this.notify({ phase: 'verifying', attempt: 1 })
    const running = this.lifetime
      .run((signal) => this.transport.refresh(signal), this.timing.refresh, 'WB 会话刷新')
      .then(() => {
        this.generation++
        this.notify({ phase: 'retrying', attempt: 1 })
      })
      .catch((error) => {
        this.lifetime.check()
        this.failure = new WbRiskError()
        this.notify({ phase: 'failed', attempt: 1 })
        throw this.failure
      })
      .finally(() => {
        if (this.refreshing === running) this.refreshing = undefined
      })
    this.refreshing = running
    return running
  }
  async json(url: string, signal: AbortSignal, valid: (data: any) => boolean) {
    const scope = new TaskScope(AbortSignal.any([signal, this.lifetime.signal]))
    try {
      if (this.failure) throw this.failure
      if (this.refreshing) {
        this.notify({ phase: 'waiting' })
        await scope.run(() => this.refreshing!, 0)
      }
      const generation = this.generation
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
      let response = await request()
      if (response.status === 404) return undefined
      const accepted = (res: WbResponse) => res.status >= 200 && res.status < 300 && valid(res.data)
      if (accepted(response)) return response.data
      if (response.status >= 500 || response.status === 408)
        throw new Error(`WB 请求失败：${url}；HTTP ${response.status}`)
      if (this.transport.canRefresh?.(url) === false)
        throw new Error(
          `WB 商品卡片响应无效：${url}；HTTP ${response.status}；${response.contentType || '未知内容类型'}`,
        )
      // 401/403/429、200 HTML 和缺失 products 都进入与插件相同的恢复路径。
      if (generation === this.generation) await scope.run(() => this.refresh(), 0)
      else if (this.refreshing) await scope.run(() => this.refreshing!, 0)
      scope.check()
      response = await request()
      if (!accepted(response)) {
        this.failure = new WbRiskError()
        this.notify({ phase: 'failed', attempt: 1 })
        throw this.failure
      }
      this.notify({ phase: 'ready', attempt: 1 })
      return response.data
    } finally {
      scope.stop()
    }
  }
  destroy() {
    this.lifetime.stop()
    this.listeners.clear()
  }
}
