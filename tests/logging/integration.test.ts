import { test } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { listLogFiles, localLogDate, logFileInfo } from '../../electron/log/file-store.js'

test('real electron-log routes categories, records errors once and exports all new and legacy files', async (t) => {
  const prefix = join(tmpdir(), 'shopbang-log-integration-')
  const directory = mkdtempSync(prefix)
  const handlers = new Map<string, (...args: any[]) => void>()
  ;(globalThis as any).__logElectron = {
    app: { getPath: () => directory, getVersion: () => 'test', isPackaged: false },
    ipcMain: {
      handle: (name: string, handler: (...args: any[]) => void) => handlers.set(name, handler),
    },
  }
  const hook = registerHooks({
    resolve(specifier, context, next) {
      if (specifier === 'electron') return { url: 'logging-test:electron', shortCircuit: true }
      return next(specifier, context)
    },
    load(url, context, next) {
      if (url === 'logging-test:electron')
        return {
          format: 'module',
          shortCircuit: true,
          source: `export const { app, ipcMain } = globalThis.__logElectron;
          export const dialog = {}, shell = {}, clipboard = {}, nativeImage = {}, screen = {},
          powerMonitor = {}, systemPreferences = {}, Menu = {};
          export class Notification {} export class Tray {} export class BrowserWindow {}`,
        }
      return next(url, context)
    },
  })
  t.after(() => {
    hook.deregister()
    assert.ok(directory.startsWith(prefix))
    rmSync(directory, { recursive: true, force: true })
    delete (globalThis as any).__logElectron
  })

  const { default: log, initLogger } = await import('../../electron/log/index.js')
  const { default: businessLog } = await import('../../electron/log/business.js')
  const { SysTemUtils } = await import('../../electron/utils/system.js')
  const { registerLogIpc } = await import('../../electron/ipc/log.ipc.js')
  const originalConsole = log.transports.console.writeFn
  log.transports.console.writeFn = () => {}
  t.after(() => {
    log.errorHandler.stopCatching()
    log.transports.console.writeFn = originalConsole
  })

  const rejectionsBefore = process.listenerCount('unhandledRejection')
  const exceptionsBefore = process.listenerCount('uncaughtException')
  initLogger()
  initLogger()
  assert.equal(process.listenerCount('unhandledRejection'), rejectionsBefore + 1)
  assert.equal(process.listenerCount('uncaughtException'), exceptionsBefore + 1)
  assert.equal(log.transports.file.level, false)
  log.info('system-marker')
  businessLog.info('business-marker', { taskId: 'task-1', taskName: '采集任务', phase: 'collecting' })
  businessLog.debug('business-stage-debug-not-in-file')
  businessLog.error('business-error', { taskId: 'task-1' }, new Error('stack-marker'))
  businessLog.info('second-task-marker', { taskId: 'task-2', taskName: '采集任务' })
  businessLog.info('unscoped-marker')
  log.debug('debug-not-in-file')
  ;(log.errorHandler as any).handleError(new Error('uncaught-marker'))
  registerLogIpc()
  handlers.get('log-info')!({}, ['renderer-marker'])

  const logDirectory = join(directory, 'logs')
  const files = listLogFiles(logDirectory)
  const system = files
    .filter((path) => logFileInfo(basename(path))?.category === 'system')
    .map((path) => readFileSync(path, 'utf8'))
    .join('')
  const business = files
    .filter((path) => logFileInfo(basename(path))?.category === 'business')
    .map((path) => readFileSync(path, 'utf8'))
    .join('')
  assert.ok(system.includes('system-marker'))
  assert.ok(system.includes('[renderer]'))
  assert.ok(system.includes('renderer-marker'))
  assert.equal(system.includes('business-marker'), false)
  assert.equal(system.match(/Error: uncaught-marker/g)?.length, 1)
  assert.ok(business.includes('business-marker'))
  assert.equal(business.includes('business-stage-debug-not-in-file'), false)
  assert.ok(business.includes("taskId: 'task-1'"))
  assert.ok(business.includes('Error: stack-marker'))
  assert.ok(business.includes('integration.test.ts:'))
  assert.equal(business.includes('system-marker'), false)
  assert.equal(system.includes('debug-not-in-file'), false)
  assert.ok(system.includes('unscoped-marker'))
  assert.equal(files.filter(file => logFileInfo(basename(file))?.category === 'system').length, 1)
  const firstTask = readFileSync(join(logDirectory, '采集任务+task-1.txt'), 'utf8')
  const secondTask = readFileSync(join(logDirectory, '采集任务+task-2.txt'), 'utf8')
  assert.ok(firstTask.includes('business-marker') && firstTask.includes('stack-marker'))
  assert.equal(firstTask.includes('second-task-marker'), false)
  assert.equal(secondTask.includes('stack-marker'), false)

  const today = localLogDate(new Date())
  writeFileSync(join(logDirectory, `${today}.log`), 'legacy')
  writeFileSync(join(logDirectory, `${today}.old.log`), 'legacy archive')
  const expected = listLogFiles(logDirectory)
    .map((path) => basename(path))
    .sort()
  assert.deepEqual(
    SysTemUtils.logOperations
      .getLogFiles()
      .map((path) => basename(path))
      .sort(),
    expected,
  )
  const all = join(directory, 'all'),
    recent = join(directory, 'recent')
  mkdirSync(all)
  mkdirSync(recent)
  assert.equal(await SysTemUtils.logOperations.exportAllLogs(all), true)
  assert.equal(await SysTemUtils.logOperations.exportRecentLogs(1, recent), true)
  for (const target of [all, recent]) {
    const exported = join(target, readdirSync(target)[0]!)
    assert.deepEqual(readdirSync(exported).sort(), expected)
  }
})
