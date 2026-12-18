import { TaskScope, TaskTimeoutError, abortableDelay } from '../common/task-scope.services.js'
import { taskSourceServices } from './source-settings.js'

export const sourceServiceLabels = {
  dropshipping: '一件代发',
  freeShipping: '包邮',
  freeReturn: '退货包运费',
} as const

export interface SourceServiceState {
  controls: Record<string, { found: boolean; selected: boolean }>
  ready: boolean
  busy: boolean
  empty: boolean
}

/** 只查找搜索条件控件；排除商品卡片，标签文本只用于定位控件。 */
export function sourceServiceScript(change?: { key: string; selected: boolean }) {
  return `(() => {
    const labels = ${JSON.stringify(sourceServiceLabels)};
    const change = ${JSON.stringify(change ?? null)};
    const normalize = value => String(value || '').replace(/\\s/g, '').replace(/一件/g, '1件').replace(/[（(]\\d+[）)]$/, '');
    const visible = el => el && !el.hidden && el.getClientRects().length > 0;
    const selected = el => {
      const input = el.matches('input[type="checkbox"]') ? el : el.querySelector('input[type="checkbox"]');
      if (input) return Boolean(input.checked);
      const nodes = [el, ...el.querySelectorAll('[class*="checkbox"],[class*="Checkbox"],[aria-checked],[aria-pressed]')];
      for (const node of nodes) {
        if (['aria-checked', 'aria-pressed', 'data-selected', 'data-checked'].some(key => node.getAttribute(key) === 'true')) return true;
        if (String(node.className || '').split(/\\s+/).some(name => /(?:^|[-_])(?:is[-_]?|checkbox)?(?:checked|selected|active)(?:[-_]|$)/i.test(name))) return true;
      }
      return false;
    };
    const candidates = Array.from(document.querySelectorAll('[class*="bottomFilterOption"]'))
      .filter(el => visible(el) && !el.closest('.offerListLayoutWrapper--qlAH8LJK'));
    const controls = {};
    for (const [key, label] of Object.entries(labels)) {
      const matches = candidates.filter(el => [el.textContent, el.getAttribute('aria-label'), el.getAttribute('title')].some(value => normalize(value) === normalize(label)));
      const el = matches[0];
      controls[key] = { found: Boolean(el), selected: el ? selected(el) : false };
      if (el && change?.key === key && selected(el) !== change.selected) {
        if (el.getAttribute('aria-disabled') === 'true' || el.disabled) throw new Error('1688筛选项不可用：' + label);
        el.click();
      }
    }
    const layout = document.querySelector('.offerListLayoutWrapper--qlAH8LJK');
    const ready = Array.from(layout?.children || []).some(card => card.getAttribute('data-renderkey') && !card.querySelector('.mainImgIcon--GzUD_qpZ') && /\\d/.test(card.querySelector('.offer-price-row')?.textContent || ''));
    const busy = Array.from(document.querySelectorAll('[aria-busy="true"],[class*="loading--"],[class*="Loading--"]')).some(visible);
    const empty = Array.from(document.querySelectorAll('[class*="empty"],[class*="Empty"]')).some(el => visible(el) && /暂无|没有找到|未找到|无结果/.test(el.textContent || ''));
    return { controls, ready, busy, empty };
  })()`
}

/** 与优先方式一样在页面点击；每次只切换一个条件，确认选中和结果就绪后继续。 */
export async function applySourceServices(
  execute: (script: string) => Promise<SourceServiceState>,
  services: readonly string[],
  signal: AbortSignal,
  options: {
    timeoutMs?: number
    pollMs?: number
    settleMs?: number
    onStage?: (label: string) => void
  } = {},
) {
  const activeServices = taskSourceServices({ sourceService: services })
  for (const key of activeServices)
    if (!Object.hasOwn(sourceServiceLabels, key)) throw new Error(`未知1688货源服务：${key}`)
  const wanted = new Set(activeServices)
  const scope = new TaskScope(signal)
  let pending = '等待筛选控件'
  try {
    return await scope.run(
      async (active) => {
        const work = new TaskScope(active)
        try {
          const read = (change?: { key: string; selected: boolean }) =>
            work.run(() => execute(sourceServiceScript(change)), 0)
          let state = await read()
          for (const [key, label] of Object.entries(sourceServiceLabels)) {
            const desired = wanted.has(key)
            pending = `${label}${desired ? '选中' : '取消选中'}`
            let clicked = false
            while (true) {
              work.check()
              const control = state.controls[key]
              if (!control?.found && !desired) break
              if (
                control?.found &&
                control.selected === desired &&
                (!clicked || (!state.busy && (state.ready || state.empty)))
              )
                break
              if (control?.found && !clicked && control.selected !== desired) {
                options.onStage?.(pending)
                await read({ key, selected: desired })
                clicked = true
                await abortableDelay(options.settleMs ?? 2000, active)
              } else await abortableDelay(options.pollMs ?? 250, active)
              state = await read()
            }
          }
          state = await read()
          pending = '等待筛选结果更新'
          while (state.busy || (!state.ready && !state.empty)) {
            await abortableDelay(options.pollMs ?? 250, active)
            state = await read()
          }
          for (const [key, label] of Object.entries(sourceServiceLabels)) {
            if (wanted.has(key) ? !state.controls[key]?.selected : state.controls[key]?.selected)
              throw new Error(`1688货源服务未保持预期状态：${label}`)
          }
          return state
        } finally {
          work.stop()
        }
      },
      options.timeoutMs ?? 30000,
      '1688货源服务筛选',
    )
  } catch (error) {
    scope.check()
    if (error instanceof TaskTimeoutError)
      throw new Error(`1688货源服务筛选超时：${pending}`, { cause: error })
    throw error
  } finally {
    scope.stop()
  }
}
