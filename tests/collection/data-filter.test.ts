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

test('WB base data and filters never call OZON data services', async () => {
  const service = new DataProcessService('WB')
  request = async () => { throw new Error('unexpected network call') }
  const base = await service.getBaseData([{ id: '123', price: 20, rating: 4.5 }])
  assert.equal(base[0].id, '123')
  const filtered = await service.filterData(base, { salePriceMin: 10, ratingMin: 4 } as any)
  assert.equal(filtered.length, 1)
})

test('WB detail uses goodsFilter2 and retains card data after backend enrichment', async () => {
  const requests: any[] = []
  request = async config => {
    requests.push(config)
    return config.url.includes('translateText') ? { data: '收纳盒' } : { data: [{ id: '123', weight: 0.5, resMoney: 100 }] }
  }
  const result = await new DataProcessService('WB').getDetailData({ taskId: 'wb-task',
    reqDatas: [{ id: '123', spuId: '900', price: 1299, name: 'Органайзер', platform: 'WB', formData: 'export-data' }] })
  assert.equal(requests[0].url, '/api/auto/filterGoods/goodsFilter2')
  assert.deepEqual(Object.keys(requests[0].data).sort(), ['reqDatas', 'taskId'])
  assert.equal(result[0].price, 1299)
  assert.equal(result[0].weight, 0.5)
  assert.equal(result[0].nameZh, '收纳盒')
  assert.equal(result[0].spuId, '900')
  assert.equal(result[0].formData, 'export-data')
})

test('all detail requests use goodsFilter2 regardless of platform or legacy upMode', async () => {
  const calls: any[] = []
  request = async config => { calls.push(config); return { data: [] } }
  for (const platform of ['OZON', 'WB'] as const) {
    for (const upMode of [undefined, 1, 2]) {
      await new DataProcessService(platform).getDetailData({ taskId: 'task', reqDatas: [{ id: '1' }], upMode } as any)
      assert.equal(calls.at(-1).url, '/api/auto/filterGoods/goodsFilter2')
      assert.deepEqual(calls.at(-1).data, { taskId: 'task', reqDatas: [{ id: '1' }] })
    }
  }
  assert.equal(calls.length, 6)
})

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

test('WB filtering retains collected identities, native packaging units and metadata when generic fields are empty', async () => {
  request = async config => config.url.includes('translateText') ? { data: '中文名' } : { data: [{
    id: '123', spuId: null, formData: '', name: '', image: null, category: '', ratingCount: null,
    weight: 1200, length: 300, myProfit: 0, myActualProfitPercent: 0, fbsPrice: 0, resMoney: 100,
  }] }
  const result = await new DataProcessService('WB').getDetailData({ taskId: 'wb', reqDatas: [{
    id: '123', spuId: '900', formData: 'compressed-spu', name: 'Название', image: 'main.webp',
    category: 'Категория', ratingCount: 0, weight: 1.2, length: 30, skuCount: 2,
  }] })
  assert.equal(result[0].spuId, '900')
  assert.equal(result[0].formData, 'compressed-spu')
  assert.equal(result[0].weight, 1.2)
  assert.equal(result[0].length, 30)
  assert.equal(result[0].name, 'Название')
  assert.equal(result[0].image, 'main.webp')
  assert.equal(result[0].category, 'Категория')
  assert.equal(result[0].ratingCount, 0)
  assert.equal(result[0].nameZh, '中文名')
  assert.equal(result[0].myProfit, 0)
  assert.equal(result[0].myActualProfitPercent, 0)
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
