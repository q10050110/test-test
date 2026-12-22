import { test } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { wbPricingForForm, wbPricingForDialog, wbPricingPayload } from '../../electron/services/wb/task-settings.js'
import { filterWbGoods } from '../../electron/services/wb/filter.services.js'
import { toWbPickRecord } from '../../electron/services/wb/record.services.js'
import { encodeWbFormData, decodeWbFormData } from '../../electron/services/wb/data.services.js'
import type { Task } from '../../electron/services/collection/type.js'

test('WB sale pricing always uses the original price, including stale OZON followMin settings', () => {
  const task = { pricingMode: 'price' as const, basePriceType: 'followMin' as const, rejustType: 'precent' as const, rejustValue: -5 }
  assert.equal(wbPricingForForm(task).basePriceType, 'originSale')
  assert.equal(wbPricingForDialog(task).basePriceType, 'originSale')
  assert.deepEqual(wbPricingPayload(task), {
    basePriceType: 'originSale', rejustType: 'precent', rejustValue: -5,
    profitMin: null, profitMax: null, myProfitPercent: null,
  })
})

test('WB server profit fields round-trip through editing, preserving zero and one-sided ranges', () => {
  for (const range of [{ profitMin: 0, profitMax: 30 }, { profitMin: 10 }, { profitMax: 20 }, {}]) {
    const form = wbPricingForForm({ basePriceType: 'profitRange', ...range })
    assert.equal(form.pricingMode, 'filter')
    const payload = wbPricingPayload(form)
    assert.equal(payload.basePriceType, 'profitRange')
    assert.equal(payload.profitMin, range.profitMin ?? null)
    assert.equal(payload.profitMax, range.profitMax ?? null)
    assert.equal(payload.myProfitPercent, null)
  }
  assert.deepEqual(
    wbPricingForForm({ basePriceType: 'profitRange', profitMin: 0, targetProfitPercent: 50 }),
    {
      pricingMode: 'filter',
      profitMin: 0,
      profitMax: undefined,
    },
  )
})

test('WB preset round-trip and mode changes clear previously active pricing fields', () => {
  assert.deepEqual(
    wbPricingForForm({
      basePriceType: 'profitRange',
      profitMin: null,
      profitMax: null,
      targetProfitPercent: 5,
      targetProfitPercentMax: 30,
    }),
    { pricingMode: 'filter', profitMin: undefined, profitMax: undefined },
  )
  assert.equal(wbPricingForForm({ myProfitPercent: 0 }).pricingMode, 'preset')
  assert.deepEqual(
    wbPricingPayload({
      basePriceType: 'profitRange',
      pricingMode: 'preset',
      profitMin: 5,
      profitMax: 40,
      myProfitPercent: 20,
    }),
    {
      basePriceType: null,
      profitMin: null,
      profitMax: null,
      myProfitPercent: 20,
    },
  )
  assert.deepEqual(wbPricingPayload({ pricingMode: 'filter', myProfitPercent: 20 }), {
    basePriceType: 'profitRange',
    profitMin: null,
    profitMax: null,
    myProfitPercent: null,
  })
})

test('WB collection applies server profitMin and profitMax even without the client pricingMode field', () => {
  const task = { basePriceType: 'profitRange', profitMin: 0, profitMax: 20 } as Task
  const goods = [0, 10, 20, 21, -1, undefined].map((myActualProfitPercent) => ({
    myActualProfitPercent,
  }))
  assert.equal(filterWbGoods(goods, task, false).length, 6)
  assert.deepEqual(
    filterWbGoods(goods, task, true).map((item) => item.myActualProfitPercent),
    [0, 10, 20],
  )
})

let request = async (_config: any): Promise<any> => ({ data: [] })
let account: { _id: string } | undefined = { _id: 'current-account' }
;(globalThis as any).__wbLogisticsRequest = (config: any) => request(config)
;(globalThis as any).__wbContractCompress = () => { throw Error('WB must not compress') }
;(globalThis as any).__wbContractStore = {
  get: (key: string) => (key === 'user' ? account : undefined),
}
const hook = registerHooks({
  resolve(specifier, context, next) {
    const names: Record<string, string> = {
      '../../utils/request.js': 'request',
      '../../utils/index.js': 'utils',
      '../../store/index.js': 'store',
      '../../log/business.js': 'log',
      '../../utils/system.js': 'system',
    }
    return names[specifier]
      ? { url: `wb-logistics:${names[specifier]}`, shortCircuit: true }
      : next(specifier, context)
  },
  load(url, context, next) {
    const sources: Record<string, string> = {
      request:
        'export default globalThis.__wbLogisticsRequest; export const downloadFile = () => {};',
      utils:
        'export const compressData = data => globalThis.__wbContractCompress(data); export const getRate = async () => ({}); export const currencyConversion = value => value; export const getShopCurCode = () => "₽";',
      store: 'export const operationStore = globalThis.__wbContractStore;',
      log: 'export default { info() {}, error() {} };',
      system: 'export const SysTemUtils = {};',
    }
    const source = sources[url.replace('wb-logistics:', '')]
    return source ? { format: 'module', shortCircuit: true, source } : next(url, context)
  },
})
const { getLogisticsList, getShopList, getConfigList, autoSaveData, autoUpGoods } =
  await import('../../electron/services/collection/interface.services.js')
const { DataProcessService } = await import('../../electron/services/collection/data-filter.services.js')
hook.deregister()

test('filter2 response flows through detail enrichment and save with SPU and per-SKU pricing preserved', async () => {
  const raw = (id: string) => ({ goods_id: id, nm_id: Number(id), imt_id: 900, subject_id: 10, subject_root_id: 1,
    name: 'title', options: [{ name: 'weight', value: 0.75, charc_type: 4 }], weight: 0.75,
    dimensions: { length: 42, width: 32, height: 3 }, images: ['main.webp'],
    sizes_table: [{ wbSize: '', techSize: '0', price: '618 ₽' }] })
  const native = { id: '123', spuId: '900', platform: 'WB', name: 'title', image: 'main.webp',
    formData: { collect_type: 'WB', imt_id: '900', goods_arr: [raw('123'), raw('456')] } }
  const original = structuredClone(native)
  let submitted: any
  request = async config => {
    if (config.url.endsWith('goodsFilter2')) return { data: [{ ...config.data.reqDatas[0], resMoney: 50.12, myProfit: 16.52, commissionMatched: false,
      skus: [{ ...raw('456'), resMoney: 60.25, myProfit: 25, myActualProfitPercent: 41.49, fbsPrice: 0 },
        { ...raw('123'), resMoney: 50.12, myProfit: 16.52, myActualProfitPercent: 32.96, fbsPrice: 0, calcError: null, isBad: true }],
    }] }
    if (config.url.endsWith('translateText')) return { data: '中文名' }
    if (config.url.endsWith('getAttrBySubjectID')) return { code: 0, data: [] }
    submitted = JSON.parse(JSON.stringify(config.data))
    return { code: 0, data: { newCount: 1 } }
  }
  const enriched = await new DataProcessService('WB').getDetailData({ taskId: 'wb', reqDatas: [native] })
  await autoSaveData({ taskId: 'wb', datas: enriched })
  const saved = submitted.datas[0]
  assert.equal(saved.resMoney, 50.12)
  assert.equal(saved.myProfit, 16.52)
  assert.equal(saved.commissionMatched, false)
  assert.equal(saved.chineseName, '中文名')
  assert.deepEqual(saved.skus.map((sku: any) => [sku.goods_id, sku.resMoney, sku.myProfit]), [['123', 50.12, 16.52], ['456', 60.25, 25]])
  assert.equal(saved.skus[0].calcError, null)
  assert.equal(saved.skus[0].isBad, true)
  assert.equal(saved.skus[0].fbsPrice, 0)
  assert.deepEqual(saved.skus[0].options, original.formData.goods_arr[0]!.options)
  assert.deepEqual(saved.origin_data.skus.map((sku: any) => sku.resMoney), [50.12, 60.25])
  assert.deepEqual(native, original)
})

test('WB saved records map ERP display fields and packaging units without changing native SPU data', () => {
  const formData = encodeWbFormData({
    collect_type: 'WB',
    collect_url: 'https://www.wildberries.ru/catalog/123/detail.aspx',
    currency_code: 'RUB',
    imt_id: '900',
    goods_arr: [
      { goods_id: '123', weight: 1.2, dimensions: { length: 30, width: 20, height: 27 } },
    ],
  })
  const goods = Object.freeze({
    id: '123',
    spuId: '900',
    platform: 'WB',
    url: 'https://www.wildberries.ru/catalog/123/detail.aspx',
    image: 'https://basket-01.wbcontent.net/main.webp',
    name: 'Органайзер',
    nameZh: '收纳盒',
    category: 'Органайзеры',
    ratingCount: 0,
    length: 30,
    width: 20,
    height: 27,
    weight: 1.2,
    formData,
    skuCount: 1,
    missingSkuCount: 0,
    sourcePrice: 16,
    '1688link': 'https://detail.1688.com/offer/123.html',
    cover2: 'source.webp',
    resMoney: 100,
    myProfit: 20,
    myActualProfitPercent: 20,
    fbsPrice: 5,
    fbsPercent: 5,
    logisticsMoney: 15,
    rubExpressPrice: 2,
    elsePrice: 3,
  })
  const record = toWbPickRecord(goods)
  assert.equal(record.cover, goods.image)
  assert.equal(record.cover3, goods.image)
  assert.equal(record.link, goods.url)
  assert.equal(record.nameLabel, goods.name)
  assert.equal(record.chineseName, goods.nameZh)
  assert.equal(record.category3, goods.category)
  assert.equal(record.reviewCountLabel, 0)
  assert.equal(record.sku, '123')
  assert.deepEqual(
    [record.length, record.width, record.height, record.weight],
    [300, 200, 270, 1200],
  )
  // 对应 ERP 页面的 /10 和 /1000 显示逻辑。
  assert.deepEqual(
    [record.length! / 10, record.width! / 10, record.height! / 10, record.weight! / 1000],
    [30, 20, 27, 1.2],
  )
  assert.equal(goods.weight, 1.2)
  assert.equal(goods.length, 30)
  assert.equal(record.formData, formData)
  assert.equal(decodeWbFormData(record.formData).goods_arr[0].weight, 1.2)
  for (const key of [
    'spuId',
    'skuCount',
    'missingSkuCount',
    'sourcePrice',
    '1688link',
    'cover2',
    'resMoney',
    'myProfit',
    'myActualProfitPercent',
    'fbsPrice',
    'fbsPercent',
    'logisticsMoney',
    'rubExpressPrice',
    'elsePrice',
  ] as const)
    assert.equal(record[key], goods[key])
})

test('WB record mapping preserves calculated zeroes and leaves missing fields unknown', () => {
  const row = toWbPickRecord({
    id: '1',
    image: 'main.webp',
    cover: [],
    nameLabel: '',
    name: 'name',
    category3: null,
    category: 'category',
    ratingCount: 10,
    reviewCountLabel: 0,
    weight: 0,
    length: '',
    width: null,
    height: undefined,
    myProfit: 0,
    myActualProfitPercent: 0,
    fbsPrice: 0,
    fbsPercent: 0,
  })
  assert.equal(row.cover, 'main.webp')
  assert.equal(row.nameLabel, 'name')
  assert.equal(row.category3, 'category')
  assert.equal(row.reviewCountLabel, 0)
  assert.equal(row.weight, 0)
  assert.equal(row.length, undefined)
  assert.equal(row.width, undefined)
  assert.equal(row.height, undefined)
  assert.equal(row.myProfit, 0)
  assert.equal(row.myActualProfitPercent, 0)
  assert.equal(row.fbsPrice, 0)
  const missing = toWbPickRecord({ id: '2' })
  assert.equal(missing.myProfit, undefined)
  assert.equal(missing.fbsPrice, undefined)
})

test('WB save request uses ERP aliases once per native record and OZON payloads remain unchanged', async () => {
  const requests: any[] = []
  request = async (config) => {
    requests.push(config)
    return config.url.endsWith('getAttrBySubjectID')
      ? { code: 0, data: [] }
      : { code: 0, data: { newCount: 1 } }
  }
  const native = {
    id: '123',
    spuId: '900',
    image: 'main.webp',
    name: 'name',
    weight: 0.004,
    length: 3.2,
    formData: {
      collect_type: 'WB',
      collect_url: 'https://www.wildberries.ru/catalog/123/detail.aspx',
      currency_code: 'RUB',
      imt_id: '900',
      goods_arr: [
        {
          goods_id: '123',
          nm_id: 123,
          imt_id: 900,
          subject_id: 10,
          subject_root_id: 1,
          name: 'name',
          images: ['main.webp'],
          options: [],
          weight: 0.004,
          dimensions: { length: 3.2 },
          sizes_table: [{ wbSize: '', techSize: '0', price: '815 ₽' }],
        },
      ],
    },
  }
  for (let repeat = 0; repeat < 2; repeat++) {
    assert.deepEqual(await autoSaveData({ taskId: 'wb-task', platform: 'WB', datas: [native] }), {
      code: 0,
      count: 1,
    })
    const call = requests.at(-1)
    assert.equal(call.url, '/api/goods/autoTask/saveAutoPickRecords')
    assert.equal(call.method, 'post')
    assert.deepEqual(Object.keys(call.data).sort(), ['datas', 'taskId'])
    assert.equal(call.data.datas[0].weight, 4)
    assert.equal(call.data.datas[0].length, 32)
    assert.equal(call.data.datas[0].cover, 'main.webp')
    assert.equal(call.data.datas[0].spuId, '900')
    assert.equal(call.data.datas[0].formData.imtID, 900)
    assert.ok(Array.isArray(call.data.datas[0].skus))
    assert.equal(call.data.datas[0].skus[0].nmID, 123)
    assert.equal(call.data.datas[0].skus[0].weight, 0.004)
    assert.equal(call.data.datas[0].skus[0].origin_price, '815 ₽')
    assert.deepEqual(call.data.datas[0].origin_data.skus, call.data.datas[0].skus)
    assert.equal('compressSkus' in call.data.datas[0], false)
  }
  assert.equal(native.weight, 0.004)
  const ozon = { id: 'ozon', cover: 'ozon.webp', nameLabel: 'OZON', weight: 1000, length: 300 }
  await autoSaveData({ taskId: 'ozon-task', datas: [ozon] })
  assert.deepEqual(requests.at(-1).data.datas[0], ozon)
})

test('WB collection save loads the category dictionary, merges prior business data, and preserves raw options for listing', async () => {
  const raw = {
    goods_id: '123',
    nm_id: 123,
    imt_id: 900,
    subject_id: 10,
    subject_root_id: 1,
    name: 'title',
    images: ['main.webp'],
    dimensions: { length: 30, width: 20, height: 10 },
    weight: 1.2,
    sizes_table: [{ wbSize: 'M', techSize: '40', price: '815 ₽' }],
    options: [{ name: 'Пол', value: 'унисекс' }],
  }
  const native = {
    id: '123',
    spuId: '900',
    platform: 'WB',
    formData: { collect_type: 'WB', imt_id: '900', goods_arr: [raw] },
    name: 'title',
    nameZh: '中文名',
    image: 'main.webp',
    url: 'https://www.wildberries.ru/catalog/123/detail.aspx',
    resMoney: 100,
    myProfit: 0,
    myActualProfitPercent: 0,
    sourcePrice: 16,
    '1688link': 'source',
    sourceRemark: 'remark',
  }
  let saved: any
  request = async (config) => {
    if (config.url.endsWith('getAttrBySubjectID')) {
      assert.deepEqual(config.data, { subjectID: 10 })
      return { code: 0, data: [{ name: 'Пол', charcID: 115032 }] }
    }
    saved = JSON.parse(JSON.stringify(config.data.datas[0]))
    return { code: 0, data: { newCount: 1 } }
  }
  await autoSaveData({ taskId: 'wb', datas: [native] })
  assert.deepEqual(saved.formData['115032'], ['унисекс'])
  assert.equal(saved.formData.name, 'title')
  assert.equal(saved.chineseName, '中文名')
  assert.equal(saved.resMoney, 100)
  assert.equal(saved.myProfit, 0)
  assert.equal(saved.goods_source_url, 'source')
  assert.equal(saved.goods_source_remark, 'remark')
  assert.equal(saved.goods_purchase_cost, 16)
  assert.equal(saved.skus[0].primary_image, 'main.webp')
  assert.equal(saved.origin_data.formData.imtID, 900)
  assert.deepEqual(raw.options, [{ name: 'Пол', value: 'унисекс' }])
})

test('WB cm filtering through filter2 and save keeps SKU dimensions in cm even when the API returns mm', async () => {
  const sku = { goods_id: '1274619342', nm_id: 1274619342, imt_id: 900, subject_id: 10,
    dimensions: { length: 8, width: 4, height: 4 }, weight: 0.12, options: [], images: [], sizes_table: [] }
  const original = { id: sku.goods_id, spuId: '900', platform: 'WB', price: 610, rating: 5,
    length: 8, width: 4, height: 4, weight: 0.12, name: 'toy',
    formData: { collect_type: 'WB', imt_id: '900', goods_arr: [sku] } }
  let saved: any
  request = async config => {
    if (config.url.endsWith('goodsFilter2')) return { data: [{ ...original,
      length: 80, width: 40, height: 40, weight: 120,
      skus: [{ goods_id: sku.goods_id, length: 80, width: 40, height: 40, weight: 120,
        dimensions: { length: 80, width: 40, height: 40 }, resMoney: 48.98 }] }] }
    if (config.url.includes('translateText')) return { data: '玩具' }
    if (config.url.endsWith('getAttrBySubjectID')) return { code: 0, data: [] }
    assert.equal(config.url, '/api/goods/autoTask/saveAutoPickRecords')
    saved = config.data.datas[0]
    return { code: 0, data: { newCount: 1 } }
  }
  const detail = await new DataProcessService('WB').getDetailData({ taskId: 'wb', reqDatas: [original] })
  const accepted = filterWbGoods(detail, { pricingMode: 'price', packageLengthMax: 10, packageWidthMax: 10, packageHeightMax: 10 } as Task, true)
  assert.equal(accepted.length, 1)
  await autoSaveData({ taskId: 'wb', platform: 'WB', datas: accepted })
  assert.deepEqual([saved.length, saved.width, saved.height], [80, 40, 40]) // 通用外层字段仍是 mm。
  assert.deepEqual([saved.skus[0].length, saved.skus[0].width, saved.skus[0].height], [8, 4, 4])
  assert.deepEqual(saved.skus[0].dimensions, sku.dimensions)
  assert.equal(saved.skus[0].weight, 0.12)
  assert.equal(saved.skus[0].resMoney, 48.98)
  assert.equal(saved.formData.length, 8)
  assert.equal(saved.origin_data.skus[0].length, 8)
  assert.equal(original.length, 8)
})

test('WB duplicate filtered SKUs are rejected before any attribute or save request for that product', async () => {
  let requests = 0
  request = async () => { requests++; throw new Error('invalid SPU must not be submitted') }
  const id = '158204281'
  await assert.rejects(autoSaveData({ taskId: 'wb-duplicate', platform: 'WB', datas: [{
    id, spuId: '900', formData: { collect_type: 'WB', imt_id: '900', goods_arr: [{ goods_id: id }] },
    skus: [{ goods_id: id, resMoney: 10 }, { goods_id: id, resMoney: 20 }],
  }] }), /WB 筛选结果包含重复 SKU：158204281/)
  assert.equal(requests, 0)
})

test('WB dictionary failure or cancellation cannot save a record with lost attributes', async () => {
  const goods = {
    id: '123',
    spuId: '900',
    formData: {
      collect_type: 'WB',
      imt_id: '900',
      goods_arr: [{ goods_id: '123', subject_id: 10, sizes_table: [] }],
    },
  }
  let calls = 0
  request = async () => {
    calls++
    return { code: 0, data: {} }
  }
  await assert.rejects(
    autoSaveData({ taskId: 'wb', platform: 'WB', datas: [goods] }),
    /类目属性返回异常/,
  )
  assert.equal(calls, 1)
  const controller = new AbortController()
  request = async () => {
    controller.abort(new Error('cancel attribute loading'))
    return { code: 0, data: [] }
  }
  await assert.rejects(
    autoSaveData({ taskId: 'wb', platform: 'WB', datas: [goods] }, controller.signal),
    /cancel attribute loading/,
  )
})

test('WB immediate listing sends uncompressed raw SKU options and dimensions using the one-click endpoint', async () => {
  account = { _id: 'listing-owner' }
  const sku = {
    goods_id: '123',
    nm_id: 123,
    imt_id: 900,
    subject_id: 10,
    name: 'title',
    images: ['main.webp'],
    weight: 1.2,
    dimensions: { length: 30, width: 20, height: 10 },
    options: [
      { name: 'weight', value: 1.2, charc_type: 4 },
      { name: 'Пол', value: 'унисекс' },
    ],
    sizes_table: [{ wbSize: 'M', techSize: '40', price: '815 ₽' }],
  }
  let submitted: any
  request = async (config) => {
    if (config.url.endsWith('getConfig')) return { data: { data: [] } }
    if (config.url.endsWith('getAllShopList'))
      return {
        data: {
          list: [
            { platform: 'WB', account_id: account!._id, client_id: 'shop', currency_code: 'RUB' },
          ],
        },
      }
    assert.equal(config.url, '/api/goods/batchUpGoods/wb/batchWBCreateGoods')
    submitted = config.data
    return { code: 0 }
  }
  const row = {
    id: '123',
    spuId: '900',
    resMoney: 100,
    formData: { collect_type: 'WB', imt_id: '900', goods_arr: [sku] },
  }
  const result = await autoUpGoods(
    { platform: 'WB', client_id: 'shop', warehouse_id: 'warehouse', stock: 5 } as Task,
    new Map([['900', row]]),
  )
  assert.equal(result, 'success')
  assert.equal(submitted.is_compress, false)
  assert.ok(Array.isArray(submitted.goods))
  assert.deepEqual(submitted.goods[0].options, sku.options)
  assert.deepEqual(submitted.goods[0].dimensions, sku.dimensions)
  assert.deepEqual(submitted.goods[0].sizes_table, sku.sizes_table)
  assert.equal(submitted.warehouseId, 'warehouse')
  assert.equal(submitted.stock, 5)
  const optionalResult = await autoUpGoods(
    { platform: 'WB', client_id: 'shop' } as Task,
    new Map([['900', row]]),
  )
  assert.equal(optionalResult, 'success')
  const optionalPayload = JSON.parse(JSON.stringify(submitted))
  assert.equal('warehouseId' in optionalPayload, false)
  assert.equal('warehouse_id' in optionalPayload, false)
  assert.equal('stock' in optionalPayload, false)
})

test('WB upload submits one intact SPU per request and keeps per-SKU prices and attributes', async () => {
  const calls: any[] = []
  request = async config => {
    if (config.url.endsWith('getConfig')) return { data: [] }
    if (config.url.endsWith('getAllShopList')) return { data: { list: [{ platform: 'WB', client_id: 'shop', currency_code: 'RUB' }] } }
    assert.equal(config.url, '/api/goods/batchUpGoods/wb/batchWBCreateGoods')
    calls.push(structuredClone(config.data))
    return { code: 0 }
  }
  const row = (spuId: string, count: number) => ({
    id: spuId, spuId, resMoney: 999, '1688link': `source-${spuId}`,
    formData: { collect_type: 'WB', imt_id: spuId, goods_arr: Array.from({ length: count }, (_, index) => ({
      goods_id: `${spuId}-${index}`, imt_id: spuId, resMoney: index + 10,
      name: `${spuId}-${index}`, options: [{ name: 'color', value: index }],
      dimensions: { length: 10, width: 20, height: 30 }, sizes_table: [{ wbSize: 'M', techSize: '40' }],
    })) },
  })
  const first = row('900', 101), second = row('901', 2)
  // 响应顺序不决定 SKU 定价，不得将列表 SKU 的 999 覆盖到所有颜色。
  const input = new Map<string, any>([['900', { ...first, skus: [{ goods_id: '900-100', resMoney: 15 }] }], ['901', second]])
  const before = structuredClone(input)
  assert.equal(await autoUpGoods({ platform: 'WB', client_id: 'shop', warehouse_id: 'warehouse', stock: 5 } as Task, input), 'success')
  assert.equal(calls.length, 2)
  for (const [index, submitted] of calls.entries()) {
    const raw = index ? second : first
    assert.equal(submitted.total_num, raw.formData.goods_arr.length)
    assert.equal(submitted.goods.length, raw.formData.goods_arr.length)
    assert.equal(submitted.is_compress, false)
    assert.deepEqual([...new Set(submitted.goods.map((sku: any) => sku.imt_id))], [raw.spuId])
    for (const [skuIndex, sku] of submitted.goods.entries()) {
      assert.equal(sku.price, index === 0 && skuIndex === 100 ? 15 : skuIndex + 10)
      assert.equal(sku.goods_source_url, `source-${raw.spuId}`)
      assert.equal(sku.warehouseId, 'warehouse')
      assert.equal(sku.stock, 5)
      assert.deepEqual(sku.options, raw.formData.goods_arr[skuIndex]!.options)
      assert.deepEqual(sku.sizes_table, raw.formData.goods_arr[skuIndex]!.sizes_table)
      assert.deepEqual(sku.dimensions, raw.formData.goods_arr[skuIndex]!.dimensions)
    }
  }
  assert.deepEqual(input, before)
})

test('WB selected upload config dimensions apply to every SKU across SPUs without mutating collected sizes', async () => {
  for (const dimensions of [{ length: 11, width: 11, height: 11 }, { length: 11 }, undefined, { length: 0, width: -1, height: NaN }]) {
    const submissions: any[] = []
    request = async config => {
      if (config.url.endsWith('getConfig')) return { data: [
        { _id: 'chosen', platform: 'WB', dimensions, shopData: [{ client_id: 'shop' }] },
        { _id: 'other', platform: 'WB', dimensions: { length: 99, width: 99, height: 99 }, shopData: [{ client_id: 'shop' }] },
      ] }
      if (config.url.endsWith('getAllShopList')) return { data: { list: [{ client_id: 'shop', platform: 'WB', currency_code: 'RUB' }] } }
      submissions.push(config.data)
      return { code: 0 }
    }
    const rows = ['900', '901'].map(spuId => ({ spuId, resMoney: 100,
      formData: { collect_type: 'WB', imt_id: spuId, goods_arr: [1, 2].map(index => ({
        goods_id: `${spuId}-${index}`, imt_id: spuId, weight: 0.12,
        dimensions: { length: index, width: 4, height: 5 }, options: [{ name: 'color', value: index }],
      })) },
    }))
    const before = structuredClone(rows)
    const input = new Map(rows.map(row => [row.spuId, row]))
    assert.equal(await autoUpGoods({ platform: 'WB', upDataConfigId: 'chosen' } as Task, input), 'success')
    assert.equal(submissions.length, 2)
    for (const submitted of submissions) {
      assert.equal(submitted.upDataConfigId, 'chosen')
      for (const [index, sku] of submitted.goods.entries()) {
        assert.deepEqual(sku.dimensions, {
          length: dimensions?.length === 11 ? 11 : index + 1,
          width: dimensions?.width === 11 ? 11 : 4,
          height: dimensions?.height === 11 ? 11 : 5,
        })
        assert.equal(sku.weight, 0.12)
        assert.deepEqual(sku.options, before[0]!.formData.goods_arr[index]!.options)
      }
    }
    assert.deepEqual(rows, before)
  }
})

test('WB SPU upload stops on failure or cancellation without submitting the next SPU', async () => {
  for (const cancelled of [false, true]) {
    const controller = new AbortController()
    let uploads = 0
    request = async config => {
      if (config.url.endsWith('getConfig')) return { data: [] }
      if (config.url.endsWith('getAllShopList')) return { data: { list: [{ platform: 'WB', client_id: 'shop' }] } }
      uploads++
      if (cancelled) controller.abort(new Error('cancel WB upload'))
      return { code: cancelled ? 0 : 500, message: 'WB listing failed' }
    }
    const goods = new Map(['900', '901'].map(spuId => [spuId, { spuId, resMoney: 10,
      formData: { collect_type: 'WB', imt_id: spuId, goods_arr: [{ goods_id: spuId, imt_id: spuId }] },
    }]))
    const operation = autoUpGoods({ platform: 'WB', client_id: 'shop' } as Task, goods, controller.signal)
    if (cancelled) await assert.rejects(operation, /cancel WB upload/)
    else assert.equal(await operation, 'WB listing failed')
    assert.equal(uploads, 1)
  }
})

test('OZON upload still compresses batches of 100 without using the WB SPU path', async () => {
  const calls: any[] = []
  const previous = (globalThis as any).__wbContractCompress
  ;(globalThis as any).__wbContractCompress = (goods: any[]) => JSON.stringify(goods)
  request = async config => {
    assert.equal(config.url, '/api/goods/batchUpGoods/ozon/batchCreateGoods')
    calls.push(config.data)
    return { code: 0 }
  }
  try {
    const input = new Map(Array.from({ length: 201 }, (_, i) => [String(i), { id: String(i), resMoney: i + 1 }]))
    assert.equal(await autoUpGoods({ platform: 'OZON', client_id: 'ozon-shop', unit: '₽' } as Task, input), 'success')
    assert.deepEqual(calls.map(call => JSON.parse(call.goods).length), [100, 100, 1])
    assert.deepEqual(calls.flatMap(call => JSON.parse(call.goods).map((item: any) => item.goods_id)), [...input.keys()])
    assert.ok(calls.every(call => call.is_compress === true && call.total_num === 201))
    assert.equal(input.size, 201)
  } finally { (globalThis as any).__wbContractCompress = previous }
})

test('WB logistics uses the pricer endpoint and submits _id rather than display name', async () => {
  const calls: any[] = []
  request = async (config) => {
    calls.push(config)
    return {
      data: [
        {
          _id: '696466078cbdd9c9bc079d3e',
          name: '快线-香港',
          base_money: 17,
          per_money: 8.9,
          per_weight_g: 100,
        },
        { _id: '6a7af45559e09487f614cac5', name: 'CEL陆运', base_money: 2, base_money1: 8 },
      ],
    }
  }
  const response = await getLogisticsList('WB')
  assert.equal(calls[0].url, '/api/other/pricer/getWbLogistics')
  assert.equal(calls[0].method, 'post')
  assert.equal(response.code, 400) // Existing renderer IPC success convention.
  assert.deepEqual(response.data, [
    { value: '696466078cbdd9c9bc079d3e', label: '快线-香港', icon: '' },
    { value: '6a7af45559e09487f614cac5', label: 'CEL陆运', icon: '' },
  ])
})

test('OZON logistics retains its existing endpoint and empty or failed WB results do not reuse OZON data', async () => {
  const data = [{ label: 'RETS', value: 'RETS', icon: 'icon' }]
  request = async (config) => {
    assert.equal(config.url, '/api/auto/other/getLogisticsSimple')
    return { data }
  }
  assert.deepEqual((await getLogisticsList()).data, data)
  request = async () => ({ data: [] })
  assert.deepEqual((await getLogisticsList('WB')).data, [])
  request = async () => {
    throw new Error('network failed')
  }
  assert.equal((await getLogisticsList('WB')).code, 500)
})

test('WB shops query the current account and unwrap paginated results for the selector', async () => {
  account = { _id: 'signed-in-account' }
  const warehouse = [{ name: 'WB warehouse', warehouse_id: 42 }]
  const row = { client_id: 'shop-1', shop_name: 'WB shop', warehouse, currency_code: 'RUB' }
  request = async (config) => {
    assert.equal(config.url, '/api/other/shop/getAllShopList')
    assert.equal(config.method, 'post')
    assert.deepEqual(config.data, {
      platform: 'WB',
      nameAndClientId: '',
      status: null,
      account_ids: ['signed-in-account'],
      pageNo: 1,
      pageSize: 99999,
    })
    return {
      data: {
        list: [
          row,
          { ...row, client_id: 'other-platform', platform: 'OZON' },
          { ...row, client_id: 'other-account', account_id: 'another-account' },
        ],
        total: 3,
      },
    }
  }
  const response = await getShopList('WB')
  assert.equal(response.code, 400)
  assert.deepEqual(response.data, [{ ...row, platform: 'WB' }])
})

test('WB shop warehouse IDs normalize native id fields and never expose an undefined select option', async () => {
  const warehouse = [{ warehouse_id: '', id: 42, name: '我的仓库' }, { warehouseId: 43, name: '备用仓库' }, { name: '无效仓库' }]
  request = async () => ({ data: { list: [{ client_id: 'shop', warehouse }] } })
  const response = await getShopList('WB')
  assert.deepEqual(response.data![0].warehouse.map((item: any) => item.warehouse_id), [42, 43])
  assert.equal(warehouse[0]!.warehouse_id, '')
})

test('WB management warehouse names are enriched with real IDs from listing shops without selecting a default', async () => {
  const calls: string[] = []
  request = async config => {
    calls.push(config.url)
    if (config.url.endsWith('getAllShopList')) return { data: { list: [
      { client_id: '42', shop_name: '测试店铺', warehouse: [{ name: '我的仓库' }] },
    ] } }
    assert.equal(config.url, '/api/other/shop/getShopList')
    return { data: [
      { platform: 'OZON', client_id: 42, warehouse: [{ warehouse_id: 99, name: '其他平台' }] },
      { platform: 'WB', client_id: 42, warehouse: [{ id: 123, name: '我的仓库' }] },
    ] }
  }
  const response = await getShopList('WB')
  assert.equal(response.code, 400)
  assert.equal(response.data![0].shop_name, '测试店铺')
  assert.deepEqual(response.data![0].warehouse, [{ id: 123, warehouse_id: 123, name: '我的仓库' }])
  assert.equal((response.data![0] as any).warehouse_id, undefined)
  assert.equal(calls.length, 2)
})

test('WB configs send platform and pagination and accept both known response envelopes', async () => {
  account = { _id: 'config-owner' }
  const row = {
    _id: 'config-1',
    name: 'WB listing config',
    shopData: [{ client_id: 'shop-1', warehouseId: 42, stock: 5 }],
  }
  for (const envelope of ['array', 'page']) {
    request = async (config) => {
      assert.equal(config.url, '/api/goods/upGoodsConfig/getConfig')
      assert.equal(config.method, 'post')
      assert.deepEqual(config.data, { platform: 'WB', pageNo: 1, pageSize: 99999999 })
      const rows = [
        row,
        { ...row, _id: 'ozon-config', platform: 'OZON' },
        { ...row, _id: 'foreign-config', user_id: 'other-owner' },
      ]
      return { data: envelope === 'array' ? rows : { data: rows, total: 3 } }
    }
    const response = await getConfigList('WB')
    assert.equal(response.code, 400)
    assert.deepEqual(response.data?.data, [{ ...row, platform: 'WB' }])
  }
})

test('WB empty responses remain empty; malformed responses and missing login fail explicitly', async () => {
  account = { _id: 'current-account' }
  request = async () => ({ data: { list: [], total: 0 } })
  assert.deepEqual((await getShopList('WB')).data, [])
  request = async () => ({ data: { data: [], total: 0 } })
  assert.deepEqual((await getConfigList('WB')).data?.data, [])
  request = async () => ({ data: { unexpected: [] } })
  assert.equal((await getShopList('WB')).code, 500)
  assert.equal((await getConfigList('WB')).code, 500)
  account = undefined
  let calls = 0
  request = async () => {
    calls++
    throw new Error('must not send an unscoped request')
  }
  assert.equal((await getShopList('WB')).code, 500)
  assert.equal((await getConfigList('WB')).code, 500)
  assert.equal(calls, 0)
})

test('OZON shop and config queries preserve the original endpoints and account filtering', async () => {
  account = { _id: 'ozon-owner' }
  const shop = { platform: 'OZON', account_id: 'ozon-owner', client_id: 'ozon-shop' }
  request = async (config) => {
    assert.equal(config.url, '/api/other/shop/getShopList')
    assert.deepEqual(config.data, {})
    return { data: [shop, { ...shop, account_id: 'other' }, { ...shop, platform: 'WB' }] }
  }
  assert.deepEqual((await getShopList()).data, [shop])
  const listing = { platform: 'OZON', user_id: 'ozon-owner', _id: 'ozon-config' }
  request = async (config) => {
    assert.equal(config.url, '/api/goods/upGoodsConfig/getConfig')
    assert.deepEqual(config.data, {})
    return { data: { data: [listing, { ...listing, platform: 'WB' }], total: 2 } }
  }
  assert.deepEqual((await getConfigList()).data?.data, [listing])
})
