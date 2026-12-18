import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runInNewContext } from 'node:vm'
import { applySourceSort, normalizeSourceType, sourceSortScript } from '../../electron/services/collection/source-sort.services.js'

const timing = { timeoutMs: 150, pollMs: 1, settleMs: 0 }

test('source sort accepts numeric and string task settings without changing price into sales', () => {
  for (const type of [0, 1, 2, '0', '1', '2']) assert.equal(normalizeSourceType(type), String(type))
  assert.equal(normalizeSourceType(undefined), '0')
  assert.throws(() => normalizeSourceType('unknown'), /未知1688货源优先方式/)
})

test('sort controls match exact normalized text despite a changed CSS suffix and exclude product labels', async () => {
  for (const [type, label] of [['1', '价 格\n'], ['2', '销量最高']] as const) {
    const clicked: string[] = []
    const control = (textContent: string, product = false, selected = false) => ({
      textContent, hidden: false, className: `sortItem--new-hash ${selected ? 'active--new' : ''}`,
      getClientRects: () => [{}], closest: () => product ? {} : null,
      getAttribute: () => null, click: () => clicked.push(textContent),
    })
    const controls = [control(label, true), control('价格区间'), control('批发销量排行榜'), control(label)]
    const document = { querySelectorAll: (selector: string) => {
      assert.equal(selector, '[class*="sortItem--"]')
      return controls
    } }
    await applySourceSort(async script => runInNewContext(script, { document }), type, new AbortController().signal, timing)
    assert.deepEqual(clicked, [label])
    controls[3] = control(label, false, true)
    assert.equal(runInNewContext(sourceSortScript(type), { document }), true)
    assert.equal(clicked.length, 1)
  }
})

test('missing and disabled sorting controls do not report a successful application', () => {
  for (const controls of [[], [{ textContent: '价格', hidden: false, disabled: true,
    getClientRects: () => [{}], closest: () => null, getAttribute: () => null,
    click: () => assert.fail('disabled sorting must not click'),
  }]]) {
    assert.equal(runInNewContext(sourceSortScript('1'), { document: { querySelectorAll: () => controls } }), false)
  }
})

test('sort waits for delayed controls, then errors on timeout and honors cancellation', async () => {
  let calls = 0
  await applySourceSort(async () => ++calls > 2, '1', new AbortController().signal, timing)
  assert.equal(calls, 3)
  await assert.rejects(applySourceSort(async () => false, '2', new AbortController().signal, { ...timing, timeoutMs: 15 }), /未能应用销量排序/)
  const controller = new AbortController()
  const failure = new Error('cancel source sort')
  await assert.rejects(applySourceSort(async () => { controller.abort(failure); return false }, '1', controller.signal, timing), error => error === failure)
  await applySourceSort(async () => assert.fail('综合 uses the new search default'), 0, new AbortController().signal, timing)
})
