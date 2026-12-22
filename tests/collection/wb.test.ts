import { test } from 'node:test'
import assert from 'node:assert/strict'
import { WbParseService, parseWbCards } from '../../electron/services/wb/parse.services.js'
import { filterWbGoods } from '../../electron/services/wb/filter.services.js'
import { taskPlatform, isWbListUrl } from '../../electron/services/collection/platform.js'
import type { Task } from '../../electron/services/collection/type.js'
import { encodeWbFormData } from '../../electron/services/wb/data.services.js'

const spuSource = (getSellingData = async (): Promise<any> => ({})) => ({
  getSellingData,
  loadWbSpus: async (cards: any[]) =>
    cards.map((card) => ({
      ...card,
      spuId: `spu-${card.id}`,
      skuCount: 1,
      missingSkuCount: 0,
      formData: encodeWbFormData({
        collect_type: 'WB',
        collect_url: card.url,
        currency_code: 'RUB',
        imt_id: `spu-${card.id}`,
        goods_arr: [],
      }),
    })),
})

const card = (
  id: string,
  price = '1 299,50 ₽',
) => `<article class="product-card" data-nm-id="${id}">
  <a class="product-card__link" href="/catalog/${id}/detail.aspx"><img src="//basket-01.wbbasket.ru/vol1/part1/${id}/images/big/1.webp" alt="Organizer"></a>
  <span class="product-card__brand">Без бренда</span><span class="product-card__name"> / Органайзер</span>
  <span class="price__lower-price">${price}</span><del class="price__old-price">2 000 ₽</del>
  <span class="address-rate-mini">4,8</span><span class="product-card__count">1 234 оценки</span></article>`

test('WB validates the www.wildberries.ru HTTPS domain without restricting paths or search parameters', () => {
  assert.equal(taskPlatform({}), 'OZON')
  assert.equal(taskPlatform({ platform: 'WB' }), 'WB')
  for (const url of [
    'https://www.wildberries.ru/catalog/dom',
    'https://www.wildberries.ru/',
    'https://www.wildberries.ru/catalog/123/detail.aspx',
    'https://www.wildberries.ru/any-path',
    'https://www.wildberries.ru/catalog/0/search.aspx?search=test',
    'https://www.wildberries.ru/brands/test',
    'https://www.wildberries.ru/catalog/0/search.aspx?search=%E5%AE%B6%E5%B1%85%E6%94%B6%E7%BA%B3',
    'https://www.wildberries.ru/catalog/0/search.aspx?search=家居收纳',
    'https://www.wildberries.ru',
    'https://www.wildberries.ru?search=test',
    'https://WWW.WILDBERRIES.RU/catalog/0/search.aspx?search=test',
  ])
    assert.equal(isWbListUrl(url), true, url)
  for (const url of [
    'https://wildberries.ru.evil.test/catalog/1',
    'http://wildberries.ru/catalog/1',
    'https://wildberries.ru/catalog/1/detail.aspx',
    'https://wildberries.cn/seller/123',
    'https://user:pass@wildberries.ru/catalog/1',
    'https://www.wildberries.ru.evil.test/catalog/1',
    'https://www.wildberries.ru@evil.test/catalog/1',
    'https://user:pass@www.wildberries.ru/catalog/1',
    'https://ozon.ru/catalog/test',
    'bad',
  ])
    assert.equal(isWbListUrl(url), false, url)
})

test('WB cards normalize rubles, Russian decimal separators, counts and URLs', () => {
  const goods = parseWbCards(
    card('123') + card('123') + card('456', 'нет цены'),
    'https://www.wildberries.ru',
  )
  assert.equal(goods.length, 2)
  assert.equal(goods[1].price, undefined)
  assert.equal(goods[0].id, '123')
  assert.equal(goods[0].price, 1299.5)
  assert.equal(goods[0].rating, 4.8)
  assert.equal(goods[0].ratingCount, 1234)
  assert.equal(goods[0].brand, '')
  assert.equal(goods[0].name, 'Органайзер')
  assert.equal(goods[0].url, 'https://www.wildberries.ru/catalog/123/detail.aspx')
  assert.equal(goods[0].image.startsWith('https://'), true)
})

test('WB batches deliver once, report discovered count before callbacks and never request OZON sellers', async () => {
  const parse = new WbParseService(
    spuSource(async () => {
      throw new Error('must not call OZON')
    }),
    console,
  )
  const received: string[] = []
  const controller = new AbortController()
  const consume = async (goods: any) => {
    received.push(goods.id)
  }
  await parse.ozonListParser(
    card('123') + card('456'),
    'https://www.wildberries.ru',
    controller.signal,
    consume,
    (goods) => {
      assert.equal(parse.getDataCount(), 2)
      assert.equal(goods.length, 2)
    },
  )
  await parse.ozonListParser(
    card('123') + card('456'),
    'https://www.wildberries.ru',
    controller.signal,
    consume,
  )
  assert.deepEqual(received, ['123', '456'])
  parse.destroy()
  await assert.rejects(parse.ozonListParser(card('789'), 'https://www.wildberries.ru'), /已释放/)
})

test('WB cancellation releases in-flight products without marking undelivered products delivered', async () => {
  const parse = new WbParseService(spuSource(), console)
  const controller = new AbortController()
  await assert.rejects(
    parse.ozonListParser(card('123'), 'https://www.wildberries.ru', controller.signal, async () => {
      controller.abort(new Error('cancel WB'))
    }),
    /cancel WB/,
  )
  const retried = await parse.ozonListParser(card('123'), 'https://www.wildberries.ru')
  assert.equal(retried.length, 1)
  parse.destroy()
})

test('WB packaging and profit filters wait for details and reject missing required values, respecting zero', () => {
  const task = {
    brandType: '1',
    salePriceMin: 10,
    ratingMin: 0,
    numberOfCommentsMax: 0,
    weightRangeMax: 1,
    packageLengthMax: 20,
    pricingMode: 'filter',
    targetProfitPercent: 0,
    targetProfitPercentMax: 20,
  } as Task
  const base = { id: '1', brand: '', price: 100, rating: 0, ratingCount: 0 }
  assert.equal(filterWbGoods([base], task, false).length, 1)
  assert.equal(filterWbGoods([base], task, true).length, 0)
  assert.equal(
    filterWbGoods([{ ...base, weight: 0.5, length: 20, myActualProfitPercent: 0 }], task, true)
      .length,
    1,
  )
  assert.equal(
    filterWbGoods([{ ...base, weight: 2, length: 20, myActualProfitPercent: 10 }], task, true)
      .length,
    0,
  )
  assert.equal(
    filterWbGoods([{ ...base, weight: 0.5, length: 20, myActualProfitPercent: 21 }], task, true)
      .length,
    0,
  )
  assert.equal(filterWbGoods([{ ...base, rating: undefined }], task, false).length, 0)
  assert.equal(filterWbGoods([{ ...base, brand: 'Без бренда' }], task, false).length, 1)
})

test('WB packaging bounds use centimeters, reject oversized axes and include exact zero/ten boundaries', () => {
  const task = { pricingMode: 'price', salePriceMin: 500, salePriceMax: 1500,
    ratingMin: 4.9, ratingMax: 5, weightRangeMin: 0.05, weightRangeMax: 1,
    packageLengthMin: 0, packageLengthMax: 10, packageWidthMin: 0, packageWidthMax: 10,
    packageHeightMin: 0, packageHeightMax: 10 } as Task
  const row = { id: '1274619342', price: 610, rating: 5, weight: 0.12, length: 8, width: 4, height: 4 }
  assert.equal(filterWbGoods([row], task, true).length, 1)
  assert.equal(filterWbGoods([{ ...row, length: 80, width: 40, height: 40 }], task, true).length, 0)
  for (const key of ['length', 'width', 'height']) {
    for (const value of [0, 10]) assert.equal(filterWbGoods([{ ...row, [key]: value }], task, true).length, 1)
    for (const value of [10.01, 80, undefined]) assert.equal(filterWbGoods([{ ...row, [key]: value }], task, true).length, 0)
  }
})

test('WB profit filtering matches the listing nm_id when sibling variants share a SPU goods_id', () => {
  const task = { pricingMode: 'filter', profitMin: 0, profitMax: 20 } as Task
  const row = { id: '123', skuCount: 2, skus: [
    { goods_id: 900, nm_id: 456, myActualProfitPercent: 10 },
    { goods_id: 900, nmID: 123, myActualProfitPercent: 21 },
  ] }
  assert.equal(filterWbGoods([row], task, true).length, 0)
  row.skus[1]!.myActualProfitPercent = 10
  assert.equal(filterWbGoods([row], task, true).length, 1)
})

test('WB reads page-filtered results without requiring service words on cards', async () => {
  const parse = new WbParseService({ getSellingData: async () => ({}) }, console)
  const html = '<div class="offerListLayoutWrapper--qlAH8LJK"><div data-renderkey="offer_111"><div class="offer-price-row"><span class="textMain--OAg90RFT">12</span><span>.50</span></div><img class="mainImg--KwnHnbbk" src="cover"></div></div>'
  assert.equal((await parse['1688Parse'](html)).link1688, 'https://detail.1688.com/offer/111.html')
  parse.destroy()
})

test('WB profit selection matches the listing SKU by ID instead of sibling or aggregate profit', () => {
  const task = { pricingMode: 'filter', profitMin: 10, profitMax: 20 } as Task
  const row = { id: '123', myActualProfitPercent: 15, skus: [
    { goods_id: '456', myActualProfitPercent: 15 },
    { goods_id: '123', myActualProfitPercent: 30 },
  ] }
  assert.equal(filterWbGoods([row], task, false).length, 1)
  assert.equal(filterWbGoods([row], task, true).length, 0)
  for (const key of ['goods_id', 'nm_id', 'nmID', 'id']) {
    const passed = { ...row, myActualProfitPercent: 99, skus: [{ [key]: 123, myActualProfitPercent: 10 }, { goods_id: '456', myActualProfitPercent: 99 }] }
    assert.equal(filterWbGoods([passed], task, true)[0], passed)
  }
  assert.equal(filterWbGoods([{ ...row, skus: [row.skus[0]] }], task, true).length, 0)
  assert.equal(filterWbGoods([{ ...row, skus: [] }], task, true).length, 0)
})

test('WB skips malformed card URLs and fails source search when no valid offer exists', async () => {
  assert.equal(
    parseWbCards(
      card('123').replace('//basket-01.wbbasket.ru/vol1/part1/123/images/big/1.webp', 'https://['),
      'https://www.wildberries.ru',
    ).length,
    0,
  )
  const parse = new WbParseService({ getSellingData: async () => ({}) }, console)
  await assert.rejects(parse['1688Parse']('<div></div>'), /未找到符合/)
  parse.destroy()
})
