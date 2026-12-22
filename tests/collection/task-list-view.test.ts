import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import { parse } from '@vue/compiler-sfc'

// 执行页面实际使用的列表及事件处理函数，复现 IPC 乱序和筛选中的实时状态变化。
const source = parse(readFileSync(new URL('../../src/views/selectGoods/index.vue', import.meta.url), 'utf8')).descriptor.scriptSetup!.content
const ast = ts.createSourceFile('task-list.ts', source, ts.ScriptTarget.Latest, true)
const names = new Set(['taskListRequest', 'statusRefreshTimer', 'getTaskList', 'scheduleTaskStatusRefresh', 'getTaskStatus', 'getProgress', 'getTaskExecutionTime'])
const selected = ast.statements.filter(statement => ts.isVariableStatement(statement)
  && statement.declarationList.declarations.some(declaration => names.has(declaration.name.getText(ast))))
const code = ts.transpileModule(selected.map(statement => statement.getText(ast)).join('\n')
  + '\nglobalThis.handlers = { getTaskList, getTaskStatus, getProgress, getTaskExecutionTime };',
{ compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText

function fixture() {
  const calls: { params: any; gate: ReturnType<typeof Promise.withResolvers<any>> }[] = []
  const timers: (() => void)[] = []
  const errors: unknown[] = []
  const context: any = {
    listTimer: undefined,
    loading: { value: false },
    appStore: { platform: 'WB' },
    params: { value: { pageNo: 1, pageSize: 10, taskStatus: 'running' } },
    initParams: { value: { pageNo: 1, pageSize: 10 } },
    tableData: { value: [] }, total: { value: 0 }, selectData: { value: [] },
    tabsRef: { value: { writeLog() {} } },
    knownTaskStatuses: new Map(),
    feedback: { error: (value: unknown) => errors.push(value) },
    toRaw: (value: any) => value,
    setTimeout: (callback: () => void) => { timers.push(callback); return timers.length },
    window: { electronAPI: { invoke: (_channel: string, params: any) => {
      const gate = Promise.withResolvers<any>()
      calls.push({ params, gate })
      return gate.promise
    } } },
  }
  runInNewContext(code, context)
  const respond = (index: number, list: any[], total = list.length) =>
    calls[index]!.gate.resolve({ code: 200, data: { list, total } })
  return { context, calls, timers, errors, respond, ...context.handlers }
}

test('an older status-filter response cannot replace the newer query results', async () => {
  const f = fixture()
  const old = f.getTaskList()
  f.context.params.value.taskStatus = 'failed'
  const latest = f.getTaskList()
  f.respond(1, [{ _id: 'failed', platform: 'WB', taskStatus: 'failed' }])
  await latest
  f.respond(0, [{ _id: 'running', platform: 'WB', taskStatus: 'running' }])
  await old
  assert.equal(f.context.tableData.value[0]._id, 'failed')
  assert.equal(f.context.total.value, 1)
  assert.equal(f.context.loading.value, false)
})

test('status events remove mismatched rows and selections and refresh the filtered total once', async () => {
  const f = fixture()
  f.context.tableData.value = [{ _id: 'a', platform: 'WB', taskStatus: 'running' }]
  f.context.selectData.value = ['a']
  f.getTaskStatus({ task: { _id: 'a', platform: 'WB', taskStatus: 'completed' } })
  assert.equal(f.context.tableData.value.length, 0)
  assert.equal(f.context.selectData.value.length, 0)
  f.getTaskStatus({ task: { _id: 'b', platform: 'WB', taskStatus: 'running' } })
  assert.equal(f.timers.length, 1)
  f.timers[0]!()
  assert.equal(f.calls[0]!.params.taskStatus, 'running')
  f.respond(0, [{ _id: 'b', platform: 'WB', taskStatus: 'running' }])
  await new Promise(setImmediate)
  assert.equal(f.context.tableData.value[0]._id, 'b')
  assert.equal(f.context.total.value, 1)
})

test('progress and status snapshots cannot replace the server execution time, including with an empty value', async () => {
  const f = fixture()
  f.context.tableData.value = [{ _id: 'a', platform: 'WB', taskStatus: 'running', lastRunningTime: '2026-12-21 16:36:50' }]
  for (const lastRunningTime of ['2026-12-21 16:34:36', undefined, null]) {
    await f.getProgress({ collectionTask: { _id: 'a', platform: 'WB', taskStatus: 'running', lastRunningTime, progress: { current: 20 } } })
    f.getTaskStatus({ task: { _id: 'a', platform: 'WB', taskStatus: 'running', lastRunningTime } })
    assert.equal(f.context.tableData.value[0].lastRunningTime, '2026-12-21 16:36:50')
    assert.equal(f.context.tableData.value[0].progress.current, 20)
  }
})

test('server execution time updates one matching row without requesting or refreshing the list', async () => {
  const f = fixture()
  f.context.params.value.taskStatus = undefined
  f.context.tableData.value = [
    { _id: 'a', platform: 'WB', taskStatus: 'running', lastRunningTime: 'old', progress: { current: 20 } },
    { _id: 'b', platform: 'WB', lastRunningTime: 'other' },
  ]
  f.getTaskExecutionTime({ taskId: 'a', platform: 'WB', lastRunningTime: '2026-12-21 16:50:00' })
  assert.equal(f.context.tableData.value[0].lastRunningTime, '2026-12-21 16:50:00')
  assert.equal(f.context.tableData.value[0].progress.current, 20)
  assert.equal(f.context.tableData.value[1].lastRunningTime, 'other')
  f.getTaskExecutionTime({ taskId: 'a', platform: 'OZON', lastRunningTime: 'wrong-platform' })
  f.getTaskExecutionTime({ taskId: 'missing', platform: 'WB', lastRunningTime: 'not-visible' })
  f.getTaskExecutionTime({ taskId: 'a', platform: 'WB' })
  await f.getProgress({ collectionTask: { _id: 'a', platform: 'WB', taskStatus: 'running', lastRunningTime: 'stale' } })
  f.getTaskStatus({ task: { _id: 'a', platform: 'WB', taskStatus: 'running', lastRunningTime: 'stale' } })
  assert.equal(f.context.tableData.value[0].lastRunningTime, '2026-12-21 16:50:00')
  assert.equal(f.calls.length, 0)
  assert.equal(f.timers.length, 0)
})

test('progress events refresh only when task status changes and ignore other platforms', async () => {
  const f = fixture()
  await f.getProgress({ collectionTask: { _id: 'a', platform: 'OZON', taskStatus: 'running' } })
  assert.equal(f.timers.length, 0)
  await f.getProgress({ collectionTask: { _id: 'b', platform: 'WB', taskStatus: 'running' } })
  await f.getProgress({ collectionTask: { _id: 'b', platform: 'WB', taskStatus: 'running' } })
  assert.equal(f.timers.length, 1)
})

test('a shrinking filtered result moves the last page back and fetches that page', async () => {
  const f = fixture()
  f.context.params.value.pageNo = 3
  const query = f.getTaskList()
  f.respond(0, [], 11)
  await new Promise(setImmediate)
  assert.equal(f.calls[1]!.params.pageNo, 2)
  f.respond(1, [{ _id: 'last', platform: 'WB', taskStatus: 'running' }], 11)
  await query
  assert.equal(f.context.params.value.pageNo, 2)
  assert.equal(f.context.tableData.value[0]._id, 'last')
  assert.equal(f.context.loading.value, false)
})
