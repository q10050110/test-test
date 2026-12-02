import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runInNewContext } from 'node:vm'
import { getEventListeners } from 'node:events'
import {
  wbPageStateScript,
  waitForWbPage,
  readWbPageState,
  type WbPageState,
} from '../../electron/services/wb/page-readiness.services.js'
import { WbRequestRecovery } from '../../electron/services/wb/request-recovery.services.js'

function snapshot(text: string, cards = false, mode: 'collection' | 'request' = 'collection') {
  return runInNewContext(wbPageStateScript(mode), {
    document: {
      body: { innerText: text },
      readyState: 'complete',
      querySelector: (selector: string) =>
        selector.includes('.product-card') && cards ? {} : null,
    },
  }) as WbPageState
}

test('WB first-page suspicious-activity screen is detected before hidden cards or request DOM readiness', () => {
  const text =
    'Что-то не так... Подозрительная активность. Пожалуйста, подождите. Новая попытка через 00:13'
  for (const mode of ['collection', 'request'] as const) {
    const state = snapshot(text, true, mode)
    assert.equal(state.kind, 'blocked')
    assert.equal(state.retryAfterSeconds, 13)
    assert.deepEqual(Object.keys(state).sort(), ['kind', 'retryAfterSeconds'])
  }
  assert.equal(snapshot('Новая попытка через 01:02:03').retryAfterSeconds, 3723)
})

test('WB page states distinguish a real empty catalog from a loading document and normal request page', () => {
  assert.equal(snapshot('商品列表', true).kind, 'ready')
  assert.equal(snapshot('正在加载').kind, 'loading')
  assert.equal(snapshot('WB 首页', false, 'request').kind, 'ready')
})

test('WB waits through countdown and automatic navigation, then reports readiness without refreshing', async () => {
  const controller = new AbortController(),
    states: any[] = []
  const observations: WbPageState[] = [
    { kind: 'blocked', retryAfterSeconds: 13 },
    { kind: 'loading' },
    { kind: 'blocked', retryAfterSeconds: 0 },
    { kind: 'ready' },
  ]
  await waitForWbPage(
    async () => observations.shift()!,
    controller.signal,
    (state) => states.push(state),
    { normalTimeoutMs: 0, riskTimeoutMs: 1000, pollMs: 1 },
  )
  assert.deepEqual(
    states.map((state) => state.phase),
    ['waiting', 'waiting', 'ready'],
  )
  assert.equal(states[0].reason, 'wb-page')
  assert.equal(states[0].retryAfterSeconds, 13)
  assert.equal(getEventListeners(controller.signal, 'abort').length, 0)
})

test('WB first-page risk timeout is explicit and cannot be reported as an empty successful catalog', async () => {
  const states: any[] = []
  await assert.rejects(
    waitForWbPage(
      async () => ({ kind: 'blocked', retryAfterSeconds: 13 }),
      new AbortController().signal,
      (state) => states.push(state),
      { riskTimeoutMs: 5, pollMs: 1 },
    ),
    /风控等待超时/,
  )
  assert.equal(states.at(-1).phase, 'failed')
  assert.equal(
    states.some((state) => state.phase === 'ready'),
    false,
  )
})

test('cancelling WB page wait releases timers and listeners immediately', async () => {
  const controller = new AbortController(),
    entered = Promise.withResolvers<void>()
  const waiting = waitForWbPage(
    async () => ({ kind: 'blocked' }),
    controller.signal,
    () => entered.resolve(),
  )
  const rejected = assert.rejects(waiting, /cancel page wait/)
  await entered.promise
  controller.abort(new Error('cancel page wait'))
  await rejected
  assert.equal(getEventListeners(controller.signal, 'abort').length, 0)
})

test('WB automatic reload frame disposal is transient, while real errors and closure remain errors', async () => {
  const wc: any = {
    isDestroyed: () => false,
    mainFrame: {
      executeJavaScript: async () => {
        throw new Error('Render frame was disposed before the script could be executed')
      },
    },
  }
  assert.equal(
    (await readWbPageState(wc, 'collection', new AbortController().signal)).kind,
    'loading',
  )
  wc.mainFrame.executeJavaScript = async () => {
    throw new Error('unexpected parser error')
  }
  await assert.rejects(
    readWbPageState(wc, 'collection', new AbortController().signal),
    /unexpected parser/,
  )
  wc.isDestroyed = () => true
  await assert.rejects(
    readWbPageState(wc, 'collection', new AbortController().signal),
    /窗口已关闭/,
  )
})

test('WB page preparation is outside the API timeout and makes no requests during the countdown', async () => {
  const entered = Promise.withResolvers<void>(),
    release = Promise.withResolvers<void>()
  let calls = 0
  const recovery = new WbRequestRecovery(
    {
      prepare: async () => {
        entered.resolve()
        await release.promise
      },
      request: async () => {
        calls++
        return { status: 200, data: { products: [] } }
      },
      refresh: async () => {
        assert.fail('page wait must not refresh SDK')
      },
    },
    { request: 5, refresh: 10, retry: 0 },
  )
  const result = recovery.json(
    'https://www.wildberries.ru/test',
    new AbortController().signal,
    (data) => Array.isArray(data.products),
  )
  await entered.promise
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(calls, 0)
  release.resolve()
  await result
  assert.equal(calls, 1)
  recovery.destroy()
})
