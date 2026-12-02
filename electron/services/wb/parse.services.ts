import * as cheerio from 'cheerio'
import { ParseService } from '../collection/parse.services.js'
import type {
  GoodsConsumer,
  GoodsBatchObserver,
  GoodsFailureObserver,
  SellerDataSource,
} from '../common/ozon-parse.services.js'
import { wbImagePrefix, type WbListCard, type WbExportRow } from './data.services.js'

type WbPageSource = SellerDataSource & {
  loadWbSpus?: (cards: WbListCard[], signal: AbortSignal) => Promise<WbExportRow[]>
}

const number = (text: string) => {
  const match = text
    .replace(/[\s\u00a0\u202f]/g, '')
    .replace(',', '.')
    .match(/\d+(?:\.\d+)?/)
  return match ? Number(match[0]) : undefined
}
const url = (value: string, domain: string) => {
  try {
    return new URL(value, domain)
  } catch {
    return undefined
  }
}

/** 只解析列表卡片，避免把推荐、导航链接或商品页当成列表数据。 */
export function parseWbCards(html: string, domain: string) {
  const $ = cheerio.load(html),
    goods = new Map<string, any>()
  $('.product-card, .main-page__product, [data-nm-id]').each((_index, element) => {
    const card = $(element)
    const href = card.find('a[href*="/catalog/"][href*="/detail.aspx"]').first().attr('href')
    if (!href) return
    const link = url(href, domain)
    if (
      !link ||
      link.protocol !== 'https:' ||
      !/^(www\.)?wildberries\.(ru|cn)$/.test(link.hostname)
    )
      return
    const id = link.pathname.match(/^\/catalog\/(\d+)\/detail\.aspx$/i)?.[1]
    if (!id || goods.has(id)) return
    const price = number(
      card
        .find(
          '.price__lower-price, .lower-price, .price__wrap ins, [class*="currentPrice--"], [class*="finalPrice--"]',
        )
        .first()
        .text(),
    )
    const img = card.find('img').first()
    const sources = card
      .find('img')
      .toArray()
      .map((element) => $(element).attr('src') || $(element).attr('data-src') || '')
    const src =
      sources.find((source) => source.includes('/images/')) ||
      sources.find((source) => source && !source.startsWith('data:')) ||
      `${wbImagePrefix(id)}images/big/1.webp`
    const cover = url(src, domain)
    if (!cover || cover.protocol !== 'https:') return
    const brand = card.find('.product-card__brand, [class*="productBrand--"]').first().text().trim()
    goods.set(id, {
      id,
      platform: 'WB',
      url: link.href,
      image: cover.href,
      name:
        card
          .find('.product-card__name, [class*="productName--"]')
          .first()
          .text()
          .replace(/^\s*\/\s*/, '')
          .trim() ||
        img.attr('alt') ||
        '',
      brand: /^(без бренда|no brand)$/i.test(brand) ? '' : brand,
      price,
      rating: number(
        card
          .find('.address-rate-mini, .product-card__rating, [class*="ratingCount--"]')
          .first()
          .text(),
      ),
      ratingCount: number(card.find('.product-card__count, [class*="count--"]').first().text()),
    })
  })
  return [...goods.values()]
}

export class WbParseService extends ParseService {
  constructor(
    private readonly source: WbPageSource,
    logger: Pick<Console, 'error'>,
    private readonly sourceServices: readonly string[] = [],
  ) {
    super(source, logger)
  }
  private readonly discovered = new Set<string>()
  private readonly seenCards = new Set<string>()
  private readonly delivered = new Set<string>()
  private readonly inFlight = new Set<string>()
  private readonly wbLifetime = new AbortController()

  override async ozonListParser(
    html: string | undefined,
    domain: string,
    signal?: AbortSignal,
    onGoods?: GoodsConsumer,
    onBatch?: GoodsBatchObserver,
    _onFailure?: GoodsFailureObserver,
  ) {
    const active = signal
      ? AbortSignal.any([signal, this.wbLifetime.signal])
      : this.wbLifetime.signal
    active.throwIfAborted()
    const cards = parseWbCards(html ?? '', domain).filter((item) => !this.seenCards.has(item.id))
    if (!cards.length) return []
    if (!this.source.loadWbSpus) throw new Error('WB SPU 详情服务未配置')
    const rows = await this.source.loadWbSpus(cards, active)
    active.throwIfAborted()
    const batch = new Set<string>()
    const goods = rows.filter((row) => {
      if (
        !row.spuId ||
        batch.has(row.spuId) ||
        this.delivered.has(row.spuId) ||
        this.inFlight.has(row.spuId)
      )
        return false
      batch.add(row.spuId)
      return true
    })
    for (const item of goods) {
      this.discovered.add(item.spuId)
      this.inFlight.add(item.spuId)
    }
    try {
      if (goods.length) onBatch?.(goods)
      for (const item of goods) {
        active.throwIfAborted()
        await onGoods?.(item, active)
        active.throwIfAborted()
        this.delivered.add(item.spuId)
      }
      for (const card of cards) this.seenCards.add(card.id)
      return goods
    } finally {
      for (const item of goods) this.inFlight.delete(item.spuId)
    }
  }

  override getDataCount() {
    return this.discovered.size
  }
  override async '1688Parse'(html: any) {
    const $ = cheerio.load(html)
    const services: Record<string, RegExp> = {
      dropshipping: /(?:一件|1件)代发/,
      freeShippingDropshipping: /(?:一件|1件)代发包邮/,
      freeShipping: /包邮/,
      freeReturn: /退货包运费/,
    }
    $('.offerListLayoutWrapper--qlAH8LJK')
      .children('div')
      .each((_index, element) => {
        const text = $(element).text().replace(/\s/g, '')
        if (!this.sourceServices.every((service) => services[service]?.test(text)))
          $(element).remove()
      })
    const result = await super['1688Parse']($.html())
    if (
      !/^https:\/\/detail\.1688\.com\/offer\/\d+\.html$/.test(result.link1688 ?? '') ||
      !(Number(result.sourcePrice) > 0)
    )
      throw new Error('未找到符合条件的1688货源')
    return result
  }
  override destroy() {
    this.wbLifetime.abort(new Error('WB 解析服务已释放'))
    this.discovered.clear()
    this.seenCards.clear()
    this.delivered.clear()
    this.inFlight.clear()
    super.destroy()
  }
}
