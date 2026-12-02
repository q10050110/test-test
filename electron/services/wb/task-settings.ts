type PricingSettings = {
  pricingMode?: 'filter' | 'preset'
  basePriceType?: 'originSale' | 'followMin' | 'profitRange' | null
  profitMin?: number | null
  profitMax?: number | null
  targetProfitPercent?: number | null
  targetProfitPercentMax?: number | null
  myProfitPercent?: number | null
}

/** 服务端任务回填；兼容此前客户端保存的利润率字段。 */
export function wbPricingForForm(task: PricingSettings) {
  return {
    pricingMode:
      task.basePriceType === 'profitRange'
        ? ('filter' as const)
        : (task.pricingMode ??
          (task.myProfitPercent != null ? ('preset' as const) : ('filter' as const))),
    profitMin: (task.profitMin !== undefined ? task.profitMin : task.targetProfitPercent) ?? undefined,
    profitMax: (task.profitMax !== undefined ? task.profitMax : task.targetProfitPercentMax) ?? undefined,
  }
}

/** 切换定价模式时显式清空失效字段；0 是有效利润率。 */
export function wbPricingPayload(task: PricingSettings) {
  const values = wbPricingForForm(task)
  const filter = (task.pricingMode ?? values.pricingMode) === 'filter'
  return {
    basePriceType: filter ? ('profitRange' as const) : null,
    profitMin: filter ? (values.profitMin ?? null) : null,
    profitMax: filter ? (values.profitMax ?? null) : null,
    myProfitPercent: filter ? null : (task.myProfitPercent ?? null),
  }
}
