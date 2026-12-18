import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runInNewContext } from 'node:vm'
import { getEventListeners } from 'node:events'
import {
  applySourceServices,
  sourceServiceLabels,
  sourceServiceScript,
} from '../../electron/services/collection/source-services.services.js'

function page() {
  const state = { ready: true, busy: false, empty: false }
  const clicks: string[] = []
  const controls = new Map<string, any>()
  for (const [key, textContent] of Object.entries(sourceServiceLabels)) {
    const checkbox = { className: 'checkbox--kqgcPGG', getAttribute: () => null }
    const control: any = {
      textContent,
      checked: false,
      hidden: false,
      className: 'bottomFilterOption--test',
      getClientRects: () => [{}],
      matches: () => false,
      closest: () => null,
      querySelector: () => null,
      querySelectorAll: () => [checkbox],
      getAttribute: () => null,
      click: () => {
        clicks.push(key)
        control.checked = !control.checked
      },
    }
    Object.defineProperty(checkbox, 'className', {
      get: () => (control.checked ? 'checkbox--kqgcPGG checked--test' : 'checkbox--kqgcPGG'),
    })
    controls.set(key, control)
  }
  const product: any = {
    ...controls.get('dropshipping'),
    textContent: '一件代发',
    closest: () => ({}),
  }
  const card = {
    getAttribute: () => 'offer_123',
    querySelector: (selector: string) =>
      selector.includes('offer-price-row') ? { textContent: '12.50' } : null,
  }
  const document = {
    querySelectorAll: (selector: string) =>
      selector.includes('bottomFilterOption')
        ? [...controls.values(), product]
        : selector.includes('aria-busy')
          ? state.busy
            ? [{ getClientRects: () => [{}] }]
            : []
          : state.empty
            ? [{ getClientRects: () => [{}], textContent: '暂无商品' }]
            : [],
    querySelector: () => ({ children: state.ready ? [card] : [] }),
  }
  const execute = async (script: string) => runInNewContext(script, { document })
  return { state, controls, clicks, execute }
}
const timing = { timeoutMs: 500, pollMs: 1, settleMs: 0 }

test('all three services are clicked by option text and already checked items are not toggled off', async () => {
  const p = page(),
    selected = Object.keys(sourceServiceLabels)
  const result = await applySourceServices(
    p.execute,
    selected,
    new AbortController().signal,
    timing,
  )
  assert.deepEqual(p.clicks, selected)
  assert.ok(selected.every((key) => result.controls[key]!.selected))
  await applySourceServices(p.execute, selected, new AbortController().signal, timing)
  assert.equal(p.clicks.length, 3)
})

test('page selections clear inherited checks and combine dropshipping with free shipping', async () => {
  const p = page()
  p.controls.get('freeReturn').checked = true
  await applySourceServices(
    p.execute,
    ['dropshipping', 'freeShipping'],
    new AbortController().signal,
    timing,
  )
  assert.deepEqual(p.clicks, ['dropshipping', 'freeShipping', 'freeReturn'])
  assert.equal(p.controls.get('dropshipping').checked, true)
  assert.equal(p.controls.get('freeReturn').checked, false)
  await applySourceServices(p.execute, [], new AbortController().signal, timing)
  assert.ok([...p.controls.values()].every((control) => !control.checked))
})

test('legacy removed service is never clicked or required by runtime selection', async () => {
  const p = page()
  const state = await applySourceServices(p.execute, ['freeShippingDropshipping', 'freeShipping'], new AbortController().signal, timing)
  assert.deepEqual(p.clicks, ['freeShipping'])
  assert.equal('freeShippingDropshipping' in state.controls, false)
})

test('matching service text inside product cards is never treated as a filter control', async () => {
  const p = page()
  p.controls.delete('dropshipping')
  const result = await p.execute(sourceServiceScript())
  assert.equal(result.controls.dropshipping.found, false)
})

test('selection waits for asynchronous checkbox state and new ready results before continuing', async () => {
  const p = page(),
    control = p.controls.get('dropshipping')
  control.click = () => {
    p.clicks.push('dropshipping')
    p.state.busy = true
    p.state.ready = false
    setTimeout(() => {
      control.checked = true
      p.state.busy = false
      p.state.ready = true
    }, 10)
  }
  const result = await applySourceServices(
    p.execute,
    ['dropshipping'],
    new AbortController().signal,
    timing,
  )
  assert.equal(result.ready, true)
  assert.equal(result.busy, false)
  assert.deepEqual(p.clicks, ['dropshipping'])
})

test('missing controls and ignored clicks fail explicitly instead of silently parsing unfiltered results', async () => {
  for (const mode of ['missing', 'ignored']) {
    const p = page()
    if (mode === 'missing') p.controls.delete('freeReturn')
    else p.controls.get('freeReturn').click = () => {}
    await assert.rejects(
      applySourceServices(p.execute, ['freeReturn'], new AbortController().signal, {
        ...timing,
        timeoutMs: 30,
      }),
      /筛选超时：退货包运费选中/,
    )
  }
})

test('cancelling selection releases listeners and prevents clicking the remaining options', async () => {
  const p = page(),
    controller = new AbortController()
  p.controls.get('dropshipping').click = () => {
    p.clicks.push('dropshipping')
    controller.abort(new Error('cancel service selection'))
  }
  await assert.rejects(
    applySourceServices(p.execute, Object.keys(sourceServiceLabels), controller.signal, timing),
    /cancel service selection/,
  )
  assert.deepEqual(p.clicks, ['dropshipping'])
  assert.equal(getEventListeners(controller.signal, 'abort').length, 0)
})

test('empty results are returned explicitly and conflicting page checks cannot silently succeed', async () => {
  const p = page()
  p.controls.get('freeReturn').click = () => {
    p.controls.get('freeReturn').checked = true
    p.state.ready = false
    p.state.empty = true
  }
  assert.equal(
    (await applySourceServices(p.execute, ['freeReturn'], new AbortController().signal, timing))
      .empty,
    true,
  )
  const conflict = page()
  conflict.controls.get('freeReturn').click = () => {
    conflict.controls.get('freeReturn').checked = true
    conflict.controls.get('dropshipping').checked = false
  }
  await assert.rejects(
    applySourceServices(
      conflict.execute,
      ['dropshipping', 'freeReturn'],
      new AbortController().signal,
      timing,
    ),
    /未保持预期状态/,
  )
})
