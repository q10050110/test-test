import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CollectionResultStore } from '../../electron/services/collection/collection-result-store.services.js'

const result = () => ({
  status: 'completed' as const,
  filePath: '',
  progress: { current: 0, total: 1, totalCount: 1 },
  hasUpLimit: false,
  upGoodsList: [{ id: '1' }],
})

test('result cache exists only in memory and cannot survive a new instance', async () => {
  const store = new CollectionResultStore()
  const data = result()
  const summary = await store.save('task', data)
  assert.equal('upGoodsList' in summary, false)
  assert.deepEqual(await store.summary('task'), summary)
  assert.deepEqual(await store.goods('task'), data.upGoodsList)
  const restarted = new CollectionResultStore()
  assert.equal(await restarted.summary('task'), undefined)
  await assert.rejects(restarted.goods('task'), /本次运行没有/)
  await store.remove('task')
  assert.equal(await store.summary('task'), undefined)
  await assert.rejects(store.goods('task'), /本次运行没有/)
})

test('result cache releases goods on eviction, account switch and cancellation', async () => {
  const store = new CollectionResultStore(2)
  for (const id of ['a', 'b', 'c']) await store.save(id, result())
  assert.equal(await store.summary('a'), undefined)
  await assert.rejects(store.goods('a'), /本次运行没有/)
  assert.ok(await store.summary('b'))
  store.clear()
  assert.equal(await store.summary('b'), undefined)
  await assert.rejects(store.goods('c'), /本次运行没有/)
  const controller = new AbortController()
  controller.abort(new Error('cancelled cache'))
  await assert.rejects(store.save('cancelled', result(), controller.signal), /cancelled cache/)
  assert.equal(await store.summary('cancelled'), undefined)
})
