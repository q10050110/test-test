import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ParseService } from '../../electron/services/collection/parse.services.js'
import {
  matchesProfitRange,
  pricingForForm,
  pricingPayload,
  pricingForDialog,
  adjustedSalePrice,
} from '../../electron/services/collection/pricing-settings.js'

test('unified pricing restores legacy preset and canonical ranges without requiring upMode', () => {
  assert.equal(pricingForForm({ myProfitPercent: 0 }).pricingMode, 'preset')
  assert.deepEqual(pricingPayload({ basePriceType: 'profitRange', profitMin: 0 }), {
    basePriceType: 'profitRange',
    profitMin: 0,
    profitMax: null,
    myProfitPercent: null,
  })
  assert.equal(matchesProfitRange(undefined, { pricingMode: 'filter', profitMin: 0 }), false)
  assert.equal(matchesProfitRange(0, { pricingMode: 'filter', profitMin: 0, profitMax: 0 }), true)
  assert.equal(matchesProfitRange(1, { pricingMode: 'filter', profitMin: 0, profitMax: 0 }), false)
  assert.equal(matchesProfitRange(undefined, { pricingMode: 'filter' }), true)
  assert.equal(matchesProfitRange(undefined, { pricingMode: 'preset', myProfitPercent: 20 }), true)
})

test('sale pricing restores the historical adjustment contract and clears inactive profit fields', () => {
  for (const basePriceType of ['originSale', 'followMin'] as const) {
    for (const rejustType of ['fixed', 'precent'] as const) {
      for (const rejustValue of [-12.5, 0, 12.5, undefined]) {
        const task = {
          pricingMode: 'price' as const,
          basePriceType,
          rejustType,
          rejustValue,
          profitMin: 10,
          profitMax: 50,
          myProfitPercent: 20,
        }
        const payload = pricingPayload(task)
        assert.deepEqual(payload, {
          basePriceType,
          rejustType,
          rejustValue: rejustValue ?? 0,
          profitMin: null,
          profitMax: null,
          myProfitPercent: null,
        })
        assert.equal(pricingForDialog(payload).pricingMode, 'price')
        assert.equal(pricingForDialog(payload).rejustValue, rejustValue ?? 0)
        assert.equal(matchesProfitRange(undefined, task), true)
      }
    }
  }
  assert.equal(
    pricingForDialog({ upMode: 2, basePriceType: 'followMin', myProfitPercent: 20 }).pricingMode,
    'price',
  )
  assert.equal(
    pricingForDialog({ pricingMode: 'preset', basePriceType: 'profitRange', myProfitPercent: 0 })
      .pricingMode,
    'preset',
  )
  assert.equal(pricingForDialog({ pricingMode: 'filter', profitMin: 10 }).pricingMode, 'price')
  assert.equal(pricingForForm({ pricingMode: 'filter', profitMin: 10 }).pricingMode, 'filter')
})

test('sale examples apply fixed or percentage signed adjustments and treat blank as the original price', () => {
  for (const rejustType of ['fixed', 'precent'] as const) {
    assert.equal(adjustedSalePrice(200, { rejustType }), 200)
    assert.equal(adjustedSalePrice(200, { rejustType, rejustValue: 0 }), 200)
  }
  assert.equal(adjustedSalePrice(200, { rejustType: 'fixed', rejustValue: 12.5 }), 212.5)
  assert.equal(adjustedSalePrice(200, { rejustType: 'fixed', rejustValue: -12.5 }), 187.5)
  assert.equal(adjustedSalePrice(200, { rejustType: 'precent', rejustValue: 12.5 }), 225)
  assert.equal(adjustedSalePrice(200, { rejustType: 'precent', rejustValue: -12.5 }), 175)
})

const offer = (id: string, services: string, ad = false) =>
  `<div data-renderkey="offer_${id}"><div>${services}</div>${ad ? '<i class="mainImgIcon--GzUD_qpZ"></i>' : ''}<div class="offer-price-row"><span class="textMain--OAg90RFT">12</span><span>.50</span></div><img class="mainImg--KwnHnbbk" src="cover"></div>`
test('OZON reads page-filtered offers without looking for service words on cards', async () => {
  const parse = new ParseService({ getSellingData: async () => ({}) }, console)
  try {
    const html =
      '<div class="offerListLayoutWrapper--qlAH8LJK">' +
      offer('222', '广告', true) +
      offer('333', '普通商品') +
      '</div>'
    assert.equal(
      (await parse['1688Parse'](html)).link1688,
      'https://detail.1688.com/offer/333.html',
    )
  } finally {
    parse.destroy()
  }
})
