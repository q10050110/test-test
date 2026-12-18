import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter, getEventListeners } from 'node:events'
import { registerHooks } from 'node:module'

class FakeContents extends EventEmitter {
  get mainFrame() {
    return { executeJavaScript: (script: string) => script.includes('document.readyState') ? Promise.resolve(true) : this.executeJavaScript() }
  }
  destroyed = false
  stopped = false
  readonly session = { userAgent: '', setUserAgent(value: string) { this.userAgent = value } }
  userAgent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 electron_template/1.0.30 Chrome/142.0.7444.61 Electron/39.2.7 Safari/537.36'
  getUserAgent() { return this.userAgent }
  setUserAgent(value: string) { this.userAgent = value }
  isDestroyed() {
    return this.destroyed
  }
  stop() {
    this.stopped = true
  }
  getURL() {
    return 'https://test/page'
  }
  executeJavaScript() {
    return Promise.resolve('')
  }
}
class FakeWindow extends EventEmitter {
  static instances: FakeWindow[] = []
  readonly contents = new FakeContents()
  destroyed = false
  constructor(readonly options: any) {
    super()
    FakeWindow.instances.push(this)
  }
  get webContents() {
    if (this.destroyed) throw new Error('Object has been destroyed')
    return this.contents
  }
  isDestroyed() {
    return this.destroyed
  }
  loadURL() {
    return Promise.resolve()
  }
  destroy() {
    this.destroyed = true
    this.contents.destroyed = true
    this.emit('closed')
  }
}
const ipc = new EventEmitter()
;(globalThis as any).__collectionElectron = { BrowserWindow: FakeWindow, ipcMain: ipc }
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'electron') return { url: 'test:electron', shortCircuit: true }
    if ((specifier === '../../log/index.js' || specifier === '../../log/business.js')) return { url: 'test:log', shortCircuit: true }
    return next(specifier, context)
  },
  load(url, context, next) {
    if (url === 'test:electron')
      return {
        format: 'module',
        shortCircuit: true,
        source: 'export const { BrowserWindow, ipcMain } = globalThis.__collectionElectron; export const app = { isPackaged: false, getName: () => "electron_template" }; export const session = { defaultSession: {} };',
      }
    if (url === 'test:log')
      return {
        format: 'module',
        shortCircuit: true,
        source: 'export default { info() {}, warn() {}, error() {} };',
      }
    return next(url, context)
  },
})
const { MainWindowService } =
  await import('../../electron/services/collection/main-window.services.js')
const { WindowService } = await import('../../electron/services/collection/1688-window.services.js')
const { BrowserWindowService } = await import('../../electron/services/common/browser-window.services.js')
const { MainWindowService: InspectionWindowService } = await import('../../electron/services/inspection/main-window.services.js')
const { WbWindowService } = await import('../../electron/services/wb/main-window.services.js')
const { acquireWbRequests } = await import('../../electron/services/wb/request-window.services.js')
hooks.deregister()

const wbCardUrl = 'https://basket-01.wbcontent.net/vol1/part100/100001/info/ru/card.json'

test('WB CDN card JSON uses the supplied Session without credentials or an extra WB page', async () => {
  const before = FakeWindow.instances.length
  const calls: any[] = []
  const session: any = { async fetch(url: string, options: any) {
    assert.equal(this, session)
    calls.push({ url, options })
    return new Response(JSON.stringify({ nm_id: 100001, imt_id: 90001 }), {
      headers: { 'content-type': 'application/json' },
    })
  } }
  const requests = acquireWbRequests(session)
  try {
    assert.deepEqual(await requests.json(wbCardUrl, new AbortController().signal, data => !!data.imt_id), {
      nm_id: 100001, imt_id: 90001,
    })
    assert.equal(calls.length, 1)
    assert.equal(calls[0].url, wbCardUrl)
    assert.equal(calls[0].options.credentials, 'omit')
    assert.equal(FakeWindow.instances.length, before)
  } finally { requests.release() }
})

test('WB missing CDN cards return undefined on 404', async () => {
  let calls = 0
  const requests = acquireWbRequests({ async fetch() {
    calls++
    return new Response('missing', { status: 404 })
  } } as any)
  try {
    assert.equal(await requests.json(wbCardUrl, new AbortController().signal, () => false), undefined)
    assert.equal(calls, 1)
  } finally { requests.release() }
})

test('WB CDN cancellation and last-owner release abort network requests without opening a page', async () => {
  for (const cancel of ['task', 'release']) {
    const entered = Promise.withResolvers<AbortSignal>()
    const session: any = { async fetch(_url: string, options: any) {
      entered.resolve(options.signal)
      return new Promise((_resolve, reject) => {
        options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true })
      })
    } }
    const requests = acquireWbRequests(session)
    const controller = new AbortController()
    const running = requests.json(wbCardUrl, controller.signal, () => true)
    const rejected = assert.rejects(running, /cancel WB card|任务已取消/)
    try {
      const active = await entered.promise
      if (cancel === 'task') controller.abort(new Error('cancel WB card'))
      else requests.release()
      await rejected
      assert.equal(active.aborted, true)
    } finally { requests.release() }
  }
})

test('WB CDN HTTP and malformed responses report the endpoint without refreshing site login', async () => {
  for (const [status, body] of [[403, '<html>denied</html>'], [200, '<html>not JSON</html>'], [200, '{}']] as const) {
    const before = FakeWindow.instances.length
    let calls = 0
    const requests = acquireWbRequests({ async fetch() {
      calls++
      return new Response(body, { status, headers: { 'content-type': 'text/html' } })
    } } as any)
    try {
      await assert.rejects(requests.json(wbCardUrl, new AbortController().signal, data => !!data.imt_id), error => {
        assert.ok(error instanceof Error)
        assert.ok(error.message.includes(wbCardUrl))
        assert.ok(error.message.includes(`HTTP ${status}`))
        return true
      })
      assert.equal(calls, 1)
      assert.equal(FakeWindow.instances.length, before)
    } finally { requests.release() }
  }
})

test('WB CDN network errors retain the failing URL and Chromium error after bounded retries', async () => {
  let calls = 0
  const requests = acquireWbRequests({ async fetch() {
    calls++
    throw new TypeError('net::ERR_CONNECTION_RESET')
  } } as any)
  try {
    await assert.rejects(requests.json(wbCardUrl, new AbortController().signal, () => true), error => {
      assert.ok(error instanceof Error)
      assert.ok(error.message.includes(wbCardUrl))
      assert.match(error.message, /商品卡片.*ERR_CONNECTION_RESET/)
      return true
    })
    assert.equal(calls, 3)
  } finally { requests.release() }
})

test('WB startup keeps the HTTP risk page open and waits for the site to retry before creating request services', async () => {
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>()
  const states: any[] = []
  let observed = 0
  const service = new WbWindowService(() => {}, state => { states.push(state); if (state.phase === 'waiting') entered.resolve() })
  const opening = service.createCollectionWindow('https://www.wildberries.ru/catalog/test')
  const win = FakeWindow.instances.at(-1)!
  win.contents.executeJavaScript = async () => {
    if (!observed++) return { kind:'blocked', retryAfterSeconds:13 } as any
    await release.promise
    return { kind:'ready' } as any
  }
  let settled = false
  void opening.then(() => { settled = true })
  win.contents.emit('did-fail-load', {}, -379, 'ERR_HTTP_RESPONSE_CODE_FAILURE', 'https://www.wildberries.ru/catalog/test', true)
  win.contents.emit('dom-ready')
  try {
    await entered.promise
    assert.equal(settled, false)
    assert.equal(win.destroyed, false)
    assert.equal(states[0].retryAfterSeconds, 13)
    assert.equal(win.contents.userAgent.includes('Electron/'), false)
    assert.equal(win.contents.userAgent.includes('electron_template/'), false)
    assert.ok(win.contents.userAgent.includes('Chrome/142.0.7444.61'))
    assert.equal(win.contents.session.userAgent, win.contents.userAgent)
    release.resolve()
    await opening
    assert.equal(states.at(-1).phase, 'ready')
  } finally { release.resolve(); service.destroy() }
})

test('cancelling WB startup while the first page is blocked closes the window and releases listeners', async () => {
  const entered = Promise.withResolvers<void>(), controller = new AbortController()
  const service = new WbWindowService(() => {}, state => { if (state.phase === 'waiting') entered.resolve() })
  const opening = service.createCollectionWindow('https://www.wildberries.ru/', controller.signal)
  const rejected = assert.rejects(opening, /cancel WB startup/)
  const win = FakeWindow.instances.at(-1)!
  win.contents.executeJavaScript = async () => ({ kind:'blocked' }) as any
  win.contents.emit('dom-ready')
  await entered.promise
  controller.abort(new Error('cancel WB startup'))
  await rejected
  assert.equal(win.destroyed, true)
  assert.equal(getEventListeners(controller.signal, 'abort').length, 0)
  assert.equal(win.contents.listenerCount('did-fail-load'), 0)
})

class TestWindowService extends BrowserWindowService {
  scroll() { return this.scrollWindow() }
  async open(timeoutMs = 1000) {
    const win = this.createBrowserWindow()
    try {
      await this.loadWindow(win, 'https://test', { timeoutMs })
      return win
    } catch (error) {
      this.destroy()
      throw error
    }
  }
}

test('HTML reading and scrolling bypass WebContents loading waits once the page is visible', async () => {
  const service = new TestWindowService()
  const opening = service.open()
  const win = FakeWindow.instances.at(-1)!
  win.contents.emit('did-finish-load')
  await opening
  win.contents.executeJavaScript = () => { assert.fail('must not use WebContents script execution') }
  Object.defineProperty(win.contents, 'mainFrame', { value: {
    executeJavaScript: async (script: string) => script.includes('outerHTML') ? '<html><body>visible</body></html>' : true,
  } })
  try {
    assert.equal((await service.getHTML()).html, '<html><body>visible</body></html>')
    assert.equal(await service.scroll(), true)
  } finally { service.destroy() }
})

test('shared window load deadline destroys the window and detaches all owned listeners', async () => {
  const service = new TestWindowService()
  await assert.rejects(service.open(10), /超时/)
  const win = FakeWindow.instances.at(-1)!
  assert.equal(win.destroyed, true)
  assert.equal(win.listenerCount('closed'), 0)
  assert.equal(win.contents.listenerCount('did-finish-load'), 0)
  assert.equal(win.contents.listenerCount('render-process-gone'), 0)
})

test('shared window crash rejects the pending load and notifies the owner once', async () => {
  let closed = 0
  const service = new TestWindowService(() => { closed++ })
  const opened = service.open()
  const rejected = assert.rejects(opened, /渲染进程退出/)
  const win = FakeWindow.instances.at(-1)!
  win.contents.emit('render-process-gone')
  await rejected
  service.destroy()
  assert.equal(closed, 1)
  assert.equal(win.listenerCount('closed'), 0)
})

test('shared HTML reader rejects late content after cancellation', async () => {
  const service = new TestWindowService()
  const opened = service.open()
  const win = FakeWindow.instances.at(-1)!
  win.contents.emit('did-finish-load')
  await opened
  const gate = Promise.withResolvers<string>()
  win.contents.executeJavaScript = () => gate.promise
  const controller = new AbortController()
  const content = service.getHTML(controller.signal)
  const rejected = assert.rejects(content, /cancel/)
  controller.abort(new Error('cancel'))
  gate.resolve('<html>late</html>')
  await rejected
  service.destroy()
})

test('inspection inherits loading but still awaits its private page checks', async () => {
  const service = new InspectionWindowService(() => {})
  const gate = Promise.withResolvers<void>()
  let checked = false
  service.checkPage = async () => { await gate.promise; checked = true }
  const opened = service.createCollectionWindow('https://test')
  const win = FakeWindow.instances.at(-1)!
  assert.equal(win.options.webPreferences.webSecurity, false)
  win.contents.emit('dom-ready')
  await new Promise(resolve => setTimeout(resolve, 5))
  assert.equal(checked, false)
  gate.resolve()
  await opened
  assert.equal(checked, true)
  service.destroy()
  assert.equal(win.listenerCount('closed'), 0)
})

test('inspection page-check rejection closes its inherited window', async () => {
  const service = new InspectionWindowService(() => {})
  service.checkPage = async () => { throw new Error('page check failed') }
  const opened = service.createCollectionWindow('https://test')
  const rejected = assert.rejects(opened, /page check failed/)
  const win = FakeWindow.instances.at(-1)!
  win.contents.emit('dom-ready')
  await rejected
  assert.equal(win.destroyed, true)
})

test('page collection window awaits verification before its creation resolves', async () => {
  const service = new MainWindowService(() => {})
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>()
  service.checkPage = async () => { entered.resolve(); await release.promise }
  let ready = false
  const opened = service.createCollectionWindow('https://test').then(win => { ready = true; return win })
  const win = FakeWindow.instances.at(-1)!
  win.contents.emit('dom-ready')
  try {
    await entered.promise
    assert.equal(ready, false)
    release.resolve()
    await opened
    assert.equal(ready, true)
  } finally { release.resolve(); service.destroy() }
})

test('collection startup verification failure rejects and closes the window', async () => {
  const service = new MainWindowService(() => {})
  service.checkPage = async () => { throw new Error('page check failed') }
  const opened = service.createCollectionWindow('https://test')
  const rejected = assert.rejects(opened, /page check failed/)
  const win = FakeWindow.instances.at(-1)!
  win.contents.emit('dom-ready')
  await rejected
  assert.equal(win.destroyed, true)
})

test('aborting main-window creation rejects and removes loading listeners and abort listener', async () => {
  let abnormal = 0
  const main = new MainWindowService(() => {
    abnormal++
  })
  const controller = new AbortController()
  const created = main.createCollectionWindow('https://test', controller.signal)
  const rejected = assert.rejects(created, /cancel/)
  const win = FakeWindow.instances.at(-1)!
  controller.abort(new Error('cancel'))
  await rejected
  assert.equal(win.destroyed, true)
  assert.equal(win.contents.listenerCount('dom-ready'), 0)
  assert.equal(win.contents.listenerCount('did-fail-load'), 0)
  assert.equal(getEventListeners(controller.signal, 'abort').length, 0)
  assert.equal(abnormal, 0)
})

test('main-frame load failure closes window and removes pending handlers', async () => {
  const main = new MainWindowService(() => {})
  const created = main.createCollectionWindow('https://test')
  const rejected = assert.rejects(created, /load failed/)
  const win = FakeWindow.instances.at(-1)!
  win.contents.emit('did-fail-load', {}, -105, 'load failed', 'https://test', true)
  await rejected
  assert.equal(win.destroyed, true)
  assert.equal(win.contents.listenerCount('did-fail-load'), 0)
})

test('cancelling an image-search window releases IPC, abort listener and browser', async () => {
  const source = new WindowService({} as any)
  const controller = new AbortController()
  const created = source.createWindow('1', 'cover', controller.signal)
  const rejected = assert.rejects(created, /cancel/)
  await new Promise(setImmediate)
  const win = FakeWindow.instances.at(-1)!
  const id = win.options.webPreferences.additionalArguments[0].slice('--winId='.length)
  assert.equal(ipc.listenerCount('result-page-' + id), 1)
  controller.abort(new Error('cancel'))
  await rejected
  assert.equal(win.destroyed, true)
  assert.equal(ipc.listenerCount('result-page-' + id), 0)
  assert.equal(win.contents.listenerCount('dom-ready'), 0)
  assert.equal(getEventListeners(controller.signal, 'abort').length, 0)
  source.destroy()
})

test('three image searches start on DOM readiness while full page loads are still pending', async () => {
  const source = new WindowService({} as any)
  const originalLoad = FakeWindow.prototype.loadURL
  const loads = Array.from({ length: 3 }, () => Promise.withResolvers<void>())
  let loadIndex = 0, started = 0
  FakeWindow.prototype.loadURL = () => loads[loadIndex++]!.promise
  ;(source as any).startSearch = async () => { started++ }
  const controllers = Array.from({ length: 3 }, () => new AbortController())
  const pending = controllers.map(controller => source.createWindow('1', 'cover', controller.signal))
  const settled = Promise.allSettled(pending)
  try {
    await new Promise(setImmediate)
    const windows = FakeWindow.instances.slice(-3)
    assert.equal(loadIndex, 3)
    assert.equal(started, 0)
    for (const win of windows) {
      win.contents.emit('dom-ready')
      win.contents.emit('dom-ready')
    }
    await new Promise(setImmediate)
    assert.equal(started, 3)
    // 上传触发导航使旧 loadURL 被中止时，不应使正在等待结果的图搜失败。
    for (const load of loads) load.reject(Object.assign(new Error('ERR_ABORTED'), { errno: -3 }))
    await new Promise(setImmediate)
    assert.ok(windows.every(win => !win.destroyed))
  } finally {
    for (const controller of controllers) controller.abort(new Error('cancel test'))
    for (const load of loads) load.resolve()
    await settled
    source.destroy()
    FakeWindow.prototype.loadURL = originalLoad
  }
})

test('unexpected image-search window close rejects without accessing destroyed webContents', async () => {
  const source = new WindowService({} as any)
  const created = source.createWindow('1', 'cover')
  const rejected = assert.rejects(created, /窗口异常关闭/)
  await new Promise(setImmediate)
  const win = FakeWindow.instances.at(-1)!
  const id = win.options.webPreferences.additionalArguments[0].slice('--winId='.length)
  win.destroy()
  await rejected
  assert.equal(ipc.listenerCount('result-page-' + id), 0)
  source.destroy()
})

test('image search reads ready cards even when the preload result notification never arrives', { timeout: 2000 }, async () => {
  const result = { link1688: 'https://detail.1688.com/offer/1.html', sourcePrice: 10 }
  const source = new WindowService({ '1688Parse': async () => result } as any, { resultTimeoutMs: 500, pollMs: 1 })
  ;(source as any).startSearch = async () => {}
  const stages: string[] = []
  const running = source.createWindow('0', 'cover', undefined, { taskId: 'task', goodsId: 'one', onStage: stage => stages.push(stage) })
  await new Promise(setImmediate)
  const win = FakeWindow.instances.at(-1)!
  ;(win.contents as any).executeJavaScript = async (script: string) => script.includes('const layout') ? true : '<html>ready</html>'
  win.contents.emit('dom-ready')
  assert.deepEqual(await running, result)
  assert.ok(stages.includes('等待结果商品'))
  assert.ok(stages.includes('排序并读取结果'))
  assert.equal(win.destroyed, true)
  const id = win.options.webPreferences.additionalArguments[0].slice('--winId='.length)
  assert.equal(ipc.listenerCount('result-page-' + id), 0)
  source.destroy()
})

test('image search sorts before applying services so a sorting refresh cannot clear their checks', async () => {
  const order: string[] = [], stages: string[] = []
  let selected = false
  const source = new WindowService({ '1688Parse': async () => { order.push('parse'); assert.equal(selected, true); return { sourcePrice: 10 } } } as any,
    { resultTimeoutMs: 500, serviceTimeoutMs: 500, sortDelayMs: 0, pollMs: 1 })
  ;(source as any).startSearch = async () => {}
  const running = source.createWindow('1', 'cover', undefined, { sourceServices: ['freeReturn'], onStage: stage => stages.push(stage) })
  await new Promise(setImmediate)
  const win = FakeWindow.instances.at(-1)!
  ;(win.contents as any).executeJavaScript = async (script: string) => {
    if (script.includes('const labels')) {
      if (script.includes('"key":"freeReturn"')) { selected = true; order.push('service') }
      return { controls: Object.fromEntries(['dropshipping', 'freeShipping', 'freeReturn'].map(key => [key, { found: true, selected: key === 'freeReturn' && selected }])), ready: true, busy: false, empty: false }
    }
    if (script.includes('const layout')) return true
    if (script.includes('sortItem--')) { selected = false; order.push('sort'); return true }
    return '<html>filtered offers</html>'
  }
  win.contents.emit('dom-ready')
  assert.deepEqual(await running, { sourcePrice: 10 })
  assert.deepEqual(order, ['sort', 'service', 'parse'])
  assert.ok(stages.includes('筛选货源服务'))
  assert.equal(win.destroyed, true)
  source.destroy()
})

test('all source services remain selected together with comprehensive, price and sales preferences', async () => {
  const keys = ['dropshipping', 'freeShipping', 'freeReturn']
  for (const sourceType of ['0', '1', '2']) {
    const selected = new Set<string>()
    const order: string[] = []
    let appliedSort = '0'
    const source = new WindowService({ '1688Parse': async () => {
      assert.deepEqual([...selected], keys)
      assert.equal(appliedSort, sourceType)
      order.push('parse')
      return { sourcePrice: 10 }
    } } as any, { resultTimeoutMs: 500, readTimeoutMs: 500, serviceTimeoutMs: 500, sortDelayMs: 0, pollMs: 1 })
    ;(source as any).startSearch = async () => {}
    const running = source.createWindow(sourceType, 'cover', undefined, { sourceServices: keys })
    await new Promise(setImmediate)
    const win = FakeWindow.instances.at(-1)!
    ;(win.contents as any).executeJavaScript = async (script: string) => {
      if (script.includes('sortItem--')) {
        assert.ok(script.includes(sourceType === '1' ? 'const label = "价格"' : 'const label = "销量"'))
        selected.clear()
        appliedSort = sourceType
        order.push('sort')
        return true
      }
      if (script.includes('const labels')) {
        const change = JSON.parse(script.match(/const change = (.*);/)![1]!)
        if (change) {
          if (change.selected) selected.add(change.key)
          else selected.delete(change.key)
          order.push(change.key)
        }
        return { controls: Object.fromEntries(keys.map(key => [key, { found: true, selected: selected.has(key) }])), ready: true, busy: false, empty: false }
      }
      if (script.includes('const layout')) return true
      return '<html>sorted and service-filtered offers</html>'
    }
    try {
      win.contents.emit('dom-ready')
      assert.deepEqual(await running, { sourcePrice: 10 })
      assert.deepEqual(order, [...(sourceType === '0' ? [] : ['sort']), ...keys, 'parse'])
      assert.equal(win.destroyed, true)
    } finally { source.destroy(); await running.catch(() => undefined) }
  }
})

test('missing required service controls fail and release the image-search window without parsing offers', async () => {
  let parsed = false
  const source = new WindowService({ '1688Parse': async () => { parsed = true } } as any,
    { resultTimeoutMs: 500, serviceTimeoutMs: 30, sortDelayMs: 0, pollMs: 1 })
  ;(source as any).startSearch = async () => {}
  const running = source.createWindow('0', 'cover', undefined, { sourceServices: ['freeReturn'] })
  const rejected = assert.rejects(running, /筛选.*超时/)
  await new Promise(setImmediate)
  const win = FakeWindow.instances.at(-1)!
  ;(win.contents as any).executeJavaScript = async (script: string) => script.includes('const labels')
    ? { controls: {}, ready: true, busy: false, empty: false } : true
  win.contents.emit('dom-ready')
  await rejected
  assert.equal(parsed, false)
  assert.equal(win.destroyed, true)
  const id = win.options.webPreferences.additionalArguments[0].slice('--winId='.length)
  assert.equal(ipc.listenerCount('result-page-' + id), 0)
  source.destroy()
})

test('numeric price preference still clicks price and waits instead of being interpreted as sales', async () => {
  let parsed = false
  const scripts: string[] = []
  const source = new WindowService({ '1688Parse': async () => { parsed = true; return { sourcePrice: 10 } } } as any,
    { resultTimeoutMs: 500, readTimeoutMs: 500, sortDelayMs: 0, pollMs: 1 })
  ;(source as any).startSearch = async () => {}
  const running = source.createWindow(1, 'cover')
  await new Promise(setImmediate)
  const win = FakeWindow.instances.at(-1)!
  ;(win.contents as any).executeJavaScript = async (script: string) => {
    if (script.includes('sortItem--')) { scripts.push(script); return true }
    if (script.includes('const layout')) return true
    return '<html>price-sorted</html>'
  }
  win.contents.emit('dom-ready')
  await running
  assert.equal(parsed, true)
  assert.equal(scripts.length, 1)
  assert.ok(scripts[0]!.includes('const label = "价格"'))
  assert.equal(win.destroyed, true)
  source.destroy()
})

test('missing sort controls fail without parsing unsorted offers', async () => {
  let parsed = false
  const source = new WindowService({ '1688Parse': async () => { parsed = true } } as any,
    { resultTimeoutMs: 500, readTimeoutMs: 35, sortDelayMs: 0, pollMs: 1 })
  ;(source as any).startSearch = async () => {}
  const running = source.createWindow('2', 'cover')
  const rejected = assert.rejects(running, /排序.*超时/)
  await new Promise(setImmediate)
  const win = FakeWindow.instances.at(-1)!
  ;(win.contents as any).executeJavaScript = async (script: string) => script.includes('const layout')
  win.contents.emit('dom-ready')
  await rejected
  assert.equal(parsed, false)
  assert.equal(win.destroyed, true)
  source.destroy()
})

test('entry, image and upload stage stalls release their windows without waiting for the whole item deadline', { timeout: 2000 }, async () => {
  for (const stage of ['entry', 'image', 'upload']) {
    const source = new WindowService({} as any, { entryTimeoutMs: 30, imageTimeoutMs: 30, uploadTimeoutMs: 30 })
    ;(source as any).startSearch = async (_win: unknown, _cover: string, _signal: AbortSignal, onUpload: () => void) => {
      if (stage === 'upload') onUpload()
      return new Promise(() => {})
    }
    const running = source.createWindow('0', 'cover')
    const rejected = assert.rejects(running, stage === 'entry' ? /加载入口页超时/ : stage === 'image' ? /下载源图超时/ : /上传图片并搜索超时/)
    await new Promise(setImmediate)
    const win = FakeWindow.instances.at(-1)!
    if (stage !== 'entry') win.contents.emit('dom-ready')
    await rejected
    assert.equal(win.destroyed, true)
    const id = win.options.webPreferences.additionalArguments[0].slice('--winId='.length)
    assert.equal(ipc.listenerCount('result-page-' + id), 0)
    source.destroy()
  }
})

test('one stalled 1688 task cannot block the other seven and can process another item after timeout', { timeout: 3000 }, async () => {
  const sources = Array.from({ length: 8 }, () => new WindowService({ '1688Parse': async () => ({ sourcePrice: 1 }) } as any,
    { entryTimeoutMs: 1000, resultTimeoutMs: 500, pollMs: 1 }))
  for (const source of sources) (source as any).startSearch = async () => {}
  const firstWindow = FakeWindow.instances.length
  const running = sources.map((source, index) => source.createWindow('0', 'cover', undefined, { taskId: `task-${index}` }))
  let stalledFinished = false
  const failed = assert.rejects(running[0]!, /等待结果商品超时/).finally(() => { stalledFinished = true })
  try {
    await new Promise(setImmediate)
    const windows = FakeWindow.instances.slice(firstWindow)
    assert.equal(windows.length, 8)
    windows.forEach((win, index) => {
      ;(win.contents as any).executeJavaScript = async (script: string) => script.includes('const layout') ? index > 0 : '<html>ready</html>'
      win.contents.emit('dom-ready')
    })
    assert.equal((await Promise.all(running.slice(1))).length, 7)
    assert.equal(stalledFinished, false)
    await failed
    assert.ok(windows.every(win => win.destroyed))
    const retry = sources[0]!.createWindow('0', 'next-cover')
    await new Promise(setImmediate)
    const next = FakeWindow.instances.at(-1)!
    ;(next.contents as any).executeJavaScript = async (script: string) => script.includes('const layout') ? true : '<html>ready</html>'
    next.contents.emit('dom-ready')
    assert.equal((await retry).sourcePrice, 1)
  } finally { sources.forEach(source => source.destroy()); await Promise.allSettled(running) }
})
