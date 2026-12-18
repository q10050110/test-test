import type { Task } from '../collection/type.js'
import { matchesProfitRange } from '../collection/pricing-settings.js'
import { wbSkuId } from './sku-merge.services.js'

/** 列表阶段只筛选已知字段，包装条件在详情补齐后严格校验。 */
export function filterWbGoods(data: any[], task: Task, detail: boolean) {
  const ranges = [
    ['price', task.salePriceMin, task.salePriceMax],
    ['rating', task.ratingMin, task.ratingMax],
    ['ratingCount', task.numberOfCommentsMin, task.numberOfCommentsMax],
    ...(detail
      ? [
          ['weight', task.weightRangeMin, task.weightRangeMax],
          ['length', task.packageLengthMin, task.packageLengthMax],
          ['width', task.packageWidthMin, task.packageWidthMax],
          ['height', task.packageHeightMin, task.packageHeightMax],
        ]
      : []),
  ] as [string, number | undefined, number | undefined][]
  return data.filter((item) => {
    if (item.skuCount != null && item.skuCount < 1) return false
    if (detail) {
      // 列表代表 SKU 决定整个 SPU 是否保留，不能用其他颜色或外层汇总利润替代。
      const profit = Array.isArray(item.skus)
        ? item.skus.find((sku: any) => wbSkuId(sku) === String(item.id))?.myActualProfitPercent
        : item.myActualProfitPercent
      if (!matchesProfitRange(profit, task)) return false
    }
    const rawBrand = String(item.brand ?? '').trim()
    const brand = /^(без бренда|no brand)$/i.test(rawBrand) ? '' : rawBrand
    if ((task.brandType === '0' && !brand) || (task.brandType === '1' && !!brand)) return false
    return ranges.every(([key, min, max]) => {
      if (min == null && max == null) return true
      if (item[key] == null || item[key] === '') return false
      const value = Number(item[key])
      return (
        Number.isFinite(value) && (min == null || value >= min) && (max == null || value <= max)
      )
    })
  })
}
