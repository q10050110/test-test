import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ParseService } from '../../electron/services/collection/parse.services.js'
import {
  matchesProfitRange,
  pricingForForm,
  pricingPayload,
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

const offer = (id: string, services: string, ad = false) =>
  `<div data-renderkey="offer_${id}"><div>${services}</div>${ad ? '<i class="mainImgIcon--GzUD_qpZ"></i>' : ''}<div class="offer-price-row"><span class="textMain--OAg90RFT">12</span><span>.50</span></div><img class="mainImg--KwnHnbbk" src="cover"></div>`
test('OZON reads page-filtered offers without looking for service words on cards', async () => {
  const parse = new ParseService({ getSellingData: async () => ({}) }, console)
  try {
    const html = '<div class="offerListLayoutWrapper--qlAH8LJK">' + offer('222', '广告', true) + offer('333', '普通商品') + '</div>'
    assert.equal((await parse['1688Parse'](html)).link1688, 'https://detail.1688.com/offer/333.html')
  } finally { parse.destroy() }
})
