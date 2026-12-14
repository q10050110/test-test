import { test } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import type { CollectionResult, Task } from '../../electron/services/collection/type.js'

class FakeRunError extends Error {
  constructor(readonly result: CollectionResult) {
    super('failed')
  }
}
class FakeCollection {
  readonly gate = Promise.withResolvers<CollectionResult>()
  started = 0
  cleared = 0
  cancelled = 0
  constructor(readonly info: any) {}
  run() {
    this.started++
    this.info.taskStatus = 'running'
    return this.gate.promise
  }
  getTaskInfo() {
    return this.info
  }
  getPhase() {
    return 'idle'
  }
  outputLog() {}
  updateStatus(status: string) {
    this.info.taskStatus = status
    return Promise.resolve()
  }
  clearStatus() {
    this.cleared++
    return Promise.resolve()
  }
  async cancel() {
    this.cancelled++
    this.info.taskStatus = 'cancelled'
    if (this.started) this.gate.reject(new FakeRunError(this.result('cancelled')))
    else await this.clearStatus()
  }
  complete() {
    this.info.taskStatus = 'completed'
    this.gate.resolve(this.result('completed'))
  }
  result(status: any): CollectionResult {
    return {
      status,
      filePath: '',
      hasUpLimit: false,
      progress: { current: 0, total: 1, totalCount: 1 },
      upGoodsList: [{ id: 'goods' }],
    }
  }
}
let save: (id: string, result: CollectionResult) => Promise<any> = async (
  _id,
  { upGoodsList, ...meta },
) => meta
let request: (config: any) => Promise<any> = async () => ({ data: {} })
class FakeResultStore {
  save(id: string, result: CollectionResult) {
    return save(id, result)
  }
  async summary() {
    return undefined
  }
  async remove() {}
}
;(globalThis as any).__managerMocks = {
  Collection: FakeCollection,
  CollectionRunError: FakeRunError,
  CollectionResultStore: FakeResultStore,
  request: (config: any) => request(config),
}
const hook = registerHooks({
  resolve(specifier, context, next) {
    const mocks: Record<string, string> = {
      './collection.services.js': 'collection',
      './collection-runtime.services.js': 'runtime',
      './collection-result-store.services.js': 'store',
      '../../utils/request.js': 'request',
      '../../log/index.js': 'log',
      '../../log/business.js': 'log',
      '../../utils/system.js': 'system',
      '../../store/index.js': 'account',
      '../memory-monitor.services.js': 'memory',
      './interface.services.js': 'api',
    }
    if (mocks[specifier]) return { url: 'manager-test:' + mocks[specifier], shortCircuit: true }
    return next(specifier, context)
  },
  load(url, context, next) {
    const sources: Record<string, string> = {
      collection: 'export const { Collection, CollectionRunError } = globalThis.__managerMocks;',
      runtime: 'export const collectionDependencies = {};',
      store: 'export const { CollectionResultStore } = globalThis.__managerMocks;',
      request: 'export default globalThis.__managerMocks.request;',
      log: 'export default { info() {}, warn() {}, error() {} };',
      system:
        'export const SysTemUtils = { getAppInfo: () => ({userDataPath: process.cwd()}), fileOperations: { exists: () => false } };',
      account: 'export const operationStore = { get: () => ({_id: "test-account"}) };',
      memory: 'export const memoryMonitor = {};',
      api: 'export const autoUpGoods = async () => "success"; export const autoSaveData = async () => {};',
    }
    const source = sources[url.replace('manager-test:', '')]
    return source ? { format: 'module', shortCircuit: true, source } : next(url, context)
  },
})
const { TaskManager } = await import('../../electron/services/collection/task-manager.services.js')
hook.deregister()
function setup(concurrency = 1) {
  save = async (_id, { upGoodsList, ...meta }) => meta
  request = async () => ({ data: {} })
  const manager: any = Reflect.construct(TaskManager, [])
  manager.setMaxConcurrentTasks(concurrency)
  const add = (id: string) => {
    const task = new FakeCollection({ _id: id, taskStatus: 'noExecuted', taskName: id })
    manager.tasks.set(id, task)
    return task
  }
  return { manager, add }
}

test('WB manager forwards task fields and keeps the platform when backend returns only an ID', async () => {
  const { manager } = setup()
  const calls: any[] = []
  request = async config => { calls.push(config); return { data: { taskId: 'wb-new' } } }
  await manager.addTask({ platform: 'WB', taskName: 'WB', targetUrl: 'https://www.wildberries.ru/seller/123', pricingMode: 'preset', myProfitPercent: 20 })
  assert.equal(calls[0].data.platform, 'WB')
  assert.equal(manager.getTask('wb-new').platform, 'WB')
  assert.equal(manager.getTask('wb-new').myProfitPercent, 20)
  await manager.stopAllTasks()
})

test('WB manager rejects URLs without the required prefix before contacting backend', async () => {
  const { manager } = setup()
  request = async () => { throw new Error('must not contact backend') }
  await assert.rejects(manager.addTask({ platform: 'WB', targetUrl: 'https://www.ozon.ru' }), /https:\/\/www\.wildberries\.ru\//)
})

test('task create and edit submit the WB profit-range contract, preserving zero and removing obsolete fields', async () => {
  const { manager } = setup()
  const calls: any[] = []
  request = async config => { calls.push(config); return { data: { taskId: 'wb-range' } } }
  try {
    const task = { platform: 'WB', taskName: 'WB range', targetUrl: 'https://www.wildberries.ru/', pricingMode: 'filter', targetProfitPercent: 0, targetProfitPercentMax: 30 }
    await manager.addTask(task)
    await manager.addTask({ ...task, _id: 'wb-range', profitMin: 5, profitMax: 20 })
    for (const [index, call] of calls.entries()) {
      assert.equal(call.data.platform, 'WB')
      assert.equal(call.data.basePriceType, 'profitRange')
      assert.equal(call.data.profitMin, index ? 5 : 0)
      assert.equal(call.data.profitMax, index ? 20 : 30)
      assert.equal(call.data.myProfitPercent, null)
      assert.equal('targetProfitPercent' in call.data, false)
      assert.equal('targetProfitPercentMax' in call.data, false)
    }
    assert.match(calls[0].url, /createTask$/)
    assert.match(calls[1].url, /editTask$/)
  } finally { await manager.stopAllTasks() }
})

test('legacy OZON creation and both platform list queries always include platform', async () => {
  const { manager } = setup()
  const calls: any[] = []
  request = async config => {
    calls.push(config)
    return { data: config.url.endsWith('getTaskList') ? { list: [], total: 0 } : { taskId: 'ozon-new' } }
  }
  try {
    await manager.addTask({ taskName: 'OZON', basePriceType: 'originSale', targetProfitPercent: 15 })
    assert.equal(calls[0].data.platform, 'OZON')
    assert.equal(calls[0].data.basePriceType, 'profitRange')
    assert.equal(calls[0].data.profitMin, 15)
    assert.equal('targetProfitPercent' in calls[0].data, false)
    for (const platform of ['WB', 'OZON', undefined]) {
      await manager.getAllTasks({ pageNo: 2, pageSize: 10, platform })
      const call = calls.at(-1)
      assert.equal(call.data.platform, platform ?? 'OZON')
      assert.equal(call.data.pageNo, 2)
      assert.equal(call.data.pageSize, 10)
    }
  } finally { await manager.stopAllTasks() }
})

test('OZON pricing create/edit clears old version fields and persists source-service selection', async () => {
  const { manager } = setup()
  const calls: any[] = []
  request = async config => { calls.push(config); return { data: { taskId: 'ozon-pricing' } } }
  try {
    const task = { taskName: 'OZON', upMode: 2, basePriceType: 'originSale', rejustType: 'fixed', rejustValue: -10,
      pricingMode: 'filter', profitMin: 0, profitMax: 30, sourceType: '1', sourceServices: ['dropshipping', 'freeReturn'] }
    await manager.addTask(task)
    assert.equal(calls[0].data.platform, 'OZON')
    assert.equal(calls[0].data.basePriceType, 'profitRange')
    assert.equal(calls[0].data.profitMin, 0)
    assert.equal(calls[0].data.profitMax, 30)
    assert.equal(calls[0].data.myProfitPercent, null)
    assert.deepEqual(calls[0].data.sourceService, task.sourceServices)
    assert.equal('sourceServices' in calls[0].data, false)
    await manager.addTask({ ...task, _id: 'ozon-pricing', pricingMode: 'preset', myProfitPercent: 0 })
    assert.equal(calls[1].data.basePriceType, null)
    assert.equal(calls[1].data.profitMin, null)
    assert.equal(calls[1].data.profitMax, null)
    assert.equal(calls[1].data.myProfitPercent, 0)
    for (const call of calls) {
      for (const key of ['upMode', 'rejustType', 'rejustValue']) assert.equal(key in call.data, false)
    }
  } finally { await manager.stopAllTasks() }
})

test('manager starts four tasks together and queues the fifth until a slot is released', async () => {
  const { manager, add } = setup(4)
  const ids = ['a', 'b', 'c', 'd', 'e']
  const tasks = ids.map(add)
  try {
    await Promise.all(ids.map(id => manager.startTaskById(id)))
    assert.deepEqual(tasks.map(task => task.started), [1, 1, 1, 1, 0])
    assert.equal(manager.activeTasks.size, 4)
    const finished = manager.executions.get('a')
    tasks[0]!.complete()
    await finished
    assert.equal(tasks[4]!.started, 1)
    assert.equal(manager.activeTasks.size, 4)
  } finally { await manager.stopAllTasks() }
})

test('both platforms submit sourceService as an array on create and explicitly clear it on edit', async () => {
  for (const platform of ['OZON', 'WB']) {
    const { manager } = setup()
    const calls: any[] = []
    request = async config => { calls.push(config); return { data: { taskId: 'source-task' } } }
    try {
      const task = { platform, taskName: 'source', targetUrl: 'https://www.wildberries.ru/',
        sourceService: 'dropshipping,freeReturn', sourceServices: ['freeShipping'] }
      await manager.addTask(task)
      assert.deepEqual(calls[0].data.sourceService, ['dropshipping', 'freeReturn'])
      assert.equal('sourceServices' in calls[0].data, false)
      await manager.addTask({ ...task, _id: 'source-task', sourceService: [] })
      assert.deepEqual(calls[1].data.sourceService, [])
      assert.equal('sourceServices' in calls[1].data, false)
      assert.deepEqual(manager.getTask('source-task').sourceService, [])
    } finally { await manager.stopAllTasks() }
  }
})

test('raising the task count to eight starts the other four while the first four remain unfinished', async () => {
  const { manager, add } = setup(4)
  const ids = Array.from({ length: 8 }, (_, index) => `task-${index}`)
  const tasks = ids.map(add)
  try {
    await Promise.all(ids.map(id => manager.startTaskById(id)))
    assert.deepEqual(tasks.map(task => task.started), [1, 1, 1, 1, 0, 0, 0, 0])
    manager.setMaxConcurrentTasks(8)
    assert.deepEqual(tasks.map(task => task.started), Array(8).fill(1))
    assert.equal(manager.activeTasks.size, 8)
    assert.equal(manager.taskQueue.length, 0)
  } finally { await manager.stopAllTasks() }
})

test('queue refresh skips missing entries and fills every available task slot', async () => {
  const { manager, add } = setup(8)
  const ids = Array.from({ length: 8 }, (_, index) => `task-${index}`)
  const tasks = ids.map(add)
  manager.taskQueue.push('missing-task', ...ids)
  try {
    manager.refreshTaskQueue()
    assert.deepEqual(tasks.map(task => task.started), Array(8).fill(1))
    assert.equal(manager.activeTasks.size, 8)
  } finally { await manager.stopAllTasks() }
})

test('late pending status synchronization cannot overwrite a task that has already started', async () => {
  const { manager, add } = setup()
  const a = add('a'), b = add('b'), gate = Promise.withResolvers<void>()
  const events: any[] = []
  manager.setMainWindow({ isDestroyed: () => false, webContents: { send: (channel: string, data: any) => {
    if (channel === 'task-status-update') events.push(data)
  } } })
  b.updateStatus = (status: string) => { b.info.taskStatus = status; return gate.promise }
  try {
    await manager.startTaskById('a')
    const startingB = manager.startTaskById('b')
    const finished = manager.executions.get('a')
    a.complete()
    await finished
    assert.equal(b.started, 1)
    gate.resolve()
    await startingB
    assert.equal(events.filter(event => event.task._id === 'b').at(-1)?.status, 'running')
  } finally { gate.resolve(); await manager.stopAllTasks() }
})

test('manager retains concurrency slot until result persistence and cleanup finish', async () => {
  const { manager, add } = setup()
  const a = add('a'),
    b = add('b')
  const entered = Promise.withResolvers<void>()
  const disk = Promise.withResolvers<void>()
  save = async (_id, { upGoodsList, ...meta }) => {
    entered.resolve()
    await disk.promise
    return meta
  }
  await manager.startTaskById('a')
  await manager.startTaskById('b')
  const aFinished = manager.executions.get('a')
  a.complete()
  await entered.promise
  manager.refreshTaskQueue()
  assert.equal(b.started, 0)
  assert.equal(manager.activeTasks.size, 1)
  disk.resolve()
  await aFinished
  assert.equal(a.cleared, 1)
  assert.equal(b.started, 1)
  assert.equal('upGoodsList' in manager.filePathList.get('a'), false)
  const bFinished = manager.executions.get('b')
  b.complete()
  await bFinished
  assert.equal(manager.tasks.size, 0)
  assert.equal(manager.activeTasks.size, 0)
  assert.equal(manager.executions.size, 0)
})

test('result persistence failure cannot prevent task removal or the next queued task', async () => {
  const { manager, add } = setup()
  const a = add('a'),
    b = add('b')
  save = async () => {
    throw new Error('disk full')
  }
  await manager.startTaskById('a')
  await manager.startTaskById('b')
  const finished = manager.executions.get('a')
  a.complete()
  await finished
  assert.equal(manager.tasks.has('a'), false)
  assert.equal(a.cleared, 1)
  assert.equal(b.started, 1)
  const bFinished = manager.executions.get('b')
  b.complete()
  await bFinished
})

test('stopAll shares one completion promise and cancels pending tasks without starting them', async () => {
  const { manager, add } = setup()
  const a = add('a'),
    b = add('b')
  await manager.startTaskById('a')
  await manager.startTaskById('b')
  const first = manager.stopAllTasks()
  assert.equal(first, manager.stopAllTasks())
  await first
  assert.equal(a.cancelled, 1)
  assert.equal(b.cancelled, 1)
  assert.equal(b.started, 0)
  assert.equal(manager.tasks.size, 0)
  assert.equal(manager.activeTasks.size, 0)
  assert.equal(manager.executions.size, 0)
})

test('cancel pending task releases its actor and removes registry entry', async () => {
  const { manager, add } = setup()
  const pending = add('pending')
  await manager.cancelTask('pending')
  assert.equal(pending.cleared, 1)
  assert.equal(manager.tasks.has('pending'), false)
})

test('restart can load a completed task from server after prior instance was removed', async () => {
  const { manager } = setup()
  request = async () => ({ data: { _id: 'old', taskName: 'old', taskStatus: 'completed' } as Task })
  await manager.reExecuteTask('old')
  const task = manager.tasks.get('old') as FakeCollection
  assert.equal(task.started, 1)
  const finished = manager.executions.get('old')
  task.complete()
  await finished
})

test('destroyed renderer cannot strand active task bookkeeping', async () => {
  const { manager, add } = setup()
  manager.setMainWindow({
    isDestroyed: () => false,
    webContents: {
      send() {
        throw new Error('renderer closed')
      },
    },
  })
  const task = add('a')
  await manager.startTaskById('a')
  const finished = manager.executions.get('a')
  task.complete()
  await finished
  assert.equal(manager.tasks.size, 0)
  assert.equal(manager.activeTasks.size, 0)
  assert.equal(manager.executions.size, 0)
})

test('task list preserves stopping while remote status and result persistence lag behind', async () => {
  const { manager, add } = setup()
  const task = add('a')
  const entered = Promise.withResolvers<void>()
  const disk = Promise.withResolvers<void>()
  save = async (_id, { upGoodsList, ...summary }) => {
    entered.resolve()
    await disk.promise
    return summary
  }
  request = async () => ({ data: { list: [{ _id: 'a', taskStatus: 'running' }], total: 1 } })
  await manager.startTaskById('a')
  const cancelling = manager.cancelTask('a')
  await entered.promise
  assert.equal(manager.getTask('a').phase, 'stopping')
  assert.equal((await manager.getAllTasks({ pageNo: 1, pageSize: 10 })).list[0].phase, 'stopping')
  disk.resolve()
  const ended = await cancelling
  assert.equal(ended.taskStatus, 'cancelled')
  const refreshed = await manager.getAllTasks({ pageNo: 1, pageSize: 10 })
  assert.equal(refreshed.list[0].taskStatus, 'cancelled')
  assert.equal(refreshed.list[0].phase, 'cancelled')
  assert.equal(task.cancelled, 1)
})
