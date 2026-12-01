import { test } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { BaseDataRequestError } from '../../electron/services/collection/collection-errors.services.js'

let request: (config: any) => Promise<any> = async () => ({ data: [] })
;(globalThis as any).__baseDataRequest = (config: any) => request(config)
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === '../../utils/request.js') return { url: 'test:base-data-request', shortCircuit: true }
    if (specifier === '../../utils/system.js') return { url: 'test:base-data-system', shortCircuit: true }
    return next(specifier, context)
  },
  load(url, context, next) {
    if (url === 'test:base-data-request') return { format: 'module', shortCircuit: true,
      source: 'export default globalThis.__baseDataRequest;' }
    if (url === 'test:base-data-system') return { format: 'module', shortCircuit: true,
      source: 'export const SysTemUtils = {};' }
    return next(url, context)
  },
})
const { DataProcessService } = await import('../../electron/services/collection/data-filter.services.js')
hooks.deregister()

test('base-data request errors preserve the original network or API reason', async () => {
  for (const cause of [Object.assign(new Error('timeout of 10000ms exceeded'), { code: 'ECONNABORTED' }), '当前网络不可用']) {
    request = async () => { throw cause }
    await assert.rejects(new DataProcessService().getBaseData([{ id: '1' }]), error => {
      assert.ok(error instanceof BaseDataRequestError)
      assert.equal(error.cause, cause)
      assert.match(error.message, /获取基础数据失败/)
      assert.ok(error.message.includes(cause instanceof Error ? cause.message : cause))
      return true
    })
  }
})

test('malformed successful base-data responses remain processing errors', async () => {
  request = async () => ({ data: { unexpected: 'object instead of array' } })
  await assert.rejects(new DataProcessService().getBaseData([{ id: '1' }]), error => {
    assert.ok(error instanceof TypeError)
    assert.equal(error instanceof BaseDataRequestError, false)
    return true
  })
})

test('cancelling a base-data request preserves cancellation instead of reporting a recoverable product error', async () => {
  const controller = new AbortController(), reason = new Error('task cancelled')
  request = async () => { controller.abort(reason); throw new Error('request aborted') }
  await assert.rejects(new DataProcessService().getBaseData([{ id: '1' }], controller.signal), error => error === reason)
})

test('a late successful base-data response after cancellation cannot update the product cache', async () => {
  const controller = new AbortController(), entered = Promise.withResolvers<void>(), response = Promise.withResolvers<any>()
  const service = new DataProcessService()
  request = async () => { entered.resolve(); return response.promise }
  const running = service.getBaseData([{ id: '1' }], controller.signal)
  const rejected = assert.rejects(running, /cancel late data/)
  await entered.promise
  controller.abort(new Error('cancel late data'))
  response.resolve({ data: [{ goods_id: '1', soldCount: 100 }] })
  await rejected
  request = async () => ({ data: [] })
  const result = await service.getBaseData([{ id: '1' }])
  assert.equal(result[0].soldCount, undefined)
})
