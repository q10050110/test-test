import { deflateSync, inflateSync } from 'node:zlib'
import { mapConcurrent } from '../common/concurrent-map.services.js'
import { TaskCancelledError } from '../common/task-scope.services.js'
import { WbRiskError } from './request-recovery.services.js'

export interface WbListCard {
  id: string
  url: string
  image: string
  name?: string
  brand?: string
  price?: number
  rating?: number
  ratingCount?: number
}
export interface WbExportRow extends WbListCard {
  spuId: string
  category?: string
  nameZh?: string
  weight?: number
  length?: number
  width?: number
  height?: number
  sales?: number
  gmv?: number
  salesDynamics?: number
  skuCount: number
  missingSkuCount: number
  formData: WbCollectedData | string
}
export interface WbCollectedData {
  collect_type: 'WB'
  collect_url: string
  currency_code: 'RUB'
  imt_id: string
  goods_arr: any[]
  missing_sku_ids?: string[]
}
export const encodeWbFormData = (data: WbCollectedData) =>
  deflateSync(JSON.stringify(data)).toString('base64')
// 兼容旧版本的本地结果；新采集直接使用对象，不再压缩。
export const decodeWbFormData = (data: string | WbCollectedData): WbCollectedData =>
  typeof data === 'string' ? JSON.parse(inflateSync(Buffer.from(data, 'base64')).toString('utf8')) : data
export function wbUploadSkus(row: WbExportRow) {
  const payload = decodeWbFormData(row.formData)
  if (
    !payload || payload.collect_type !== 'WB' ||
    String(payload.imt_id) !== String(row.spuId) ||
    !Array.isArray(payload.goods_arr) ||
    !payload.goods_arr.length
  )
    throw new Error('WB SPU 缺少有效的 SKU 明细，无法上架')
  return payload.goods_arr
}
export const wbNumber = (value: unknown) => {
  const match = String(value ?? '')
    .replace(/\s/g, '')
    .match(/^[+-]?\d+(?:[.,]\d+)?/)
  return match ? Number(match[0]!.replace(',', '.')) : undefined
}

/** 与 chrome-v3 的 WB 导出表格 getImgHost 保持相同分片规则。 */
export function wbImagePrefix(id: string) {
  const vol = Math.floor(Number(id) / 100000)
  const limits = [
    143, 287, 431, 719, 1007, 1061, 1115, 1169, 1313, 1601, 1655, 1919, 2045, 2189, 2405, 2621,
    2837, 3053, 3269, 3485, 3701, 3917, 4133, 4349, 4565, 4877, 5189, 5501, 5813, 6125, 6437, 6749,
    7061, 7373, 7685, 7997, 8309, 8741, 9173, 9605, 10373, 11141, 11909, 12677, 13445, 14213, 14981,
    15749, 16517, 17285, 18053, 18821, 19589, 20357, 21125, 21893, 22661, 23429, 24197, 24965,
    25733, 26501, 27269, 28037, 28805,
  ]
  const index = limits.findIndex((limit) => vol <= limit)
  const basket = String(index < 0 ? 66 : index + 1).padStart(2, '0')
  return `https://basket-${basket}.wbcontent.net/vol${vol}/part${Math.floor(Number(id) / 1000)}/${id}/`
}
export function wbSkuUrl(ids: string[]) {
  return `https://www.wildberries.ru/__internal/u-card/cards/v4/detail?appType=1&curr=rub&dest=1259570991&spp=30&hide_vflags=4294967296&mtype=257&ab_testing=false&lang=ru&nm=${ids.join(';')}`
}
export interface WbDataSource {
  json(url: string, signal: AbortSignal, valid: (data: any) => boolean): Promise<any>
}
export type WbGoodsFailureObserver = (card: WbListCard, error: unknown) => void

/** 一行一个 SPU；颜色递归展开，同 SPU、有库存且有价格的 SKU 写入 goods_arr。 */
export class WbSpuLoader {
  private readonly cards = new Map<
    string,
    Promise<{ card: WbListCard; raw: any; prefix: string } | undefined>
  >()
  constructor(private readonly source: WbDataSource) { }

  private card(card: WbListCard, signal: AbortSignal) {
    const cached = this.cards.get(card.id)
    if (cached) return cached
    const pending = (async () => {
      const prefix = wbImagePrefix(card.id)
      const raw = await this.source.json(
        `${prefix}info/ru/card.json`,
        signal,
        (value) => String(value?.nm_id) === card.id && Number(value?.imt_id) > 0,
      )
      signal.throwIfAborted()
      if (raw && String(raw.nm_id) === card.id && Number(raw.imt_id) > 0)
        return { card, raw, prefix }
      return undefined
    })()
    this.cards.set(card.id, pending)
    void pending.then(
      (value) => {
        if (!value) this.cards.delete(card.id)
      },
      () => this.cards.delete(card.id),
    )
    return pending
  }

  async load(
    cards: WbListCard[],
    signal: AbortSignal,
    onFailure?: WbGoodsFailureObserver,
  ): Promise<WbExportRow[]> {
    const failed = new Set<string>()
    const reportFailure = (card: WbListCard, error: unknown, active = signal) => {
      active.throwIfAborted()
      if (error instanceof WbRiskError || error instanceof TaskCancelledError) throw error
      if (failed.has(card.id)) return
      failed.add(card.id)
      onFailure?.(card, error)
    }
    const loadCard = async (card: WbListCard, active: AbortSignal) => {
      if (failed.has(card.id)) return undefined
      try {
        return await this.card(card, active)
      } catch (error) {
        reportFailure(card, error, active)
        return undefined
      }
    }
    const listed = await mapConcurrent(
      cards,
      20,
      (card, _i, active) => loadCard(card, active),
      signal,
    )
    const groups = new Map<
      string,
      {
        representative: NonNullable<(typeof listed)[number]>
        ids: Set<string>
        entries: Map<string, NonNullable<(typeof listed)[number]>>
        missing: Set<string>
      }
    >()
    for (const entry of listed) {
      if (!entry) continue
      const spuId = String(entry.raw.imt_id)
      let group = groups.get(spuId)
      if (!group) {
        group = { representative: entry, ids: new Set(), entries: new Map(), missing: new Set() }
        groups.set(spuId, group)
      }
      group.ids.add(entry.card.id)
      group.entries.set(entry.card.id, entry)
    }
    for (const [spuId, group] of groups) {
      // 集合同时去重与断环；从每个成功解析的颜色继续扩展。
      const expanded = new Set<string>()
      while (true) {
        signal.throwIfAborted()
        for (const [id, entry] of group.entries) {
          if (expanded.has(id)) continue
          expanded.add(id)
          for (const color of Array.isArray(entry.raw.colors) ? entry.raw.colors : [])
            if (/^\d+$/.test(String(color))) group.ids.add(String(color))
        }
        const pending = [...group.ids].filter(
          (id) => !group.entries.has(id) && !group.missing.has(id),
        )
        if (!pending.length) break
        const loaded = await mapConcurrent(
          pending,
          20,
          (id, _i, active) =>
            loadCard(
              { id, url: `https://www.wildberries.ru/catalog/${id}/detail.aspx`, image: '' },
              active,
            ),
          signal,
        )
        loaded.forEach((entry, index) => {
          const id = pending[index]!
          if (!entry) group.missing.add(id)
          else if (String(entry.raw.imt_id) === spuId) group.entries.set(id, entry)
          else group.ids.delete(id)
        })
      }
    }
    const ids = [...new Set([...groups.values()].flatMap((group) => [...group.entries.keys()]))]
    const products = new Map<string, any>()
    for (let offset = 0; offset < ids.length; offset += 1000) {
      const batch = ids.slice(offset, offset + 1000)
      const request = (ids: string[], active: AbortSignal) =>
        this.source.json(wbSkuUrl(ids), active, (value) => Array.isArray(value?.products))
      let responses: any[]
      try {
        responses = [await request(batch, signal)]
      } catch (error) {
        signal.throwIfAborted()
        if (error instanceof WbRiskError || error instanceof TaskCancelledError) throw error
        // 批量详情失败后逐个获取，避免一个异常 SKU 影响其他 SPU。
        responses = await mapConcurrent(batch, 20, async (id, _i, active) => {
          try {
            if (batch.length === 1) throw error
            return await request([id], active)
          } catch (itemError) {
            reportFailure(
              { id, url: `https://www.wildberries.ru/catalog/${id}/detail.aspx`, image: '' },
              itemError,
              active,
            )
            return undefined
          }
        }, signal)
      }
      for (const data of responses)
        for (const product of data?.products ?? []) products.set(String(product.id), product)
    }
    const rows: WbExportRow[] = []
    for (const [spuId, group] of groups) {
      signal.throwIfAborted()
      try {
        const skus = new Map<string, any>()
        for (const id of group.ids) {
          const entry = group.entries.get(id),
            product = products.get(id)
          if (!entry || !product) {
            group.missing.add(id)
            continue
          }
          const sizes = (Array.isArray(product.sizes) ? product.sizes : []).filter(
            (size: any) =>
              Number(size?.price?.product) > 0 &&
              size.stocks?.some((stock: any) => Number(stock.qty) > 0),
          )
          if (!sizes.length) continue
          const { raw, card, prefix } = entry
          const options = (Array.isArray(raw.options) ? raw.options : []).filter(
            (item: any) => item.name !== 'weight',
          )
          const weight =
            wbNumber(options.find((item: any) => item.name === 'Вес с упаковкой (кг)')?.value) ??
            wbNumber(product.weight)
          if (weight != null) options.push({ charc_type: 4, value: weight, name: 'weight' })
          const dimensions = Object.fromEntries(
            [
              ['length', 'Длина упаковки'],
              ['width', 'Ширина упаковки'],
              ['height', 'Высота упаковки'],
            ].map(([key, name]) => [
              key,
              wbNumber(options.find((item: any) => item.name === name)?.value),
            ]),
          )
          const price = Number(sizes[0].price.product) / 100
          const images = Array.from(
            { length: Number(raw.media?.photo_count || product.pics || 0) },
            (_v, i) => `${prefix}images/big/${i + 1}.webp`,
          )
          const sizeNames = new Map<string, any>()
          for (const size of sizes)
            sizeNames.set(size.name ?? '', {
              wbSize: size.name ?? '',
              techSize: size.origName ?? '0',
              price: `${Number(size.price.product) / 100} ₽`,
            })
          skus.set(id, {
            goods_id: raw.imt_id,
            nm_id: raw.nm_id,
            imt_id: raw.imt_id,
            subject_id: raw.data?.subject_id,
            subject_root_id: raw.data?.subject_root_id,
            name: raw.imt_name || product.name || card.name,
            description: raw.description,
            brand_name: raw.selling?.brand_name || product.brand || card.brand,
            images: images.length ? images : card.image ? [card.image] : [],
            colors: raw.colors,
            options,
            sizes_table: [...sizeNames.values()],
            price,
            origin_price: price,
            new_origin_price: price,
            dimensions,
            weight,
            goods_source_url: card.url,
            ...(raw.media?.has_video
              ? {
                video: `https://videonme-basket-${String(Math.floor((Number(id) % 144) / 12) + 1).padStart(2, '0')}.wbbasket.ru/vol${Number(id) % 144}/part${Math.floor(Number(id) / 10000)}/${id}/mp4/360p/1.mp4`,
              }
              : {}),
          })
        }
        if (!skus.size) continue
        const { card, raw } = group.representative
        const representative = skus.get(card.id) ?? skus.values().next().value!
        const product = products.get(card.id)
        const listingSize =
          product?.sizes?.find(
            (size: any) =>
              Number(size?.price?.product) > 0 &&
              size.stocks?.some((stock: any) => Number(stock.qty) > 0),
          ) ?? product?.sizes?.find((size: any) => Number(size?.price?.product) > 0)
        const goods_arr = [...skus.values()].map((sku) => ({
          ...sku,
          colors: (Array.isArray(sku.colors) ? sku.colors : []).filter((id: any) =>
            skus.has(String(id)),
          ),
        }))
        const missing_sku_ids = [...group.missing]
        rows.push({
          ...card,
          spuId,
          category: raw.subj_name,
          name: raw.imt_name || card.name,
          image: representative.images[0] || card.image,
          brand: raw.selling?.brand_name || card.brand,
          price: Number(listingSize?.price?.product) / 100 || representative.price,
          rating: wbNumber(product?.reviewRating) ?? card.rating,
          ratingCount: wbNumber(product?.feedbacks) ?? card.ratingCount,
          weight: representative.weight,
          ...representative.dimensions,
          skuCount: goods_arr.length,
          missingSkuCount: missing_sku_ids.length,
          formData: {
            collect_type: 'WB',
            collect_url: card.url,
            currency_code: 'RUB',
            imt_id: spuId,
            goods_arr,
            ...(missing_sku_ids.length ? { missing_sku_ids } : {}),
          },
        })
      } catch (error) {
        reportFailure(group.representative.card, error)
      }
    }
    return rows
  }
  destroy() {
    this.cards.clear()
  }
}
