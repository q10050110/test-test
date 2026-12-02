import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { registerHooks } from 'node:module'
import { runInNewContext } from 'node:vm'
import type { PageResponse } from '../../electron/services/common/browser-window.services.js'

const entry = 'https://www.ozon.ru/category/test'
const api = 'https://www.ozon.ru/api/test'
const good = (): PageResponse => ({ success: true, status: 200, contentType: 'application/json', url: api, redirected: false, data: { widgetStates: {} } })
const forbidden = (redirected = false): PageResponse => ({ success: false, status: 403, contentType: 'text/html', url: redirected ? 'https://www.ozon.ru/verify' : api, redirected, data: '<html>verify</html>' })
let respond: (url: string, win: FakeWindow) => Promise<PageResponse> | PageResponse = () => good()
let onLoad: (win: FakeWindow) => boolean | void = () => {}
const requests: string[] = []
const defaultSession = {}

class FakeContents extends EventEmitter {
  get mainFrame() {
    return { executeJavaScript: (script: string) => script.includes('document.readyState') ? Promise.resolve(true) : this.executeJavaScript(script) }
  }
  constructor(private win: FakeWindow) { super() }
  get session() { return this.win.options.webPreferences.session ?? defaultSession }
  getURL() { return this.win.url }
  isDestroyed() { return this.win.destroyed }
  stop() {}
  async executeJavaScript(script: string): Promise<any> {
    if (script.includes('const response = await fetch(')) {
      const url = JSON.parse(script.match(/fetch\(("(?:[^"\\]|\\.)*")/)![1]!)
      requests.push(url)
      return respond(url, this.win)
    }
    if (script.includes('Boolean(document.querySelector')) return this.win.challenge
    return false
  }
}
class FakeWindow extends EventEmitter {
  static instances: FakeWindow[] = []
  url = entry
  urls: string[] = []
  challenge = false
  destroyed = false
  readonly contents = new FakeContents(this)
  constructor(readonly options: any) { super(); FakeWindow.instances.push(this) }
  get webContents() { if (this.destroyed) throw new Error('destroyed'); return this.contents }
  isDestroyed() { return this.destroyed }
  async loadURL(url: string) {
    this.url = url
    this.urls.push(url)
    if (onLoad(this) !== false) queueMicrotask(() => this.contents.emit('dom-ready'))
  }
  destroy() { if (!this.destroyed) { this.destroyed = true; this.emit('closed') } }
}
;(globalThis as any).__requestElectron = { BrowserWindow: FakeWindow, app: { isPackaged: false }, session: { defaultSession } }
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'electron') return { url: 'test:request-electron', shortCircuit: true }
    if ((specifier === '../../log/index.js' || specifier === '../../log/business.js')) return { url: 'test:request-log', shortCircuit: true }
    return next(specifier, context)
  },
  load(url, context, next) {
    if (url === 'test:request-electron') return { format: 'module', shortCircuit: true, source: 'export const { BrowserWindow, app, session } = globalThis.__requestElectron;' }
    if (url === 'test:request-log') return { format: 'module', shortCircuit: true, source: 'export default { info() {}, warn() {}, error() {} };' }
    return next(url, context)
  },
})
const { OzonRequestWindowService, OzonVerificationError } = await import('../../electron/services/ozon/request-window.services.js')
const { MainWindowService } = await import('../../electron/services/collection/main-window.services.js')
const { MainWindowService: InspectionWindowService } = await import('../../electron/services/inspection/main-window.services.js')
const { acquireOzonRequests } = await import('../../electron/services/ozon/shared-request.services.js')
const { BrowserWindowService } = await import('../../electron/services/common/browser-window.services.js')
const { ParseService } = await import('../../electron/services/collection/parse.services.js')
hooks.deregister()

function fixture(verify = async () => ({ success: true }), session: any = {}) {
  FakeWindow.instances = []
  requests.length = 0
  respond = () => good()
  onLoad = () => {}
  let attempts = 0
  const states: any[] = []
  const slider = { prepare: async () => {}, hasChallenge: async () => true, verify: async () => { attempts++; return verify() } }
  const worker = new OzonRequestWindowService(session, entry, state => states.push(state), { slider, settleMs: 0, requestTimeoutMs: 100, loadTimeoutMs: 1000 })
  return { worker, states, session, slider, attempts: () => attempts }
}

test('normal requests reuse one window and its original Session with renderer isolation', async () => {
  const f = fixture()
  try {
    await f.worker.request(api)
    await f.worker.request(api + '?second')
    assert.equal(FakeWindow.instances.length, 1)
    assert.equal(FakeWindow.instances[0]!.options.webPreferences.sandbox, true)
    assert.equal(FakeWindow.instances[0]!.options.webPreferences.nodeIntegration, false)
    assert.equal(FakeWindow.instances[0]!.contents.session, f.session)
    assert.equal(f.attempts(), 0)
  } finally { f.worker.destroy() }
  assert.equal(FakeWindow.instances[0]!.destroyed, true)
})

test('DOM-ready dispatches a request through the main frame while the full load is pending without a settle delay', { timeout: 2000 }, async () => {
  const f = fixture(), resources = Promise.withResolvers<void>()
  const worker = new OzonRequestWindowService({}, entry, undefined, { settleMs: 5000, loadTimeoutMs: 1000, requestTimeoutMs: 500 })
  const original = FakeWindow.prototype.loadURL
  let fullLoadFinished = false
  FakeWindow.prototype.loadURL = async function(url: string) {
    await original.call(this, url)
    await resources.promise
    fullLoadFinished = true
  }
  onLoad = win => {
    const dispatch = win.contents.executeJavaScript.bind(win.contents)
    Object.defineProperty(win.contents, 'mainFrame', { value: { executeJavaScript: dispatch } })
    win.contents.executeJavaScript = async () => { assert.fail('must bypass WebContents loading wait') }
  }
  try {
    assert.equal((await worker.request(api)).success, true)
    assert.equal(fullLoadFinished, false)
    assert.deepEqual(requests, [api])
  } finally { resources.resolve(); FakeWindow.prototype.loadURL = original; worker.destroy(); f.worker.destroy() }
})

test('cancelling a request executes the renderer abort through the main frame even while the page is loading', async () => {
  const f = fixture(), controller = new AbortController(), entered = Promise.withResolvers<AbortSignal>()
  const page: any = {}
  onLoad = win => {
    Object.defineProperty(win.contents, 'mainFrame', { value: {
      executeJavaScript: (script: string) => runInNewContext(script, {
        window: page, Map, AbortController,
        fetch: async (_url: string, options: any) => {
          entered.resolve(options.signal)
          return await new Promise((_resolve, reject) => options.signal.addEventListener('abort', () => reject(new Error('renderer fetch aborted')), { once: true }))
        },
      }),
    } })
    win.contents.executeJavaScript = async () => { assert.fail('abort must not wait for WebContents loading') }
  }
  const running = f.worker.request(api, controller.signal)
  const rejected = assert.rejects(running, /cancel direct request/)
  try {
    const rendererSignal = await entered.promise
    controller.abort(new Error('cancel direct request'))
    await rejected
    await new Promise(setImmediate)
    assert.equal(rendererSignal.aborted, true)
    assert.equal(page.__serviceRequests.size, 0)
  } finally { f.worker.destroy(); await running.catch(() => undefined) }
})

test('normal requests run concurrently in one window after shared initialization', async () => {
  const f = fixture(), entered = Promise.withResolvers<void>(), release = Promise.withResolvers<PageResponse>()
  onLoad = () => { entered.resolve(); return false }
  respond = () => release.promise
  const urls = [api, api + '?second', api + '?third']
  const pending = urls.map(url => f.worker.request(url))
  try {
    await entered.promise
    await new Promise(setImmediate)
    assert.equal(FakeWindow.instances.length, 1)
    assert.deepEqual(requests, [])
    const fetched = Promise.withResolvers<void>()
    respond = () => { if (requests.length === urls.length) fetched.resolve(); return release.promise }
    FakeWindow.instances[0]!.contents.emit('dom-ready')
    await fetched.promise
    assert.deepEqual(requests, urls)
    assert.deepEqual(f.states, [])
    release.resolve(good())
    await Promise.all(pending)
    assert.deepEqual(f.states, urls.map(() => ({ phase: 'ready' })))
  } finally { release.resolve(good()); f.worker.destroy(); await Promise.allSettled(pending) }
})

test('eight shared owners dispatch all requests directly without a global or per-owner queue', { timeout: 5000 }, async () => {
  const f = fixture(), entered = Promise.withResolvers<void>(), release = Promise.withResolvers<PageResponse>()
  const leases = Array.from({ length: 8 }, () => acquireOzonRequests(f.session, entry))
  respond = () => { if (requests.length === 48) entered.resolve(); return release.promise }
  const pending = leases.flatMap((lease, owner) => Array.from({ length: 6 }, (_, index) => lease.request(`${api}?owner=${owner}&item=${index}`)))
  try {
    await entered.promise
    await new Promise(setImmediate)
    assert.equal(requests.length, 48)
    assert.equal(FakeWindow.instances.length, 1)
    assert.equal(leases[0]!.getStats().active, 48)
    assert.ok(leases.every(lease => lease.getStats().ownerActive === 6))
    release.resolve(good())
    await Promise.all(pending)
    assert.equal(requests.length, 48)
    assert.equal(leases[0]!.getStats().active, 0)
  } finally { release.resolve(good()); leases.forEach(lease => lease.release()); f.worker.destroy(); await Promise.allSettled(pending) }
})

test('releasing a shared owner cancels all of its requests and preserves other owners in flight', { timeout: 5000 }, async () => {
  const f = fixture(), entered = Promise.withResolvers<void>(), release = Promise.withResolvers<PageResponse>()
  const a = acquireOzonRequests(f.session, entry), b = acquireOzonRequests(f.session, entry)
  respond = () => { if (requests.length === 12) entered.resolve(); return release.promise }
  const first = Array.from({ length: 8 }, (_, index) => a.request(`${api}?owner=a&item=${index}`))
  const settled = Promise.allSettled(first)
  const second = Array.from({ length: 4 }, (_, index) => b.request(`${api}?owner=b&item=${index}`))
  try {
    await entered.promise
    a.release()
    assert.ok((await settled).every(result => result.status === 'rejected'))
    assert.equal(FakeWindow.instances[0]!.destroyed, false)
    assert.equal(requests.filter(url => url.includes('owner=a')).length, 8)
    assert.equal(b.getStats().ownerActive, 4)
    release.resolve(good())
    assert.ok((await Promise.all(second)).every(result => result.success))
    assert.equal(requests.filter(url => url.includes('owner=b')).length, 4)
  } finally { release.resolve(good()); a.release(); b.release(); f.worker.destroy(); await Promise.allSettled([...first, ...second]) }
})

test('cancelling the first caller during initialization leaves the shared load available to peers', async () => {
  const f = fixture(), entered = Promise.withResolvers<void>(), controller = new AbortController()
  onLoad = () => { entered.resolve(); return false }
  const first = f.worker.request(api, controller.signal)
  const rejected = assert.rejects(first, /cancel/)
  await entered.promise
  const second = f.worker.request(api + '?second')
  try {
    controller.abort(new Error('cancel initialization caller'))
    await rejected
    assert.equal(FakeWindow.instances[0]!.destroyed, false)
    FakeWindow.instances[0]!.contents.emit('dom-ready')
    assert.equal((await second).success, true)
    assert.deepEqual(requests, [api + '?second'])
    assert.equal(FakeWindow.instances.length, 1)
  } finally { f.worker.destroy(); await Promise.allSettled([first, second]) }
})

test('403 without redirect rebuilds the request window, verifies, then replays the exact URL', async () => {
  let blocked = true
  const f = fixture(async () => { blocked = false; return { success: true } })
  respond = () => blocked ? forbidden() : good()
  try {
    assert.equal((await f.worker.request(api + '?id=1')).success, true)
    assert.equal(FakeWindow.instances.length, 2)
    assert.equal(FakeWindow.instances[0]!.destroyed, true)
    assert.equal(FakeWindow.instances[1]!.contents.session, f.session)
    assert.deepEqual(requests, [api + '?id=1', api + '?id=1'])
    assert.equal(f.attempts(), 1)
  } finally { f.worker.destroy() }
})

test('403 redirect navigates the existing request window to verification', async () => {
  let blocked = true
  const f = fixture(async () => { blocked = false; return { success: true } })
  respond = () => blocked ? forbidden(true) : good()
  try {
    await f.worker.request(api)
    assert.equal(FakeWindow.instances.length, 1)
    assert.deepEqual(FakeWindow.instances[0]!.urls, [entry, 'https://www.ozon.ru/verify'])
  } finally { f.worker.destroy() }
})

test('drag success does not bypass the response probe and recovery stops after exactly three attempts', async () => {
  const f = fixture()
  respond = () => forbidden()
  try {
    await assert.rejects(f.worker.request(api), OzonVerificationError)
    assert.equal(f.attempts(), 3)
    assert.equal(requests.length, 4)
    assert.equal(FakeWindow.instances.length, 4)
  } finally { f.worker.destroy() }
  assert.ok(FakeWindow.instances.every(win => win.destroyed))
})

test('a rebuilt window without a slider resumes only after a successful API probe', async () => {
  const f = fixture()
  f.slider.hasChallenge = async () => false
  respond = () => FakeWindow.instances.length === 1 ? forbidden() : good()
  try { await f.worker.request(api); assert.equal(f.attempts(), 0); assert.equal(requests.length, 2) }
  finally { f.worker.destroy() }
})

test('a delayed slider waits in the same window without consuming verification attempts', async () => {
  let blocked = true, visible = false
  const pending = Promise.withResolvers<void>()
  const f = fixture(async () => { blocked = false; return { success: true } })
  const worker = new OzonRequestWindowService({}, entry, state => f.states.push(state), {
    slider: f.slider, loadTimeoutMs: 3000, requestTimeoutMs: 100, settleMs: 0,
  })
  f.slider.hasChallenge = async () => { if (!visible) pending.resolve(); return visible }
  respond = () => blocked ? forbidden() : good()
  const running = worker.request(api)
  try {
    await pending.promise
    await new Promise(setImmediate)
    assert.equal(FakeWindow.instances.length, 2)
    assert.equal(f.attempts(), 0)
    assert.equal(f.states.some(state => state.phase === 'verifying'), false)
    visible = true
    assert.equal((await running).success, true)
    assert.equal(FakeWindow.instances.length, 2)
    assert.equal(f.attempts(), 1)
  } finally { worker.destroy(); f.worker.destroy(); await running.catch(() => undefined) }
})

test('verification readiness timeout keeps its reason and never burns three verification attempts', async () => {
  const f = fixture()
  const worker = new OzonRequestWindowService({}, entry, undefined, {
    slider: { ...f.slider, hasChallenge: async () => false },
    loadTimeoutMs: 50, requestTimeoutMs: 100, settleMs: 0,
  })
  respond = () => forbidden()
  try {
    await assert.rejects(worker.request(api), /等待验证页面就绪超时/)
    assert.equal(f.attempts(), 0)
    assert.equal(FakeWindow.instances.length, 2)
  } finally { worker.destroy(); f.worker.destroy() }
})

test('preparation errors keep their original reason instead of being reported as three failed drags', async () => {
  const f = fixture(), failure = new Error('准备验证页面超时')
  f.slider.prepare = async () => { throw failure }
  respond = () => forbidden()
  try {
    await assert.rejects(f.worker.request(api), error => error === failure)
    assert.equal(f.attempts(), 0)
    assert.equal(FakeWindow.instances.length, 2)
  } finally { f.worker.destroy() }
})

test('cancelling while the slider is absent interrupts waiting without reopening the window', async () => {
  const f = fixture(), pending = Promise.withResolvers<void>(), controller = new AbortController()
  f.slider.hasChallenge = async () => { pending.resolve(); return false }
  respond = () => forbidden()
  const running = f.worker.request(api, controller.signal)
  const rejected = assert.rejects(running, /cancel pending slider/)
  try {
    await pending.promise
    controller.abort(new Error('cancel pending slider'))
    await rejected
    assert.equal(f.attempts(), 0)
    assert.equal(FakeWindow.instances.length, 2)
  } finally { f.worker.destroy(); await running.catch(() => undefined) }
})

test('new requests remain paused while verification runs', async () => {
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>()
  let blocked = true
  const f = fixture(async () => { entered.resolve(); await release.promise; blocked = false; return { success: true } })
  respond = () => blocked ? forbidden() : good()
  const first = f.worker.request(api)
  await entered.promise
  const second = f.worker.request(api + '?next')
  await new Promise(setImmediate)
  assert.deepEqual(requests, [api])
  release.resolve()
  try { await Promise.all([first, second]); assert.equal(requests.at(-1), api + '?next') }
  finally { f.worker.destroy() }
})

test('cancelling one concurrent request preserves the window and other in-flight requests', async () => {
  const f = fixture(), entered = Promise.withResolvers<void>(), release = Promise.withResolvers<PageResponse>()
  const secondEntered = Promise.withResolvers<void>()
  respond = url => {
    if (url === api) { entered.resolve(); return release.promise }
    if (url.endsWith('?cancelled')) { secondEntered.resolve(); return new Promise(() => {}) }
    return good()
  }
  const first = f.worker.request(api)
  await entered.promise
  const controller = new AbortController()
  const second = f.worker.request(api + '?cancelled', controller.signal)
  const rejected = assert.rejects(second, /cancel/)
  await secondEntered.promise
  controller.abort(new Error('cancel'))
  await rejected
  const third = f.worker.request(api + '?third')
  try {
    assert.equal((await third).success, true)
    assert.equal(FakeWindow.instances[0]!.destroyed, false)
    assert.deepEqual(requests, [api, api + '?cancelled', api + '?third'])
    release.resolve(good())
    assert.equal((await first).success, true)
    assert.equal(FakeWindow.instances.length, 1)
  } finally { release.resolve(good()); f.worker.destroy() }
})

test('destroy during hung verification rejects callers and releases the shared session gate', async () => {
  const entered = Promise.withResolvers<void>()
  const f = fixture(async () => { entered.resolve(); return new Promise(() => {}) })
  respond = () => forbidden()
  const first = f.worker.request(api)
  const rejected = assert.rejects(first, /回收/)
  await entered.promise
  f.worker.destroy()
  await rejected
  await new Promise(setImmediate)
  respond = () => good()
  const next = new OzonRequestWindowService(f.session, entry, undefined, { slider: f.slider, settleMs: 0, requestTimeoutMs: 50 })
  try { assert.equal((await next.request(api)).success, true) }
  finally { next.destroy() }
  assert.ok(FakeWindow.instances.every(win => win.destroyed))
})

test('normal fetch timeout rejects without preventing later requests', async () => {
  const f = fixture()
  respond = () => new Promise(() => {})
  try {
    await assert.rejects(f.worker.request(api), /超时/)
    respond = () => good()
    assert.equal((await f.worker.request(api)).success, true)
  } finally { f.worker.destroy() }
})

test('another task sharing the Session pauses its requests until verification finishes', async () => {
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>()
  let blocked = true
  const f = fixture(async () => { entered.resolve(); await release.promise; blocked = false; return { success: true } })
  respond = () => blocked ? forbidden() : good()
  const states: any[] = []
  const other = new OzonRequestWindowService(f.session, entry, state => states.push(state), { slider: f.slider, settleMs: 0 })
  const first = f.worker.request(api)
  await entered.promise
  const second = other.request(api + '?other')
  await new Promise(setImmediate)
  assert.deepEqual(requests, [api])
  assert.ok(states.some(state => state.phase === 'waiting'))
  release.resolve()
  try {
    await Promise.all([first, second])
    assert.equal(f.attempts(), 1)
    assert.equal(states.at(-1).phase, 'ready')
  } finally { f.worker.destroy(); other.destroy() }
})

test('cancelling a waiting task does not cancel the Session verification owner', async () => {
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>()
  let blocked = true
  const f = fixture(async () => { entered.resolve(); await release.promise; blocked = false; return { success: true } })
  respond = () => blocked ? forbidden() : good()
  const other = new OzonRequestWindowService(f.session, entry, undefined, { slider: f.slider, settleMs: 0 })
  const first = f.worker.request(api)
  await entered.promise
  const controller = new AbortController()
  const waiting = other.request(api + '?other', controller.signal)
  const rejected = assert.rejects(waiting, /cancel/)
  controller.abort(new Error('cancel waiting task'))
  await rejected
  release.resolve()
  try { assert.equal((await first).success, true); assert.equal(f.attempts(), 1) }
  finally { f.worker.destroy(); other.destroy() }
})

test('simultaneous 403 responses share one verification and each replay their own request', async () => {
  let blocked = true
  const f = fixture(async () => { blocked = false; return { success: true } })
  respond = () => blocked ? forbidden() : good()
  const other = new OzonRequestWindowService(f.session, entry, undefined, { slider: f.slider, settleMs: 0 })
  try {
    await Promise.all([f.worker.request(api), other.request(api + '?other')])
    assert.equal(f.attempts(), 1)
    assert.equal(requests.filter(url => url === api).length, 2)
    assert.equal(requests.filter(url => url.endsWith('?other')).length, 2)
  } finally { f.worker.destroy(); other.destroy() }
})

test('simultaneous 403 responses in one shared window verify once and replay each URL', async () => {
  let blocked = true
  const f = fixture(async () => { blocked = false; return { success: true } })
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>()
  respond = async () => {
    if (!blocked) return good()
    if (requests.length === 3) entered.resolve()
    await release.promise
    return forbidden()
  }
  const urls = [api, api + '?second', api + '?third']
  const pending = urls.map(url => f.worker.request(url))
  try {
    await entered.promise
    release.resolve()
    await Promise.all(pending)
    assert.equal(f.attempts(), 1)
    assert.equal(FakeWindow.instances.length, 2)
    for (const url of urls) assert.equal(requests.filter(request => request === url).length, 2)
  } finally { release.resolve(); f.worker.destroy(); await Promise.allSettled(pending) }
})

test('recovery drains in-flight requests before rebuilding the shared window and pauses new requests', async () => {
  const f = fixture(), entered = Promise.withResolvers<void>(), release = Promise.withResolvers<PageResponse>()
  let blocked = true
  f.slider.verify = async () => { blocked = false; return { success: true } }
  respond = url => {
    if (url === api) { entered.resolve(); return release.promise }
    return blocked ? forbidden() : good()
  }
  const active = f.worker.request(api)
  await entered.promise
  const waiting = Promise.withResolvers<void>()
  const recovering = f.worker.request(api + '?blocked', undefined, state => {
    if (state.phase === 'waiting') waiting.resolve()
  })
  await waiting.promise
  const next = f.worker.request(api + '?next')
  try {
    await new Promise(setImmediate)
    assert.deepEqual(requests, [api, api + '?blocked'])
    assert.equal(FakeWindow.instances.length, 1)
    assert.equal(FakeWindow.instances[0]!.destroyed, false)
    release.resolve(good())
    await Promise.all([active, recovering, next])
    assert.equal(FakeWindow.instances.length, 2)
    assert.deepEqual(requests, [api, api + '?blocked', api + '?blocked', api + '?next'])
  } finally { release.resolve(good()); f.worker.destroy(); await Promise.allSettled([active, recovering, next]) }
})

test('a waiting task can take over verification when the original owner is cancelled', async () => {
  const entered = Promise.withResolvers<void>()
  const f = fixture(async () => { entered.resolve(); return new Promise(() => {}) })
  let blocked = true, otherAttempts = 0
  respond = () => blocked ? forbidden() : good()
  const other = new OzonRequestWindowService(f.session, entry, undefined, {
    slider: { ...f.slider, verify: async () => { otherAttempts++; blocked = false; return { success: true } } }, settleMs: 0,
  })
  const first = f.worker.request(api)
  const rejected = assert.rejects(first, /回收/)
  await entered.promise
  const waiting = other.request(api + '?other')
  await new Promise(setImmediate)
  f.worker.destroy()
  try {
    await rejected
    assert.equal((await waiting).success, true)
    assert.equal(otherAttempts, 1)
  } finally { other.destroy() }
})

test('detail parser cannot swallow exhausted verification as an empty product', async () => {
  const error = new OzonVerificationError()
  const parse = new ParseService({ getSellingData: async () => { throw error } } as any)
  await assert.rejects(parse.ozonDetailParse({ success: true, data: { widgetStates: {} } }, 'https://www.ozon.ru', { _id: '123' }), value => value === error)
  parse.destroy()
})

test('business window delegates both API methods and stays on its original page', async () => {
  fixture()
  class Main extends MainWindowService { open() { return this.createBrowserWindow() } }
  const main = new Main(() => {})
  const business = main.open()
  try {
    await main.getSellingData(api)
    await main.getDataByApi('123')
    assert.equal(FakeWindow.instances.length, 2)
    assert.equal(business.urls.length, 0)
    assert.ok(requests[1]!.includes('123'))
  } finally { main.destroy() }
  assert.ok(FakeWindow.instances.every(win => win.destroyed))
})

test('category tasks without business windows share the default Session request window with inspection', async () => {
  const f = fixture()
  class Category extends MainWindowService {
    protected override createBrowserWindow(): never { assert.fail('category business window must not be created') }
  }
  class Inspection extends InspectionWindowService { open() { return this.createBrowserWindow() } }
  const states: any[] = []
  const first = new Category(() => {}, state => states.push(state)), second = new Category(() => {})
  const inspection = new Inspection(() => {})
  const business = inspection.open()
  try {
    await Promise.all([first.getDataByApi('123'), second.getSellingData(api), inspection.getSellingData(api + '?inspection')])
    assert.equal(FakeWindow.instances.length, 2)
    const shared = FakeWindow.instances.find(win => win !== business)!
    assert.equal(shared.contents.session, defaultSession)
    assert.deepEqual(shared.urls, ['https://www.ozon.ru/'])
    assert.equal(requests.length, 3)
    assert.ok(requests.some(url => url.includes('123')))
    assert.deepEqual(states, [{ phase: 'ready' }])
    first.destroy()
    second.destroy()
    assert.equal(shared.destroyed, false)
    await assert.rejects(first.getDataByApi('456'), /任务请求已释放/)
    assert.equal(requests.length, 3)
    inspection.destroy()
    assert.equal(shared.destroyed, true)
  } finally { first.destroy(); second.destroy(); inspection.destroy(); f.worker.destroy() }
})

test('cancelling a category request during shared initialization preserves the other category task', async () => {
  const f = fixture(), entered = Promise.withResolvers<void>()
  const first = new MainWindowService(() => {}), second = new MainWindowService(() => {})
  const controller = new AbortController()
  onLoad = () => { entered.resolve(); return false }
  const cancelled = first.getDataByApi('123', controller.signal)
  const rejected = assert.rejects(cancelled, /cancel category/)
  const pending = second.getDataByApi('456')
  try {
    await entered.promise
    assert.equal(FakeWindow.instances.length, 1)
    const shared = FakeWindow.instances[0]!
    controller.abort(new Error('cancel category'))
    await rejected
    first.destroy()
    assert.equal(shared.destroyed, false)
    shared.contents.emit('dom-ready')
    await pending
    assert.equal(requests.length, 1)
    assert.ok(requests[0]!.includes('456'))
    second.destroy()
    assert.equal(shared.destroyed, true)
  } finally {
    first.destroy(); second.destroy(); f.worker.destroy()
    await Promise.allSettled([cancelled, pending])
  }
})

test('category API-only requests recover from 403 inside the shared window', async () => {
  const f = fixture()
  const states: any[] = []
  const category = new MainWindowService(() => {}, state => states.push(state))
  let probes = 0
  respond = () => ++probes === 1 ? forbidden() : good()
  try {
    assert.equal((await category.getDataByApi('123')).success, true)
    assert.equal(FakeWindow.instances.length, 2)
    assert.ok(FakeWindow.instances.every(win => win.options.webPreferences.session === defaultSession))
    assert.ok(FakeWindow.instances[0]!.destroyed)
    assert.ok(states.some(state => state.phase === 'waiting'))
    assert.equal(states.some(state => state.phase === 'verifying'), false)
    assert.equal(states.at(-1).phase, 'ready')
    assert.equal(requests.length, 2)
    assert.equal(requests[0], requests[1])
  } finally { category.destroy(); f.worker.destroy() }
  assert.ok(FakeWindow.instances.every(win => win.destroyed))
})

test('collection and inspection tasks share one request window until the last task ends', async () => {
  fixture()
  class Collection extends MainWindowService { open() { return this.createBrowserWindow() } }
  class Inspection extends InspectionWindowService { open() { return this.createBrowserWindow() } }
  const first = new Collection(() => {}), second = new Collection(() => {}), inspection = new Inspection(() => {})
  const business = [first.open(), second.open(), inspection.open()]
  try {
    await Promise.all([first.getSellingData(api), second.getDataByApi('123'), inspection.getSellingData(api + '?inspection')])
    assert.equal(FakeWindow.instances.length, 4)
    assert.equal(FakeWindow.instances.filter(win => win.options.webPreferences.session === defaultSession).length, 1)
    const shared = FakeWindow.instances[3]!
    first.destroy()
    second.destroy()
    assert.equal(shared.destroyed, false)
    await inspection.getDataByApi('456')
    assert.equal(FakeWindow.instances.length, 4)
    assert.ok(business.every(win => (win as any as FakeWindow).urls.length === 0))
    inspection.destroy()
    assert.equal(shared.destroyed, true)
  } finally { first.destroy(); second.destroy(); inspection.destroy() }
})

test('destroying a task before its request starts leaves active shared work intact', async () => {
  fixture()
  class Main extends MainWindowService { open() { return this.createBrowserWindow() } }
  const first = new Main(() => {}), second = new Main(() => {})
  first.open(); second.open()
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<PageResponse>()
  respond = url => { if (url === api) { entered.resolve(); return release.promise } return good() }
  try {
    const active = first.getSellingData(api)
    await entered.promise
    const waiting = second.getSellingData(api + '?cancelled')
    const rejected = assert.rejects(waiting, /取消/)
    second.destroy()
    await rejected
    assert.equal(FakeWindow.instances[2]!.destroyed, false)
    release.resolve(good())
    await active
    await first.getSellingData(api + '?next')
    assert.deepEqual(requests, [api, api + '?next'])
    assert.equal(FakeWindow.instances.length, 3)
  } finally { release.resolve(good()); first.destroy(); second.destroy() }
})

test('destroying an active task preserves another task and the shared window', async () => {
  fixture()
  class Main extends MainWindowService { open() { return this.createBrowserWindow() } }
  const first = new Main(() => {}), second = new Main(() => {})
  first.open(); second.open()
  const entered = Promise.withResolvers<void>(), secondEntered = Promise.withResolvers<void>(), release = Promise.withResolvers<PageResponse>()
  respond = url => {
    if (url === api) { entered.resolve(); return new Promise(() => {}) }
    secondEntered.resolve()
    return release.promise
  }
  try {
    const active = first.getSellingData(api)
    const rejected = assert.rejects(active, /取消/)
    await entered.promise
    const waiting = second.getSellingData(api + '?next')
    await secondEntered.promise
    first.destroy()
    await rejected
    assert.equal(FakeWindow.instances[2]!.destroyed, false)
    release.resolve(good())
    assert.equal((await waiting).success, true)
    assert.deepEqual(requests, [api, api + '?next'])
    assert.equal(FakeWindow.instances.length, 3)
    assert.equal(FakeWindow.instances.filter(win => win.options.webPreferences.session === defaultSession && !win.destroyed).length, 1)
  } finally { release.resolve(good()); first.destroy(); second.destroy() }
})

test('shared request state callbacks belong to the requesting task', async () => {
  fixture()
  const session: any = {}, firstStates: any[] = [], secondStates: any[] = []
  const first = acquireOzonRequests(session, entry, state => firstStates.push(state))
  const second = acquireOzonRequests(session, entry, state => secondStates.push(state))
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<PageResponse>()
  respond = url => { if (url === api) { entered.resolve(); return release.promise } return good() }
  try {
    const active = first.request(api)
    await entered.promise
    const waiting = second.request(api + '?next')
    assert.deepEqual(secondStates, [])
    assert.deepEqual(firstStates, [])
    release.resolve(good())
    await Promise.all([active, waiting])
    assert.deepEqual(firstStates, [{ phase: 'ready' }])
    assert.deepEqual(secondStates, [{ phase: 'ready' }])
    assert.equal(FakeWindow.instances.length, 1)
  } finally { release.resolve(good()); first.release(); second.release() }
})

test('different sessions stay isolated and a crashed shared window can be recreated', async () => {
  fixture()
  const first = acquireOzonRequests({} as any, entry), second = acquireOzonRequests({} as any, entry)
  try {
    await first.request(api)
    await second.request(api)
    assert.equal(FakeWindow.instances.length, 2)
    FakeWindow.instances[0]!.contents.emit('render-process-gone')
    await first.request(api)
    assert.equal(FakeWindow.instances.length, 3)
    assert.equal(FakeWindow.instances[0]!.destroyed, true)
    assert.equal(FakeWindow.instances[1]!.destroyed, false)
  } finally { first.release(); second.release() }
  assert.ok(FakeWindow.instances.every(win => win.destroyed))
})

test('fetch adapter preserves HTML 403 metadata instead of parsing it as JSON', async () => {
  class Adapter extends BrowserWindowService {
    open() { return this.createBrowserWindow() }
    read() { return this.fetchPage(api) }
  }
  const adapter = new Adapter()
  const win = adapter.open() as any as FakeWindow
  win.contents.executeJavaScript = script => runInNewContext(script, {
    window: {}, Map, AbortController,
    fetch: async () => ({ ok: false, status: 403, url: api, redirected: false, headers: { get: () => 'text/html' }, text: async () => '<html>slider</html>' }),
  })
  try {
    const response = await adapter.read()
    assert.equal(response.status, 403)
    assert.equal(response.data, '<html>slider</html>')
    assert.equal(response.contentType, 'text/html')
  } finally { adapter.destroy() }
})
