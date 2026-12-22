import type { WebContents } from 'electron'
import { executePageJavaScript } from '../common/page-readiness.services.js'
import { TaskScope } from '../common/task-scope.services.js'
import type { VerificationState } from '../ozon/request-window.services.js'
import { WbRiskError } from './request-recovery.services.js'

export interface WbPageState {
  kind: 'ready' | 'loading' | 'blocked'
  retryAfterSeconds?: number
}
export const WB_PAGE_WAIT_MS = 180_000

/** 只返回页面状态和倒计时，不采集风控页中的 ID、IP 或 Cookie。 */
export const wbPageStateScript = (mode: 'collection' | 'request') => `(() => {
  const text = (document.body?.innerText || '').slice(0, 15000);
  const challenge = document.querySelector('#captcha-container, iframe[src*="captcha"]');
  const blocked = /Подозрительная активность|Suspicious activity|Новая попытка через|captcha-support@wb\\.ru/i.test(text)
    || Boolean(challenge && challenge.getClientRects().length > 0);
  if (blocked) {
    const match = text.match(/(?:Новая попытка через|New attempt in|Retry in)\\s*(\\d{1,2}):(\\d{2})(?::(\\d{2}))?/iu);
    const seconds = match ? (match[3] ? Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]) : Number(match[1]) * 60 + Number(match[2])) : undefined;
    return { kind: 'blocked', ...(seconds == null ? {} : { retryAfterSeconds: seconds }) };
  }
  const ready = ${
    mode === 'collection'
      ? "Boolean(document.querySelector('.product-card, .main-page__product, [data-nm-id], .searching-results__empty, .catalog-page__not-found'))"
      : "document.readyState !== 'loading' && Boolean(document.body)"
  };
  return { kind: ready ? 'ready' : 'loading' };
})()`

export async function readWbPageState(
  wc: WebContents,
  mode: 'collection' | 'request',
  signal: AbortSignal,
): Promise<WbPageState> {
  signal.throwIfAborted()
  if (wc.isDestroyed()) throw new Error('WB 窗口已关闭')
  try {
    const state = await executePageJavaScript<WbPageState>(wc, wbPageStateScript(mode))
    signal.throwIfAborted()
    return state
  } catch (error) {
    signal.throwIfAborted()
    if (wc.isDestroyed()) throw new Error('WB 窗口已关闭')
    // 风控页自动重载期间会短暂销毁旧框架，下一次观察新文档即可。
    if (
      /context.*destroyed|frame.*(?:disposed|detached)|document.*unloaded|navigation/i.test(
        String(error),
      )
    )
      return { kind: 'loading' }
    throw error
  }
}

/** 尊重 WB 页面自己的倒计时和自动重试，不主动刷新或触发 token 请求。 */
export async function waitForWbPage(
  observe: (signal: AbortSignal) => Promise<WbPageState>,
  signal: AbortSignal,
  onState?: (state: VerificationState) => void,
  options: { normalTimeoutMs?: number; riskTimeoutMs?: number; pollMs?: number } = {},
) {
  const scope = new TaskScope(signal)
  const started = Date.now()
  const normalTimeout = options.normalTimeoutMs ?? 60_000
  const riskTimeout = options.riskTimeoutMs ?? WB_PAGE_WAIT_MS
  let blocked = false
  let previous = ''
  try {
    while (true) {
      scope.check()
      const state = await scope.run(observe, 10_000, '检查 WB 页面')
      if (state.kind === 'ready') {
        if (blocked) onState?.({ phase: 'ready', reason: 'wb-page' })
        return
      }
      if (state.kind === 'blocked') {
        blocked = true
        const signature = `${state.kind}:${state.retryAfterSeconds ?? ''}`
        if (signature !== previous)
          onState?.({
            phase: 'waiting',
            reason: 'wb-page',
            retryAfterSeconds: state.retryAfterSeconds,
          })
        previous = signature
      }
      if (Date.now() - started >= (blocked ? riskTimeout : normalTimeout)) {
        if (blocked) {
          onState?.({ phase: 'failed', reason: 'wb-page' })
          throw new WbRiskError('WB 页面风控等待超时（3分钟），网站尚未放行，请稍后重试或联系 WB 支持')
        }
        throw new Error('WB 列表加载超时，请确认页面已正常打开')
      }
      await scope.sleep(options.pollMs ?? 1000)
    }
  } finally {
    scope.stop()
  }
}
