export type PricingSettings = {
  platform?: 'OZON' | 'WB'
  pricingMode?: 'price' | 'filter' | 'preset'
  basePriceType?: 'originSale' | 'followMin' | 'profitRange' | null
  profitMin?: number | null
  profitMax?: number | null
  targetProfitPercent?: number | null
  targetProfitPercentMax?: number | null
  myProfitPercent?: number | null
  rejustType?: 'precent' | 'fixed'
  rejustValue?: number | null
  upMode?: 1 | 2
}

/** 保留历史筛选任务的运行方式；售价模式沿用新版定价的调整字段。 */
export function pricingForForm(task: PricingSettings) {
  if (
    task.pricingMode === 'price' ||
    (!task.pricingMode &&
      task.basePriceType !== 'profitRange' &&
      (task.upMode === 2 || (task.myProfitPercent == null && task.rejustType)))
  ) {
    return {
      pricingMode: 'price' as const,
      basePriceType:
        task.platform !== 'WB' && task.basePriceType === 'followMin'
          ? ('followMin' as const)
          : ('originSale' as const),
      rejustType: task.rejustType ?? 'fixed',
      rejustValue: task.rejustValue ?? undefined,
      profitMin: undefined,
      profitMax: undefined,
    }
  }
  return {
    pricingMode:
      task.pricingMode ??
      (task.basePriceType === 'profitRange'
        ? ('filter' as const)
        : task.myProfitPercent != null
          ? ('preset' as const)
          : ('filter' as const)),
    profitMin:
      (task.profitMin !== undefined ? task.profitMin : task.targetProfitPercent) ?? undefined,
    profitMax:
      (task.profitMax !== undefined ? task.profitMax : task.targetProfitPercentMax) ?? undefined,
  }
}

/** 编辑时使用当前的两种定价选项；历史利润率区间不作为新表单选项。 */
export function pricingForDialog(task: PricingSettings) {
  const values = pricingForForm(task)
  if (values.pricingMode !== 'filter') return values
  return pricingForForm({
    ...task,
    pricingMode: 'price',
    basePriceType: 'originSale',
    rejustType: 'fixed',
    rejustValue: undefined,
  })
}

export function pricingPayload(task: PricingSettings) {
  const values = pricingForForm(task)
  if (values.pricingMode === 'price') {
    return {
      basePriceType: values.basePriceType,
      rejustType: values.rejustType,
      rejustValue: values.rejustValue ?? 0,
      profitMin: null,
      profitMax: null,
      myProfitPercent: null,
    }
  }
  const filter = (task.pricingMode ?? values.pricingMode) === 'filter'
  return {
    basePriceType: filter ? ('profitRange' as const) : null,
    profitMin: filter ? (values.profitMin ?? null) : null,
    profitMax: filter ? (values.profitMax ?? null) : null,
    myProfitPercent: filter ? null : (task.myProfitPercent ?? null),
  }
}

export function adjustedSalePrice(
  price: number,
  task: Pick<PricingSettings, 'rejustType' | 'rejustValue'>,
) {
  const value = task.rejustValue ?? 0
  return (
    Math.round((task.rejustType === 'precent' ? price * (1 + value / 100) : price + value) * 100) /
    100
  )
}

export function matchesProfitRange(value: unknown, task: PricingSettings) {
  const pricing = pricingForForm(task)
  if (pricing.pricingMode !== 'filter' || (pricing.profitMin == null && pricing.profitMax == null))
    return true
  if ((typeof value !== 'number' && typeof value !== 'string') || String(value).trim() === '')
    return false
  const number = Number(value)
  return (
    Number.isFinite(number) &&
    (pricing.profitMin == null || number >= pricing.profitMin) &&
    (pricing.profitMax == null || number <= pricing.profitMax)
  )
}
