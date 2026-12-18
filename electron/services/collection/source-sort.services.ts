import { TaskScope, TaskTimeoutError } from '../common/task-scope.services.js'

const sortLabels = { '0': '综合', '1': '价格', '2': '销量' } as const

export function normalizeSourceType(value: unknown): keyof typeof sortLabels {
  const type = String(value ?? '0').trim()
  if (type !== '0' && type !== '1' && type !== '2') throw new Error(`未知1688货源优先方式：${type}`)
  return type
}

export function sourceSortScript(type: '1' | '2') {
  return `(() => {
    const label = ${JSON.stringify(sortLabels[type])};
    const aliases = label === '价格' ? ['价格', '价格最低'] : ['销量', '销量最高'];
    const normalize = value => String(value || '').replace(/\\s/g, '');
    const candidates = Array.from(document.querySelectorAll('[class*="sortItem--"]'));
    const control = candidates.find(el => !el.hidden && el.getClientRects().length > 0
      && !el.closest('[class*="offerListLayoutWrapper"]')
      && aliases.includes(normalize(el.textContent)));
    if (!control) return false;
    if (control.disabled || control.getAttribute('aria-disabled') === 'true') return false;
    const selected = control.getAttribute('aria-selected') === 'true'
      || control.getAttribute('aria-pressed') === 'true'
      || String(control.className || '').split(/\\s+/).some(name => /^(?:is[-_]?)?(?:active|selected|current)(?:[-_]|$)/i.test(name));
    if (!selected) control.click();
    return true;
  })()`
}

/** 页面类名后缀会变化；找不到控件时等待或明确失败，不能继续读取默认排序结果。 */
export async function applySourceSort(
  execute: (script: string) => Promise<unknown>,
  sourceType: unknown,
  signal: AbortSignal,
  options: { timeoutMs?: number; pollMs?: number; settleMs?: number } = {},
) {
  const type = normalizeSourceType(sourceType)
  signal.throwIfAborted()
  if (type === '0') return
  const scope = new TaskScope(signal)
  try {
    await scope.run(async active => {
      const work = new TaskScope(active)
      try {
        while (await work.run(() => execute(sourceSortScript(type)), 0) !== true)
          await work.sleep(options.pollMs ?? 250)
        await work.sleep(options.settleMs ?? 2000)
      } finally { work.stop() }
    }, options.timeoutMs ?? 10000, '1688货源排序')
  } catch (error) {
    scope.check()
    if (error instanceof TaskTimeoutError)
      throw new Error(`1688货源排序超时：未能应用${sortLabels[type]}排序`, { cause: error })
    throw error
  } finally { scope.stop() }
}
