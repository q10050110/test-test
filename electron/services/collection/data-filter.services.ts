import request from '../../utils/request.js'
import { Task } from './type.js'
import dayjs from 'dayjs'
import { SysTemUtils } from '../../utils/system.js'
import { BaseDataRequestError } from './collection-errors.services.js'
import type { CollectionPlatform } from './platform.js'
import { filterWbGoods } from '../wb/filter.services.js'
import { decodeWbFormData } from '../wb/data.services.js'
import { pricingForForm } from './pricing-settings.js'
export class DataProcessService {
  private data: Map<string, any> = new Map()
  constructor(private readonly platform: CollectionPlatform = 'OZON') { }
  /**
   * 获取基础数据
   */
  async getBaseData(data: any[], signal?: AbortSignal) {
    signal?.throwIfAborted()
    // WB 已按插件导出逻辑合并 SPU，并取得颜色 SKU、包装和 formData。
    if (this.platform === 'WB') return data.map(item => ({ ...item }))
    for (const item of data) {
      const cached = this.data.get(item.id)
      if (cached) {
        const merge = { ...cached, ...item }
        this.data.set(item.id, merge)
        continue
      }
    }

    let res: any
    try {
      res = await request({
        url: '/api/goods/hotSales/getOzonSaleDataByIds',
        method: 'post',
        signal,
        data: {
          goodsIds: data.map((item: any) => item.id),
          v: 5,
        },
      })
    } catch (error) {
      signal?.throwIfAborted()
      throw new BaseDataRequestError(error)
    }

    signal?.throwIfAborted()
    if (res.data) {
      res.data
        .map((item: any) => ({ ...item, ...item.data }))
        .forEach((item: any) => {
          item.nullableCreateDate = dayjs(item.nullableCreateDate).format('YYYY-MM-DD')
          item.releaseDate = dayjs().diff(dayjs(item.nullableCreateDate), 'day')
          item.commissionRfbs = `<=1500卢布：${item.rfbs_small || 0}% 1501~5000卢布: ${item.rfbs || 0}% >5000卢布：${item.rfbs_large || 0}%`
          item.commissionFbp = `<=1500卢布：${item.fbp_small || 0}% 1501~5000卢布: ${item.fbp || 0}% >5000卢布：${item.fbp_large || 0}%`
          item.discount = typeof item.discount === 'number' ? item?.discount?.toFixed(2) : item.discount
          if (item.accessibility) item.accessibility = item.accessibility * 100
          if (item.brand) item.brand = item.brand?.includes('без бренда') ? '' : item.brand
          item.clickRate = (((item.qtyViewPdp || 0) / (item.views || 1)) * 100)?.toFixed(2)
          if (item.goods_id) this.data.set(item.goods_id, item)
        })
    }

    const mergeData = data.map((item) => {
      const obj = this.data.get(item.id)
      if (obj) {
        return { ...item, ...obj, productId: item.id }
      }
      return { ...item, productId: item.id }
    })
    return mergeData
  }

  /**
   * 获取中文名
   */
  async getChineseName(text: string, signal?: AbortSignal) {
    signal?.throwIfAborted()
    try {
      const res = await request({
        url: '/api/other/fanyi/translateText',
        method: 'post',
        signal,
        data: {
          text,
          from: 'ru',
          to: 'zh',
        },
      })
      return res.data
    } catch (error) {
      signal?.throwIfAborted()
      return text
    }
  }
  /**
   * 获取详细数据
   */
  async getDetailData(params: { taskId: string; reqDatas: any[] } & Pick<Task, 'pricingMode' | 'basePriceType' | 'myProfitPercent'>, signal?: AbortSignal) {
    signal?.throwIfAborted()
    try {
      const { taskId, reqDatas } = params
      const requestDatas = this.platform === 'WB' ? reqDatas.map(goods => {
        const skus = decodeWbFormData(goods.formData)?.goods_arr
        if (!Array.isArray(skus)) throw new Error(`WB 商品 ${goods.id} 缺少 formData.goods_arr，无法请求商品筛选`)
        return { ...goods, skus }
      }) : reqDatas
      const res = await request({
        url: this.platform === 'OZON' && pricingForForm(params).pricingMode === 'preset'
          ? '/api/auto/filterGoods/goodsFilter'
          : '/api/auto/filterGoods/goodsFilter2',
        method: 'post',
        signal,
        data: {
          taskId,
          reqDatas: requestDatas
        },
      })
      signal?.throwIfAborted()
      let item = res.data?.[0]
      if (!item) return []
      if (this.platform === 'WB') {
        const original = reqDatas.find(goods => String(goods.id) === String(item.id))
        item = { ...original, ...item, platform: 'WB' }
        // 采集身份、明细和包装仍使用原始 WB 数据及 cm/kg 单位。
        // 通用筛选接口返回的空展示字段不能覆盖已经采集到的值。
        for (const key of ['id', 'spuId', 'formData', 'skuCount', 'missingSkuCount', 'weight', 'length', 'width', 'height']) {
          if (original?.[key] != null && original[key] !== '') item[key] = original[key]
        }
        for (const key of ['url', 'image', 'name', 'category', 'brand', 'price', 'rating', 'ratingCount']) {
          if ((item[key] == null || item[key] === '') && original?.[key] != null) item[key] = original[key]
        }
        item.nameZh = await this.getChineseName(item.name, signal)
        signal?.throwIfAborted()
        return [item]
      }
      const obj = this.data.get(item.id)
      if (obj) item = { ...obj, ...item }
      if (!item.commissionRfbs)
        item.commissionRfbs = `<=1500卢布：${item.rfbs_small || 0}% 1501~5000卢布: ${item.rfbs || 0}% >5000卢布：${item.rfbs_large || 0}%`
      if (!item.commissionFbp)
        item.commissionFbp = `<=1500卢布：${item.fbp_small || 0}% 1501~5000卢布: ${item.fbp || 0}% >5000卢布：${item.fbp_large || 0}%`
      item.chineseName = await this.getChineseName(item.nameLabel, signal)
      signal?.throwIfAborted()
      return [item]
    } catch (error) {
      signal?.throwIfAborted()
      throw error
    }
  }

  /**
   * AI过滤
   */
  async aiFilterData(data: any[]) {
    if (!data || !Array.isArray(data) || data.length === 0) {
      return []
    }

    const filters = [
      // 上架时间范围校验
      (item: any) => {
        const result = this.checkRange(item.releaseDate, undefined, 365)
        return result
      },
      // 跟卖人数范围校验
      (item: any) => {
        const result = this.checkRange(item.sellerNumber, undefined, 30)
        return result
      },
      // 月销售动态范围校验
      (item: any) => {
        const result = item.salesDynamics > 0
        return result
      },
      // 广告份额范围校验
      (item: any) => {
        const result = this.checkRange(item.drr, undefined, 15)
        return result
      },
      // 销量范围校验
      (item: any) => {
        const rules = [
          { max: 500, minSold: 500 },
          { max: 1000, minSold: 150 },
          { max: 5000, minSold: 30 },
          { max: 10000, minSold: 15 },
        ]

        const rule = rules.find((r) => Number(item.price) <= r.max)
        return this.checkRange(item.soldCount, (rule?.minSold || 5) + 1)
      },
    ]

    const filteredData = data.filter((item) => {
      const results = filters.map((filterFn) => filterFn(item))
      const overallResult = results.every((r) => r)
      return overallResult
    })
    return filteredData
  }
  /**
   * 数据过滤
   */
  async filterData(data: any[], task: Task, type: 'base' | 'detail' | 'merge' = 'merge') {
    if (this.platform === 'WB') return filterWbGoods(data, task, false)
    if (!data || !Array.isArray(data) || data.length === 0) {
      return []
    }

    // 定义过滤条件映射
    const filters = [
      // 品牌类型过滤
      (item: any) => {
        if (task?.brandType === undefined || task?.brandType === null || +task?.brandType === 2)
          return true
        if (+task?.brandType === 0) return item.brand && item.brand.trim()
        if (+task?.brandType === 1) return !(item.brand && item.brand.trim())
        return true
      },
      // 销量范围校验
      (item: any) => {
        const result = this.checkRange(item.soldCount, task.soldCountMin, task.soldCountMax)
        return result
      },
      // 月销售额范围校验
      (item: any) => {
        const result = this.checkRange(item.gmvSum, task.gmvSumMin, task.gmvSumMax)
        return result
      },
      // 上架时间范围校验
      (item: any) => {
        const result = this.checkRange(item.releaseDate, task.upGoodsTimeMin, task.upGoodsTimeMax)
        return result
      },
      // 月销售动态范围校验
      (item: any) => {
        const result = this.checkRange(
          item.salesDynamics,
          task.monthDynamicsMin,
          task.monthDynamicsMax,
        )
        return result
      },
      // 广告份额范围校验
      (item: any) => {
        const result = this.checkRange(item.drr, task.adFeeMin, task.adFeeMax)
        return result
      },
      // 参与促销天数范围校验
      (item: any) => {
        const result = this.checkRange(item.daysInPromo, task.promotionDayMin, task.promotionDayMax)
        return result
      },
      // 参与促销折扣范围校验
      (item: any) => {
        const result = this.checkRange(
          item.discount,
          task.promotionDiscountMin,
          task.promotionDiscountMax,
        )
        return result
      },
      // 促销活动转化率范围校验
      (item: any) => {
        const result = this.checkRange(
          item.promoRevenueShare,
          task.promotionDynamicsMin,
          task.promotionDynamicsMax,
        )
        return result
      },
      // 付费推广天数范围校验
      (item: any) => {
        const result = this.checkRange(
          item.daysWithTrafarets,
          task.promoteDayMin,
          task.promoteDayMax,
        )
        return result
      },
      // 浏览量范围校验
      (item: any) => {
        const result = this.checkRange(item.sessionCount, task.viewsMin, task.viewsMax)
        return result
      },
      // 商品卡片加购率范围校验
      (item: any) => {
        const result = this.checkRange(item.convToCartPdp, task.cardRateMin, task.cardRateMax)
        return result
      },
      // 搜索和目录加购率范围校验
      (item: any) => {
        const result = this.checkRange(item.convToCartSearch, task.showRateMin, task.showRateMax)
        return result
      },
      // 发货模式校验
      (item: any) => {
        if (!task.salesSchema) return true
        const result = task.salesSchema?.includes(item.salesSchema)
        return result
      },
      // 点击率校验
      (item: any) => {
        const result = this.checkRange(item.clickRate, task.clickRateMin, task.clickRateMax)
        return result
      },
      // 成交率校验
      (item: any) => {
        const result = this.checkRange(
          item.nullableRedemptionRate,
          task.nullableRedemptionRateMin,
          task.nullableRedemptionRateMax,
        )
        return result
      },
      // 重量范围校验
      (item: any) => {
        const result = this.checkRange(item.weight, task.weightRangeMin, task.weightRangeMax)
        return result
      },
      // 包装长度范围校验
      (item: any) => {
        const result = this.checkRange(item.length, task.packageLengthMin, task.packageLengthMax)
        return result
      },
      // 包装高度范围校验
      (item: any) => {
        const result = this.checkRange(item.height, task.packageHeightMin, task.packageHeightMax)
        return result
      },
      // 包装宽度范围校验
      (item: any) => {
        const result = this.checkRange(item.width, task.packageWidthMin, task.packageWidthMax)
        return result
      },
      // 退货取消率校验
      (item: any) => {
        const result = this.checkRange(
          item.returnCancelRate,
          task.returnCancelRateMin,
          task.returnCancelRateMax,
        )
        return result
      },
    ]

    const filters2 = [
      // 销售价格范围校验
      (item: any) => {
        const result = this.checkRange(item.price, task.salePriceMin, task.salePriceMax)
        return result
      },
      // 跟卖人数范围校验
      (item: any) => {
        const result = this.checkRange(item.sellerNumber, task.followMin, task.followMax)
        return result
      },
      // 评论数校验
      (item: any) => {
        const result = this.checkRange(
          item.reviewCountLabel,
          task.numberOfCommentsMin,
          task.numberOfCommentsMax,
        )
        return result
      },
      // 评分范围校验
      (item: any) => {
        const result = this.checkRange(item.rating, task.ratingMin, task.ratingMax)
        return result
      },
    ]
    let filteredData
    switch (type) {
      case 'base':
        filteredData = data.filter((item) => {
          const results = filters.map((filterFn) => filterFn(item))
          const overallResult = results.every((r) => r)
          return overallResult
        })
        break
      case 'detail':
        filteredData = data.filter((item) => {
          const results = filters2.map((filterFn) => filterFn(item))
          const overallResult = results.every((r) => r)
          return overallResult
        })
        break
      default:
        filteredData = data
          .filter((item) => {
            const results = filters.map((filterFn) => filterFn(item))
            const overallResult = results.every((r) => r)
            return overallResult
          })
          .filter((item) => {
            const results = filters2.map((filterFn) => filterFn(item))
            const overallResult = results.every((r) => r)
            return overallResult
          })
        break
    }

    return filteredData
  }

  /**
   * 检查数值是否在范围内
   * @param value 待检查的值
   * @param min 最小值
   * @param max 最大值
   * @returns 是否符合范围
   */
  private checkRange(
    value: number | string | undefined | null,
    min?: number,
    max?: number,
  ): boolean {
    if ((min === undefined && max === undefined) || (min === null && max === null)) return true

    let num = 0
    if (value !== undefined && value !== null) num = Number(value)
    if (isNaN(num)) return false

    if (min !== undefined && min !== null && num < min) return false
    if (max !== undefined && max !== null && num > max) return false

    return true
  }

  /**
   * 利润率判断
   * @param value 待检查的值
   * @param target 目标
   * @returns 是否符合范围
   */
  checkTargetProfitPercent(value: number, target: number) {
    if (value === undefined || value === null) return false
    if (isNaN(Number(value))) return false
    if (!target && Number(target) !== 0) return true
    return Number(value) >= target
  }
  /**
   * 销毁实例
   */
  destroy() {
    this.data.clear()
  }
}
