import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  WbSpuLoader,
  decodeWbFormData,
  wbImagePrefix,
  type WbDataSource,
} from '../../electron/services/wb/data.services.js'
import { WbParseService } from '../../electron/services/wb/parse.services.js'
import {
  WbRequestRecovery,
  WbRiskError,
} from '../../electron/services/wb/request-recovery.services.js'
import { runInNewContext } from 'node:vm'
import { WB_REFRESH_SCRIPT } from '../../electron/services/wb/request-scripts.js'

const signal = () => new AbortController().signal
const listCard = (id: string) => ({
  id,
  url: `https://www.wildberries.ru/catalog/${id}/detail.aspx`,
  image: '',
  name: '列表名称',
  price: 100,
})
const rawCard = (id: string, imt = 900, colors = ['123', '124', '125']) => ({
  nm_id: Number(id),
  imt_id: imt,
  imt_name: 'Органайзер',
  subj_name: 'Органайзеры',
  data: { subject_id: 10, subject_root_id: 1 },
  media: { photo_count: 2 },
  selling: { brand_name: 'WB Brand' },
  options: [
    { name: 'Вес с упаковкой (кг)', value: '0,5 кг' },
    { name: 'Длина упаковки', value: '20 см' },
    { name: 'Ширина упаковки', value: '10 см' },
    { name: 'Высота упаковки', value: '5 см' },
  ],
  colors,
})
const product = (id: string, stock = 10) => ({
  id: Number(id),
  reviewRating: 4.8,
  feedbacks: 123,
  sizes: [{ name: 'M', origName: '40', price: { product: 129950 }, stocks: [{ qty: stock }] }],
})

test('WB export structure groups listing SKUs by imt_id, expands color cycles and excludes foreign or out-of-stock SKUs', async () => {
  const calls: string[] = []
  const source: WbDataSource = {
    json: async (url) => {
      calls.push(url)
      if (url.includes('/detail?'))
        return { products: [product('123'), product('124'), product('125', 0)] }
      const id = url.match(/\/(\d+)\/info\//)![1]!
      return rawCard(
        id,
        id === '126' ? 901 : 900,
        id === '124' ? ['123', '126'] : ['123', '124', '125'],
      )
    },
  }
  const loader = new WbSpuLoader(source)
  const rows = await loader.load([listCard('123'), listCard('124')], signal())
  assert.equal(rows.length, 1)
  const row = rows[0]!
  assert.equal(typeof row.formData, 'object')
  assert.equal(row.spuId, '900')
  assert.equal(row.id, '123')
  assert.equal(row.skuCount, 2)
  assert.equal(row.ratingCount, 123)
  assert.equal(row.weight, 0.5)
  assert.equal(row.length, 20)
  assert.equal(row.price, 1299.5)
  const payload = decodeWbFormData(row.formData)
  assert.equal(payload.collect_type, 'WB')
  assert.equal(payload.currency_code, 'RUB')
  assert.equal(payload.imt_id, '900')
  assert.deepEqual(
    payload.goods_arr.map((sku) => sku.goods_id),
    ['123', '124'],
  )
  assert.deepEqual(payload.goods_arr[0].colors, ['123', '124'])
  assert.equal(payload.goods_arr[0].sizes_table[0].price, '1299.5 ₽')
  assert.equal(payload.goods_arr[0].subject_id, 10)
  assert.deepEqual(payload.goods_arr[0].dimensions, { length: 20, width: 10, height: 5 })
  assert.equal(
    payload.goods_arr[0].options.find((option: any) => option.name === 'weight').value,
    0.5,
  )
  assert.equal(calls.filter((url) => url.includes('/123/info/')).length, 1)
  loader.destroy()
})

test('WB card URL is generated only from SKU regardless of list image origin or path', async () => {
  for (const image of [
    '',
    'https://basket-02.wbbasket.ru:443/vol0/part0/123/images/big/1.webp',
    'https://basket-02.wbcontent.net/vol0/part0/123/images/big/1.webp',
    'https://other-cdn.example/vol0/part0/123/images/big/1.webp',
    'https://basket-01.wbcontent.net.evil.test/vol0/part0/123/images/big/1.webp',
    'https://user:pass@basket-01.wbcontent.net/vol0/part0/123/images/big/1.webp',
    'https://basket-01.wbcontent.net:8443/vol0/part0/123/images/big/1.webp',
    'https://basket-01.wbcontent.net/vol0/part0/456/images/big/1.webp',
    'https://www.wildberries.ru/images/placeholder.webp',
    'https://cdn.example/placeholder.webp?source=/images/big/1.webp',
    'not-a-url',
  ]) {
    const cardUrls: string[] = []
    const loader = new WbSpuLoader({ json: async url => {
      if (url.includes('/detail?')) return { products: [product('123')] }
      cardUrls.push(url)
      assert.equal(url, `${wbImagePrefix('123')}info/ru/card.json`)
      return rawCard('123', 900, ['123'])
    } })
    const rows = await loader.load([{ ...listCard('123'), image }], signal(), () => assert.fail('图片来源变化不应导致单品失败'))
    assert.equal(rows.length, 1)
    assert.deepEqual(cardUrls, [`${wbImagePrefix('123')}info/ru/card.json`])
    loader.destroy()
  }
})

test('original product link variants do not affect the SKU-derived card URL', async () => {
  for (const url of [
    'https://www.wildberries.ru/catalog/123/detail.aspx',
    'https://www.wildberries.ru/catalog/123/detail.aspx?targetUrl=MI',
    'https://www.wildberries.ru/catalog/123/detail.aspx?search=家居收纳',
  ]) {
    const cardUrls: string[] = []
    const loader = new WbSpuLoader({ json: async url => {
      if (url.includes('/detail?')) return { products: [product('123')] }
      cardUrls.push(url)
      return rawCard('123', 900, ['123'])
    } })
    const rows = await loader.load([{ ...listCard('123'), url, image: 'https://basket-02.wbbasket.ru/vol0/part0/123/images/big/1.webp' }], signal())
    assert.equal(rows.length, 1)
    assert.deepEqual(cardUrls, [
      `${wbImagePrefix('123')}info/ru/card.json`,
    ])
    loader.destroy()
  }
})

test('WB missing SKU details stay explicit in formData and are not replaced by fake SKU data', async () => {
  const loader = new WbSpuLoader({
    json: async (url) => {
      if (url.includes('/detail?')) return { products: [product('123')] }
      const id = url.match(/\/(\d+)\/info\//)![1]!
      return id === '123' ? rawCard(id, 900, ['123', '124']) : undefined
    },
  })
  const [row] = await loader.load([listCard('123')], signal())
  assert.equal(row!.skuCount, 1)
  assert.equal(row!.missingSkuCount, 1)
  assert.deepEqual(decodeWbFormData(row!.formData).missing_sku_ids, ['124'])
})

test('WB card request failure skips one product and keeps concurrent and queued SPUs', async () => {
  const failure = new Error('WB 商品卡片请求失败；net::ERR_QUIC_PROTOCOL_ERROR')
  const failures: string[] = []
  const cards = Array.from({ length: 25 }, (_, i) => listCard(String(1001 + i)))
  const loader = new WbSpuLoader({ json: async (url, active) => {
    active.throwIfAborted()
    if (url.includes('/detail?')) return { products: cards.map(card => product(card.id)) }
    const id = url.match(/\/(\d+)\/info\//)![1]!
    if (id === '1001') throw failure
    return rawCard(id, Number(id), [id])
  } })
  const rows = await loader.load(cards, signal(), (card, error) => {
    assert.equal(error, failure)
    failures.push(card.id)
  })
  assert.deepEqual(failures, ['1001'])
  assert.deepEqual(rows.map(row => row.id), cards.slice(1).map(card => card.id))
})

test('WB failed color is recorded as missing while the remaining SPU SKUs are retained', async () => {
  const failures: string[] = []
  const loader = new WbSpuLoader({ json: async (url) => {
    if (url.includes('/detail?')) return { products: [product('123'), product('125')] }
    const id = url.match(/\/(\d+)\/info\//)![1]!
    if (id === '124') throw new Error('net::ERR_QUIC_PROTOCOL_ERROR')
    return rawCard(id)
  } })
  const [row] = await loader.load([listCard('123'), listCard('124')], signal(), card => failures.push(card.id))
  assert.deepEqual(failures, ['124'])
  assert.deepEqual(decodeWbFormData(row!.formData).goods_arr.map(sku => sku.goods_id), ['123', '125'])
  assert.deepEqual(decodeWbFormData(row!.formData).missing_sku_ids, ['124'])
})

test('WB failed detail batch falls back to individual requests and keeps successful SPUs', async () => {
  const failures: string[] = []
  const loader = new WbSpuLoader({ json: async (url) => {
    if (url.includes('/detail?')) {
      if (url.endsWith('nm=124')) return { products: [product('124')] }
      throw new Error('Failed to fetch')
    }
    const id = url.match(/\/(\d+)\/info\//)![1]!
    return rawCard(id, Number(id), [id])
  } })
  const rows = await loader.load([listCard('123'), listCard('124')], signal(), card => failures.push(card.id))
  assert.deepEqual(failures, ['123'])
  assert.deepEqual(rows.map(row => row.id), ['124'])
})

test('WB cancellation and session risk failures still terminate collection instead of skipping products', async () => {
  for (const stage of ['card', 'detail']) {
    for (const cancel of [false, true]) {
      const controller = new AbortController()
      const failure = cancel ? new Error('用户取消或窗口关闭') : new WbRiskError()
      const loader = new WbSpuLoader({ json: async (url) => {
        if (stage === 'detail' && !url.includes('/detail?')) return rawCard('123', 900, ['123'])
        if (cancel) controller.abort(failure)
        throw failure
      } })
      await assert.rejects(
        loader.load([listCard('123')], controller.signal, () => assert.fail('任务级错误不能标记为单品失败')),
        error => error === failure,
      )
    }
  }
})

test('WB malformed SPU data does not discard another valid SPU', async () => {
  const failures: string[] = []
  const loader = new WbSpuLoader({ json: async (url) => {
    if (url.includes('/detail?')) return { products: [product('123'), product('124')] }
    const id = url.match(/\/(\d+)\/info\//)![1]!
    const raw = rawCard(id, Number(id), [id])
    if (id === '123') raw.options = [null as any]
    return raw
  } })
  const rows = await loader.load([listCard('123'), listCard('124')], signal(), card => failures.push(card.id))
  assert.deepEqual(failures, ['123'])
  assert.deepEqual(rows.map(row => row.id), ['124'])
})

test('WB row price uses an available size and keeps kg/cm export units', async () => {
  const loader = new WbSpuLoader({
    json: async (url) => {
      if (!url.includes('/detail?')) return rawCard('123', 900, ['123'])
      const goods = product('123')
      goods.sizes.unshift({ name: 'S', origName: '38', price: { product: 100 }, stocks: [] })
      return { products: [goods] }
    },
  })
  const [row] = await loader.load([listCard('123')], signal())
  assert.equal(row!.price, 1299.5)
  assert.equal(row!.weight, 0.5)
  assert.equal(decodeWbFormData(row!.formData).goods_arr[0].sizes_table.length, 1)
})

test('WB parse progress and delivery deduplicate SPUs across pages with different representative SKUs', async () => {
  const loader = new WbSpuLoader({
    json: async (url) => {
      if (url.includes('/detail?')) return { products: [product('123'), product('124')] }
      const id = url.match(/\/(\d+)\/info\//)![1]!
      return rawCard(id, 900, ['123', '124'])
    },
  })
  const parse = new WbParseService(
    {
      getSellingData: async () => {
        throw new Error('OZON')
      },
      loadWbSpus: (cards, active) => loader.load(cards, active),
    },
    console,
  )
  const html = (id: string) =>
    `<article class="product-card"><a href="/catalog/${id}/detail.aspx"><img src="https://basket-01.wbcontent.net/vol0/part0/${id}/images/big/1.webp"></a><span class="price__lower-price">1299 ₽</span></article>`
  const received: string[] = []
  await parse.ozonListParser(html('123'), 'https://www.wildberries.ru', signal(), async (goods) => {
    received.push(goods.spuId)
  })
  await parse.ozonListParser(html('124'), 'https://www.wildberries.ru', signal(), async (goods) => {
    received.push(goods.spuId)
  })
  assert.equal(parse.getDataCount(), 1)
  assert.equal(parse.getListedDataCount(), 2)
  assert.deepEqual(received, ['900'])
  parse.destroy()
  loader.destroy()
})

test('simultaneous WB risk responses share one refresh and replay each exact request once', async () => {
  const entered = Promise.withResolvers<void>(),
    release = Promise.withResolvers<void>()
  let refreshes = 0,
    ready = false
  const urls: string[] = []
  const recovery = new WbRequestRecovery(
    {
      request: async (url) => {
        urls.push(url)
        return ready
          ? { status: 200, data: { products: [] } }
          : { status: 403, data: '<html>verification</html>' }
      },
      refresh: async () => {
        refreshes++
        entered.resolve()
        await release.promise
        ready = true
      },
    },
    { request: 100, refresh: 500, retry: 0 },
  )
  const a = recovery.json('https://www.wildberries.ru/request-a', signal(), (data) =>
    Array.isArray(data.products),
  )
  const b = recovery.json('https://www.wildberries.ru/request-b', signal(), (data) =>
    Array.isArray(data.products),
  )
  await entered.promise
  const c = recovery.json('https://www.wildberries.ru/request-c', signal(), (data) =>
    Array.isArray(data.products),
  )
  assert.equal(urls.includes('https://www.wildberries.ru/request-c'), false)
  release.resolve()
  await Promise.all([a, b, c])
  assert.equal(refreshes, 1)
  assert.equal(urls.filter((url) => url.endsWith('request-a')).length, 2)
  assert.equal(urls.filter((url) => url.endsWith('request-b')).length, 2)
  assert.equal(urls.filter((url) => url.endsWith('request-c')).length, 1)
  recovery.destroy()
})

test('cancelling one WB waiter preserves the shared refresh and another task', async () => {
  const entered = Promise.withResolvers<void>(),
    release = Promise.withResolvers<void>()
  let ready = false
  const recovery = new WbRequestRecovery(
    {
      request: async () => ({ status: ready ? 200 : 403, data: ready ? { products: [] } : null }),
      refresh: async () => {
        entered.resolve()
        await release.promise
        ready = true
      },
    },
    { request: 100, refresh: 500, retry: 0 },
  )
  const controller = new AbortController()
  const a = recovery.json('https://www.wildberries.ru/a', controller.signal, (data) =>
    Array.isArray(data?.products),
  )
  const rejected = assert.rejects(a, /cancel task/)
  await entered.promise
  const b = recovery.json('https://www.wildberries.ru/b', signal(), (data) =>
    Array.isArray(data?.products),
  )
  controller.abort(new Error('cancel task'))
  await rejected
  release.resolve()
  await b
  recovery.destroy()
})

test('200 HTML, missing products and 429 responses fail after one recovery without reporting an empty list', async () => {
  for (const response of [
    { status: 200, data: '<html>captcha</html>' },
    { status: 200, data: {} },
    { status: 429, data: null },
  ]) {
    let attempts = 0,
      refreshes = 0
    const recovery = new WbRequestRecovery(
      {
        request: async () => {
          attempts++
          return response
        },
        refresh: async () => {
          refreshes++
        },
      },
      { request: 100, refresh: 100, retry: 0 },
    )
    await assert.rejects(
      recovery.json('https://www.wildberries.ru/a', signal(), (data) =>
        Array.isArray(data?.products),
      ),
      WbRiskError,
    )
    assert.equal(attempts, 2)
    assert.equal(refreshes, 1)
    recovery.destroy()
  }
})

test('WB refresh timeout and shutdown abort underlying recovery work', async () => {
  let active: AbortSignal | undefined
  const recovery = new WbRequestRecovery(
    {
      request: async () => ({ status: 403, data: null }),
      refresh: async (signal) => {
        active = signal
        await new Promise(() => {})
      },
    },
    { request: 100, refresh: 15, retry: 0 },
  )
  await assert.rejects(
    recovery.json('https://www.wildberries.ru/a', signal(), () => false),
    WbRiskError,
  )
  assert.equal(active!.aborted, true)
  recovery.destroy()
})

test('WB refresh captures the SDK token response, preserves login cookies and restores fetch', async () => {
  const written: string[] = []
  const fetch = async () => ({
    clone: () => ({ json: async () => ({ secureToken: 'test-token' }) }),
  })
  const window: any = { fetch }
  window.ANTI_SDK_WB_1593654467 = {
    createToken: async () => {
      await window.fetch('https://www.wildberries.ru/__internal/antibot/api/v1/create-token')
    },
  }
  const document = {
    set cookie(value: string) {
      written.push(value)
    },
  }
  const result = await runInNewContext(`(async () => { ${WB_REFRESH_SCRIPT} })()`, {
    window,
    document,
    controller: new AbortController(),
    location: { href: 'https://www.wildberries.ru/', origin: 'https://www.wildberries.ru' },
    URL,
    setTimeout,
    clearTimeout,
  })
  assert.equal(result, true)
  assert.equal(window.fetch, fetch)
  assert.ok(written.every((cookie) => cookie.startsWith('x_wbaas_token=')))
  assert.ok(written.some((cookie) => cookie.startsWith('x_wbaas_token=test-token')))
})

test('cancelling SDK refresh immediately restores fetch even if the SDK never returns', async () => {
  const entered = Promise.withResolvers<void>()
  const fetch = async () => ({})
  const window: any = {
    fetch,
    ANTI_SDK_WB_1593654467: {
      createToken: () => {
        entered.resolve()
        return new Promise(() => {})
      },
    },
  }
  const controller = new AbortController()
  void runInNewContext(`(async () => { ${WB_REFRESH_SCRIPT} })()`, {
    window,
    document: { cookie: '' },
    controller,
    location: { href: 'https://www.wildberries.ru/', origin: 'https://www.wildberries.ru' },
    URL,
    setTimeout,
    clearTimeout,
  })
  await entered.promise
  assert.notEqual(window.fetch, fetch)
  controller.abort()
  assert.equal(window.fetch, fetch)
})
