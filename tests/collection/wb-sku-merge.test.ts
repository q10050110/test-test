import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mergeWbFilteredSkus } from '../../electron/services/wb/sku-merge.services.js'
import { formatWbCollection } from '../../electron/services/wb/collection-format.services.js'

const raw = (id: string) => ({
  goods_id: id,
  nm_id: Number(id),
  imt_id: 900,
  subject_id: 10,
  subject_root_id: 1,
  name: 'title',
  images: ['main.webp'],
  weight: 0.75,
  dimensions: { length: 42, width: 32, height: 3 },
  options: [{ name: 'weight', value: 0.75, charc_type: 4 }],
  sizes_table: [{ price: '618 ₽', wbSize: '', techSize: '0' }],
})
const calculations = {
  calcError: null,
  fbsPercent: 0,
  commissionMatched: false,
  commissionError: '未匹配到WB类目佣金',
  resMoney: 50.12,
  estimateMoney: 50.12,
  estimateMoneyRub: 618,
  logisticsMoney: 25.9,
  otherLogisticsMoney: 25.9,
  fbsPrice: 0,
  otherFbsPrice: 0,
  elsePrice: 0,
  otherElsePrice: 0,
  expressName: '快线-香港',
  endDeliveryFee: 0,
  otherEndDeliveryPrice: 0,
  ozonPriceCny: 50.12,
  rmbToRub: 12.3305,
  rmbToUsd: 0.1495,
  myCost: 33.6,
  myProfit: 16.52,
  myActualProfitPercent: 32.96,
  otherCost: 33.6,
  otherProfit: 16.52,
  otherProfitPercent: 32.96,
  isBad: true,
  futureField: { amount: 0, matched: false },
}

test('WB save formatting retains every filter2 calculation field per SKU and in origin_data', () => {
  const source = [raw('123'), raw('456')]
  const filtered = [
    { goods_id: '456', ...calculations, resMoney: 60.25 },
    { goods_id: '123', ...calculations },
  ]
  const before = structuredClone({ source, filtered })
  const saved = formatWbCollection(mergeWbFilteredSkus(source, filtered), [], {})
  for (const [index, id] of ['123', '456'].entries()) {
    const expected = filtered.find((sku) => sku.goods_id === id)!
    for (const key of Object.keys(calculations)) {
      assert.deepEqual(saved.skus[index]![key], (expected as any)[key], `saved ${id}.${key}`)
      assert.deepEqual(
        saved.origin_data.skus[index]![key],
        (expected as any)[key],
        `snapshot ${id}.${key}`,
      )
    }
    assert.deepEqual(saved.skus[index]!.options, source[index]!.options)
    assert.deepEqual(saved.skus[index]!.dimensions, source[index]!.dimensions)
  }
  assert.deepEqual({ source, filtered }, before)
})

test('WB SKU matching uses nm_id when different variants share a SPU goods_id', () => {
  const source = [{ ...raw('123'), goods_id: 900 }, { ...raw('456'), goods_id: 900 }]
  const merged = mergeWbFilteredSkus(source, [
    { goods_id: 900, nmID: 456, resMoney: 20 },
    { goods_id: 900, nm_id: 123, resMoney: 10 },
  ])
  assert.deepEqual(merged.map(sku => [sku.goods_id, sku.nm_id, sku.resMoney]), [[900, 123, 10], [900, 456, 20]])
  assert.throws(() => mergeWbFilteredSkus(source, [
    { goods_id: 900, nm_id: 123 }, { goods_id: 900, nmID: 123 },
  ]), /重复 SKU：123/)
})

test('WB SKU merge preserves raw attributes when the filter response omits them and never substitutes another SKU price', () => {
  const merged = mergeWbFilteredSkus(
    [raw('123'), raw('456')],
    [{ nmID: 123, resMoney: 0, options: null, dimensions: null }],
  )
  assert.equal(merged[0].resMoney, 0)
  assert.deepEqual(merged[0].options, raw('123').options)
  assert.deepEqual(merged[0].dimensions, raw('123').dimensions)
  assert.equal(merged[1].resMoney, undefined)
  assert.throws(
    () => mergeWbFilteredSkus([raw('123')], [{ goods_id: '999', resMoney: 10 }]),
    /未采集的 SKU/,
  )
  assert.throws(
    () => mergeWbFilteredSkus([raw('123')], [{ goods_id: '123' }, { goods_id: '123' }]),
    /重复 SKU/,
  )
})
