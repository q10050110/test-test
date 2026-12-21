import { randomUUID } from 'node:crypto'

export interface WbAttribute {
  name: string
  charcID: string | number
  charcType?: number
  charc_type?: number
}
const dimensions = new Set(['Длина упаковки', 'Ширина упаковки', 'Высота упаковки'])
const known = (value: unknown) => value != null && value !== ''
const same = (values: unknown[]) =>
  values.every((value) => JSON.stringify(value) === JSON.stringify(values[0]))

/** 对齐插件 dataFormatToApi：公共属性归 formData，差异属性按 charcID 归各 SKU。 */
export function formatWbCollection(
  rawSkus: any[],
  attributes: WbAttribute[],
  context: Record<string, any>,
) {
  if (!rawSkus.length || rawSkus.some((sku) => !Array.isArray(sku.sizes_table)))
    throw new Error('WB SKU 缺少完整尺码数据，无法保存')
  const source = structuredClone(rawSkus)
  const first = source[0]
  const formData: Record<string, any> = {
    imtID: first.imt_id,
    subject_id: [first.subject_root_id, first.subject_id],
  }
  if (known(first.brand_name)) formData.brand_name = first.brand_name
  const commonName = same(source.map((sku) => sku.name))
  const commonDescription = same(source.map((sku) => sku.description))
  if (commonName && known(first.name)) formData.name = first.name
  if (commonDescription && known(first.description)) formData.description = first.description
  const commonDimensions = ['length', 'width', 'height'].every((key) =>
    same(source.map((sku) => sku.dimensions?.[key])),
  )
  if (commonDimensions) {
    for (const key of ['length', 'width', 'height'])
      if (known(first.dimensions?.[key])) formData[key] = first.dimensions[key]
  }
  const dictionary = new Map(attributes.map((attr) => [attr.name, attr]))
  const mapped = source.map((sku) => {
    const result: Record<string, any> = {}
    for (const option of Array.isArray(sku.options) ? sku.options : []) {
      if (dimensions.has(option.name) || option.name === 'weight') continue
      const attribute = dictionary.get(option.name)
      if (!attribute || !known(attribute.charcID) || !known(option.value)) continue
      if (Number(option.charc_type ?? attribute.charcType ?? attribute.charc_type) === 4) {
        const text = String(option.value)
          .replace(',', '.')
          .replace(/[^\d.+-]/g, '')
        const value = Number(text)
        if (text && Number.isFinite(value)) result[attribute.charcID] = value
      } else {
        result[attribute.charcID] = Array.isArray(option.value)
          ? [...option.value]
          : String(option.value).split(';')
      }
    }
    return result
  })
  for (const id of new Set(mapped.flatMap((attrs) => Object.keys(attrs)))) {
    if (
      mapped.every((attrs) => Object.hasOwn(attrs, id)) &&
      same(mapped.map((attrs) => attrs[id]))
    ) {
      formData[id] = mapped[0]![id]
      for (const attrs of mapped) delete attrs[id]
    }
  }
  const skus = source.map((sku, index) => {
    // 只移走按采集格式拆分/上移的字段；保留 filter2 返回的全部业务计算字段，
    // 以及 options/dimensions 等原始上架信息，避免固定字段列表丢失逐 SKU 售价和利润。
    const { images: _images, name: _name, description: _description, ...fields } = sku
    const images = Array.isArray(sku.images) ? sku.images : []
    const result: Record<string, any> = {
      ...fields,
      ...mapped[index],
      primary_image: images[0],
      images: images.slice(1),
      goods_id: String(sku.goods_id),
      sizes_table: sku.sizes_table,
      nmID: sku.nm_id,
      weight: sku.weight,
      origin_price: sku.sizes_table[0]?.price ?? '0 ₽',
      create_sku_id: sku.create_sku_id || randomUUID().replace(/-/g, ''),
    }
    if (sku.video) result.video = sku.video
    if (!commonName && known(sku.name)) result.name = sku.name
    if (!commonDescription && known(sku.description)) result.description = sku.description
    // ERP 的 SKU 行直接以 cm 显示，公共尺寸上移后也必须保留逐 SKU 的厘米值。
    // 不能继承 filter2 可能回传的毫米字段，或让后端回退到 SPU 外层的毫米值。
    for (const key of ['length', 'width', 'height']) {
      if (known(sku.dimensions?.[key])) result[key] = sku.dimensions[key]
      else delete result[key]
    }
    return result
  })
  const name = commonName ? (first.name ?? null) : null
  return {
    images: [],
    goods_source_url: context['1688link'] ?? context.goods_source_url ?? null,
    goods_source_remark: context.sourceRemark ?? context.goods_source_remark ?? null,
    goods_purchase_cost: context.sourcePrice ?? context.goods_purchase_cost ?? null,
    goods_id: String(first.goods_id),
    skus,
    collect_type: 'WB',
    collect_url: context.url ?? context.collect_url,
    name,
    formData,
    origin_data: structuredClone({ skus, name, formData, des: null }),
    des: null,
    up_price: context.up_price ?? null,
    spb_site: 'WB',
  }
}
