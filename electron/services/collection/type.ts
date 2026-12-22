export type TaskStatus = 'noExecuted' | 'pending' | 'running' | 'completed' | 'failed' | 'cancelled'

/** 本地生命周期阶段，不作为服务端 taskStatus 提交。 */
export type CollectionPhase =
  | 'idle'
  | 'initializing'
  | 'collecting'
  | 'draining'
  | 'expanding'
  | 'drainingExpansion'
  | 'uploading'
  | 'stopping'
  | 'cleaning'
  | 'completed'
  | 'failed'
  | 'cancelled'

export interface Task {
  platform?: 'OZON' | 'WB'
  /** price 按售价调整，preset 按利润率定价；filter 仅兼容历史筛选任务。 */
  pricingMode?: 'price' | 'filter' | 'preset'
  targetProfitPercentMax?: number
  profitMin?: number
  profitMax?: number
  sourceServices?: string[]
  sourceService?: string[] | string | null
  _id: string
  taskStatus: TaskStatus
  phase?: CollectionPhase
  verification?: { phase: 'waiting' | 'verifying' | 'retrying' | 'ready' | 'failed'; attempt?: number; reason?: 'wb-page'; retryAfterSeconds?: number }
  isUseAutoUpGoods?: boolean
  upDataConfigId?: string
  warehouse_id?: string | number
  stock?: number
  client_id?: string
  progress: any
  createTime: string
  updateTime: string
  lastRunningTime?: string
  taskName: string
  targetUrl: string
  myProfitPercent?: number
  internalExpress?: string
  rubExpressPrice?: number
  elsePercent?: number
  sourceType: '0' | '1' | '2'
  targetCount?: number
  targetProfitPercent: number
  brandType?: string
  soldCountMin?: number
  soldCountMax?: number
  gmvSumMin?: number
  gmvSumMax?: number
  salePriceMin?: number
  salePriceMax?: number
  weightMin?: number
  weightMax?: number
  upGoodsTimeMin?: number
  upGoodsTimeMax?: number
  monthDynamicsMin?: number
  monthDynamicsMax?: number
  adFeeMin?: number
  adFeeMax?: number
  promotionDayMin?: number
  promotionDayMax?: number
  promotionDiscountMin?: number
  promotionDiscountMax?: number
  promotionDynamicsMin?: number
  promotionDynamicsMax?: number
  promoteDayMin?: number
  promoteDayMax?: number
  viewsMin?: number
  viewsMax?: number
  cardRateMin?: number
  cardRateMax?: number
  showRateMin?: number
  showRateMax?: number
  salesSchema?: string
  followMin?: number
  followMax?: number
  token?: string
  log?: { date: string; log: string }[]
  tableFilePath?: string
  unit: '¥' | '$' | '₽' | '€' | 'YN' | '₸'
  autoResult?: string
  aiSelectType: number
  expendType: boolean
  expendShopCount: number
  basePriceType?: 'originSale' | 'followMin' | 'profitRange'
  rejustType?: 'precent' | 'fixed'
  rejustValue?: number
  upMode?: 1 | 2 // 老模式：1 新模式：2
  numberOfCommentsMax?: number // 评论数
  numberOfCommentsMin?: number // 评论数
  ratingMax?: number // 评分
  ratingMin?: number // 评分
  clickRateMax?: number // 点击率
  clickRateMin?: number // 点击率
  nullableRedemptionRateMax?: number //成交率
  nullableRedemptionRateMin?: number //成交率
  isUseCategorySelect?: 0 | 1 // 选品模式
  categoryIds?: number[]
  weightRangeMin?: number // 重量范围
  weightRangeMax?: number // 重量范围
  packageLengthMin?: number // 包装长度
  packageLengthMax?: number // 包装长度
  packageHeightMin?: number // 包装高度
  packageHeightMax?: number // 包装高度
  packageWidthMin?: number // 包装宽度
  packageWidthMax?: number // 包装宽度
  returnCancelRateMin?: number // 退货取消率
  returnCancelRateMax?: number // 退货取消率
}

export interface CollectionResult {
  filePath: string
  progress: { current: number; total: number; totalCount: number }
  autoResult?: string
  upGoodsList: any[]
  hasUpLimit: boolean
  status: TaskStatus
  error?: string
}

export type CollectionResultSummary = Omit<CollectionResult, 'upGoodsList'>

export type ShopData = {
  client_id: string
  name: string
  stock: number
  warehouseId: string
  currency_code: 'CNY' | 'USD' | 'RUB' | 'EUR' | 'BYN' | 'KZT'
}

export type Config = {
  dimensions?: { length?: number; width?: number; height?: number }
  brands: number
  createTime: string
  imgOrder: number
  imgWaterMark: string
  infringement: boolean
  isCustomPrice: boolean
  isCustomWaterMark: boolean
  isDefault: boolean
  is_ai: boolean
  name: string
  offerIdPrefix: string
  platform: string
  shopData: ShopData[]
  user_id: string
  _id: string
  cropPrice: number
  price: number
}

export type ConfigList = Config[]

export interface Response<T> {
  code: number
  message: string
  data: T
}

export type Query = {
  pageNo: number
  pageSize: number
  total: number
  maxPage: number
  categories: number[]
  isAutoBang: boolean
  lastSortValues: string[]
  weightRangeMin?: number
  weightRangeMax?: number
  packageLengthMin?: number
  packageLengthMax?: number
  packageWidthMin?: number
  packageWidthMax?: number
  packageHeightMin?: number
  packageHeightMax?: number
  nullableRedemptionRateMin?: number
  nullableRedemptionRateMax?: number
  returnCancelRateMin?: number
  returnCancelRateMax?: number
  brandType?: string
  gmvSumMin?: number
  gmvSumMax?: number
  searchAndCartConversionMin?: number
  searchAndCartConversionMax?: number
  soldCountMin?: number
  soldCountMax?: number
  shelfDateMin?: number
  shelfDateMax?: number
  salesDynamicsMin?: number
  salesDynamicsMax?: number
  drrMin?: number
  drrMax?: number
  daysInPromoMin?: number
  daysInPromoMax?: number
  discountMin?: number
  discountMax?: number
  promoRevenueShareMin?: number
  promoRevenueShareMax?: number
  daysWithTrafaretsMin?: number
  daysWithTrafaretsMax?: number
  qtyViewPdpMin?: number
  qtyViewPdpMax?: number
  pdpToCartConversionMin?: number
  pdpToCartConversionMax?: number
  salesSchema?: string
  upGoodsTime?: any[]
}
