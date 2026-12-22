export type TaskStatus = 'noExecuted' | 'pending' | 'running' | 'completed' | 'failed' | 'cancelled'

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

export type Task = {
  platform?: 'OZON' | 'WB'
  /** price 按售价调整，preset 按利润率定价；filter 仅兼容历史筛选任务。 */
  pricingMode?: 'price' | 'filter' | 'preset'
  targetProfitPercentMax?: number
  profitMin?: number
  profitMax?: number
  sourceServices?: string[]
  sourceService?: string[] | string | null
  _id?: string
  taskStatus?: TaskStatus
  phase?: CollectionPhase
  verification?: { phase: 'waiting' | 'verifying' | 'retrying' | 'ready' | 'failed'; attempt?: number; reason?: 'wb-page'; retryAfterSeconds?: number }
  isUseAutoUpGoods?: boolean
  upDataConfigId?: string
  warehouse_id?: string | number
  stock?: number
  client_id?: string
  progress?: {
    current?: number
    total?: number
    totalCount?: number
  }
  createTime?: string
  updateTime?: string
  lastRunningTime?: string
  taskName: string
  targetUrl: string
  myProfitPercent?: number
  internalExpress?: string
  rubExpressPrice?: number
  elsePercent?: number
  sourceType?: string | number
  targetCount?: number
  targetProfitPercent?: number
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
  log?: { taskLog: string; date: string }[]
  tableFilePath?: string
  unit?: string
  aiSelectType: number
  expendType: boolean
  expendShopCount?: number
  autoResult?: string
  basePriceType?: 'originSale' | 'followMin' | 'profitRange'
  rejustType?: 'precent' | 'fixed'
  rejustValue?: number
  upMode?: 1 | 2
  numberOfCommentsMax?: number // 评论数
  numberOfCommentsMin?: number // 评论数
  ratingMax?: number // 评分
  ratingMin?: number // 评分
  clickRateMax?: number // 点击率
  clickRateMin?: number // 点击率
  nullableRedemptionRateMax?: number //成交率
  nullableRedemptionRateMin?: number //成交率
  isUseCategorySelect?: 0 | 1 // 选品模式
  categoryIds?: number[] | number[][] // 分类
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

export type TaskList = {
  list: Task[]
  total: number
}

export type LogisticsSimple = {
  label: string
  value: string
  icon: string
}

export type LogisticsSimpleList = LogisticsSimple[]

export type Warehouse = {
  name: string
  warehouse_id: number | string
}

export type Shop = {
  account_id: string
  client_id: string
  cookie_status: number
  currency_code: string
  platform: string
  shop_name: string
  status: number
  warehouse: Warehouse[]
}

export type ShopList = Shop[]

export type ShopData = {
  client_id: string
  name: string
  stock: number
  warehouseId: string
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
}

export type ConfigList = Config[]

export type ConditionForm = Pick<
  Task,
  | 'soldCountMin'
  | 'soldCountMax'
  | 'gmvSumMin'
  | 'gmvSumMax'
  | 'salePriceMin'
  | 'salePriceMax'
  | 'ratingMin'
  | 'ratingMax'
  | 'clickRateMin'
  | 'clickRateMax'
  | 'nullableRedemptionRateMin'
  | 'nullableRedemptionRateMax'
  | 'upGoodsTimeMin'
  | 'upGoodsTimeMax'
  | 'monthDynamicsMin'
  | 'monthDynamicsMax'
  | 'adFeeMin'
  | 'adFeeMax'
  | 'promotionDayMin'
  | 'promotionDayMax'
  | 'promotionDiscountMin'
  | 'promotionDiscountMax'
  | 'promotionDynamicsMin'
  | 'promotionDynamicsMax'
  | 'promoteDayMin'
  | 'promoteDayMax'
  | 'viewsMin'
  | 'viewsMax'
  | 'cardRateMin'
  | 'cardRateMax'
  | 'showRateMin'
  | 'showRateMax'
  | 'salesSchema'
  | 'followMin'
  | 'followMax'
  | 'numberOfCommentsMin'
  | 'numberOfCommentsMax'
  | 'brandType'
>

export type CategoryForm = Pick<
  Task,
  | 'isUseCategorySelect'
  | 'categoryIds'
  | 'weightRangeMin'
  | 'weightRangeMax'
  | 'packageLengthMin'
  | 'packageLengthMax'
  | 'packageHeightMin'
  | 'packageHeightMax'
  | 'packageWidthMin'
  | 'packageWidthMax'
  | 'returnCancelRateMin'
  | 'returnCancelRateMax'
>

export type Category = {
  description_category_id: number
  category_name: string
  type_name?: string
  type_id?: number
  category_id?: number
  key?: string
  name?: string
  children?: category[]
}

export type CategoryList = Category[]
