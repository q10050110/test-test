import type { formatWbCollection } from './collection-format.services.js'

const present = (value: unknown) =>
  value != null && value !== '' && (!Array.isArray(value) || value.length > 0)
const first = (...values: any[]) => values.find(present)
const scale = (value: unknown, factor: number) => {
  if (!present(value)) return undefined
  const number = Number(value)
  return Number.isFinite(number) ? Number((number * factor).toFixed(6)) : undefined
}

/** 保存时合并插件采集格式和选品字段；ERP 包装用 mm/g，SKU 和公共属性用 cm/kg。 */
export function toWbPickRecord(
  goods: Record<string, any>,
  collected?: ReturnType<typeof formatWbCollection>,
) {
  const record: Record<string, any> = {
    ...goods,
    platform: 'WB',
    link: first(goods.link, goods.url),
    cover: first(goods.cover, goods.image),
    cover3: first(goods.cover3, goods.image, goods.cover),
    nameLabel: first(goods.nameLabel, goods.name),
    chineseName: first(goods.chineseName, goods.nameZh),
    category3: first(goods.category3, goods.category),
    sku: first(goods.sku, goods.id),
    reviewCountLabel: first(goods.reviewCountLabel, goods.ratingCount),
    length: scale(goods.length, 10),
    width: scale(goods.width, 10),
    height: scale(goods.height, 10),
    weight: scale(goods.weight, 1000),
    ...collected,
  }
  delete record.compressSkus
  delete record.is_compress
  return record
}
