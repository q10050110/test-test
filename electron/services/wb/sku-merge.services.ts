// goods_id 可为 SPU 的 imt_id；颜色 SKU 身份必须优先使用 WB 原生 nm_id。
export const wbSkuId = (sku: any) => String(sku?.nm_id ?? sku?.nmID ?? sku?.goods_id ?? sku?.id ?? '')

/** 将 filter2 的逐 SKU 计算结果按 ID 合入采集明细，不依赖响应顺序。 */
export function mergeWbFilteredSkus(rawSkus: any[], filteredSkus: unknown) {
  if (!Array.isArray(filteredSkus)) return rawSkus
  const ids = new Set(rawSkus.map(wbSkuId))
  const updates = new Map<string, any>()
  for (const sku of filteredSkus) {
    const id = wbSkuId(sku)
    if (!id || !ids.has(id)) throw new Error(`WB 筛选结果包含未采集的 SKU：${id || '缺少ID'}`)
    if (updates.has(id)) throw new Error(`WB 筛选结果包含重复 SKU：${id}`)
    updates.set(id, sku)
  }
  return rawSkus.map((raw) => {
    const filtered = updates.get(wbSkuId(raw))
    const merged = { ...raw, ...filtered }
    // 接口未回传原始上架属性时保留采集值，业务计算字段的 0/null/false 原样保留。
    for (const key of ['options', 'images', 'sizes_table', 'dimensions'])
      if (merged[key] == null && raw[key] != null) merged[key] = raw[key]
    // 包装以 WB 原始 cm/kg 为准，通用接口的 mm/g 不能覆盖原生上架数据。
    if (raw.dimensions != null) merged.dimensions = { ...raw.dimensions }
    if (raw.weight != null) merged.weight = raw.weight
    return merged
  })
}
