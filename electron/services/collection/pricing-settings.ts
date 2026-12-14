type PricingSettings = {
  pricingMode?: 'filter' | 'preset'
  basePriceType?: 'originSale' | 'followMin' | 'profitRange' | null
  profitMin?: number | null
  profitMax?: number | null
  targetProfitPercent?: number | null
  targetProfitPercentMax?: number | null
  myProfitPercent?: number | null
}

/** 回填统一利润率模式；旧任务只迁移利润率，不再使用版本和调价设置。 */
export function pricingForForm(task: PricingSettings) {
  return {
    pricingMode:
      task.basePriceType === 'profitRange'
        ? ('filter' as const)
        : (task.pricingMode ??
          (task.myProfitPercent != null ? ('preset' as const) : ('filter' as const))),
    profitMin:
      (task.profitMin !== undefined ? task.profitMin : task.targetProfitPercent) ?? undefined,
    profitMax:
      (task.profitMax !== undefined ? task.profitMax : task.targetProfitPercentMax) ?? undefined,
  }
}

export function pricingPayload(task: PricingSettings) {
  const values = pricingForForm(task)
  const filter = (task.pricingMode ?? values.pricingMode) === 'filter'
  return {
    basePriceType: filter ? ('profitRange' as const) : null,
    profitMin: filter ? (values.profitMin ?? null) : null,
    profitMax: filter ? (values.profitMax ?? null) : null,
    myProfitPercent: filter ? null : (task.myProfitPercent ?? null),
  }
}

export function matchesProfitRange(value: unknown, task: PricingSettings) {
  const pricing = pricingForForm(task)
  if (pricing.pricingMode !== 'filter' || (pricing.profitMin == null && pricing.profitMax == null))
    return true
  if (value == null || value === '') return false
  const number = Number(value)
  return (
    Number.isFinite(number) &&
    (pricing.profitMin == null || number >= pricing.profitMin) &&
    (pricing.profitMax == null || number <= pricing.profitMax)
  )
}
