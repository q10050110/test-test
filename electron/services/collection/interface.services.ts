import request, { downloadFile } from '../../utils/request.js'
import { Config, ConfigList, ShopData, Task } from './type.js'
import { operationStore } from '../../store/index.js'
import { compressData } from '../../utils/index.js'
import log from '../../log/business.js'
import { getRate, currencyConversion, getShopCurCode } from '../../utils/index.js'
import dayjs from 'dayjs'
import { runInNewContext } from 'node:vm'
import { taskPlatform, type CollectionPlatform } from './platform.js'
import { wbUploadSkus } from '../wb/data.services.js'
let configList: ConfigList = []
let shopList: ShopData[] = []
let rate: any = null

/**
 * 获取物流
 */
export const getLogisticsList = async () => {
  try {
    const res = await request({
      url: '/api/auto/other/getLogisticsSimple',
      method: 'post',
      data: {},
    })
    return {
      code: 400,
      data: res.data,
      message: '获取成功',
    }
  } catch (error) {
    return {
      code: 500,
      message: '获取失败！',
    }
  }
}

/**
 * 获取列表
 */
export const getShopList = async (platform: CollectionPlatform = 'OZON') => {
  const user = operationStore.get('user')
  try {
    const res = await request({
      url: '/api/other/shop/getShopList',
      method: 'post',
      data: {},
    })
    const data = res.data.filter(
      (item: any) => item.platform === platform && item.account_id === user._id,
    )
    shopList = [...shopList.filter((item: any) => item.platform !== platform), ...data]
    return {
      code: 400,
      data,
      message: '获取成功',
    }
  } catch (error) {
    return {
      code: 500,
      message: '获取失败！',
    }
  }
}

/**
 * 获取配置
 */
export const getConfigList = async (platform: CollectionPlatform = 'OZON') => {
  try {
    const user = operationStore.get('user')
    const res = await request({
      url: '/api/goods/upGoodsConfig/getConfig',
      method: 'post',
      data: {},
    })
    res.data.data = res.data.data.filter(
      (item: any) => item.platform === platform && item.user_id === user._id,
    )
    configList = [...configList.filter(item => item.platform !== platform), ...res.data.data]
    return {
      code: 400,
      data: res.data,
      message: '获取成功',
    }
  } catch (error) {
    return {
      code: 500,
      message: '获取失败！',
    }
  }
}

/**
 * 获取分类
 */
export const getCategoryList = async () => {
  try {
    const versionRes = await request({
      url: '/api/goods/open/ozon/getOZONCategoryVersion',
      method: 'post',
    })
    const categoryVersion = operationStore.get('categoryVersion')
    const categoryList = operationStore.get('categoryList') || []
    if (versionRes.data === categoryVersion && categoryList?.length)
      return {
        code: 400,
        data: categoryList,
        message: '获取成功',
      }
    const category = await downloadFile({
      url: '/resources/docs/js/ozoncategory.js',
      method: 'get',
    })
    let jsContent = typeof category.data === 'string' ? category.data : category.data.toString()
    jsContent = jsContent.replace(/export\s+default\s+(\w+)/g, 'this.arr = $1;')
    const sandbox = {
      arr: [], // 用于接收 JS 中定义的 arr
      // 防止 JS 代码中引用全局变量报错
      window: {},
      global: {},
    }
    runInNewContext(jsContent, sandbox)
    const extractedArr = sandbox.arr
    operationStore.set('categoryVersion', versionRes.data)
    operationStore.set('categoryList', extractedArr)
    return {
      code: 400,
      data: extractedArr,
      message: '获取成功',
    }
  } catch (error) {
    console.log(error)
    return {
      code: 500,
      message: '获取失败！',
    }
  }
}

/**
 * 批量上架接口
 */
export const batchUpGoods = async (data: any, signal?: AbortSignal, platform: CollectionPlatform = 'OZON') => {
  signal?.throwIfAborted()
  try {
    const res = await request<
      { code: number; data: null; message: string },
      { code: number; data: null; message: string }
    >({
      url: platform === 'WB' ? '/api/goods/batchUpGoods/wb/batchWBCreateGoods' : '/api/goods/batchUpGoods/ozon/batchCreateGoods',
      method: 'post',
      signal,
      data,
    })
    return res
  } catch (error: any) {
    signal?.throwIfAborted()
    return {
      code: 500,
      message: error,
      data: null,
    }
  }
}

/**
 * 自动上架
 */
export const autoUpGoods = async (task: Task, goodsData: Map<string, any>, signal?: AbortSignal) => {
  signal?.throwIfAborted()
  const platform = taskPlatform(task)
  if (goodsData.size === 0) return '没有可上架的商品'
  if (platform === 'WB' && [...goodsData.values()].some(row => !(Number(row.resMoney) > 0) || !Number.isFinite(Number(row.resMoney))))
    throw new Error('WB SPU 缺少有效定价，无法上架')
  if (!rate) rate = await getRate()
  signal?.throwIfAborted()
  const source = platform === 'WB'
    ? Array.from(goodsData.values()).flatMap(row => wbUploadSkus(row).map(sku => ({ ...sku, id: sku.goods_id, resMoney: row.resMoney, '1688link': row['1688link'] })))
    : Array.from(goodsData.values())
  const uploadCount = source.length
  const result = []
  let config: Config | undefined
  // 运行时重新加载，重启应用后或切换平台也不会使用失效的 UI 缓存。
  if (platform === 'WB') {
    await getConfigList(platform)
    await getShopList(platform)
  }
  signal?.throwIfAborted()
  if (task.upDataConfigId) {
    config = configList?.find((item) => item._id === task.upDataConfigId && item.platform === platform)
    if (platform === 'WB' && !config) throw new Error('未找到当前平台的上架配置')
  }
  if (platform === 'WB' && !config && !shopList.some((item: any) => item.client_id === task.client_id && item.platform === platform))
    throw new Error('未找到当前平台的上架店铺')
  if (!task.unit) {
    const shopId = config ? config?.shopData[0].client_id : task.client_id
    const currency_code = shopList?.find((item: any) => shopId === item.client_id && item.platform === platform)?.currency_code
    task.unit = getShopCurCode(currency_code || 'CNY')
  }
  const baseParams = {
    client_id: task.client_id,
    upDataConfigId: task.upDataConfigId,
    watermark_id: config ? config?.imgWaterMark : undefined,
    collect_ids: [],
    has_brand: config ? config?.brands : platform === 'WB' ? false : 126745801,
    img_order_type: config ? config.imgOrder : 0,
    is_ai: config ? config?.is_ai : false,
    is_compress: true,
    is_down_fx: config ? config?.infringement : false,
    stock: config ? undefined : task.stock,
    up_goods_type: 0,
    use_pack: true,
    warehouse_id: task.warehouse_id,
    ...(platform === 'WB' ? { warehouseId: task.warehouse_id, platform } : {}),
    total_num: uploadCount,
    ocType: 'auto',
  }

  while (source.length > 0) {
    signal?.throwIfAborted()
    const chunk = source
      .splice(0, 100)
      .map((item) => ({
        ...(platform === 'WB' ? item : {}),
        goods_id: item.id,
        name: platform === 'WB' ? item.name : '',
        offer_id: config?.offerIdPrefix ? `${config?.offerIdPrefix}-${dayjs(Date.now()).format('YYMMDDHHmm')}-${Math.floor(
          Math.random() * 100000000
        )
          .toString()
          .padStart(8, '0')}` : `ob-${dayjs(Date.now()).format('YYMMDDHHmm')}-${Math.floor(
            Math.random() * 100000000
          )
            .toString()
            .padStart(8, '0')}`,
        old_price: config?.cropPrice ? ((currencyConversion(item.resMoney, rate, task.unit) * config.cropPrice || 1) / 100).toFixed(2) : (currencyConversion(item.resMoney, rate, task.unit) * 1.6).toFixed(2),
        origin_price: config?.cropPrice ? ((currencyConversion(item.resMoney, rate, task.unit) * config.cropPrice || 1) / 100).toFixed(2) : (currencyConversion(item.resMoney, rate, task.unit) * 1.6).toFixed(2),
        price: config?.price ? (currencyConversion(item.resMoney, rate, task.unit) * config.price / 100).toFixed(2) : currencyConversion(item.resMoney, rate, task.unit),
        goods_source_url: item?.['1688link']
      }))
      .filter((item) => item.price)

    log.info(chunk, '批量上架的商品')

    const params = {
      ...baseParams,
      goods: compressData(chunk),
    }
    const res = await batchUpGoods(params, signal, platform)
    if (res?.code !== 0) {
      result.push(res?.message)
      if (res?.message === '帮豆数量不足，请充值') break
    }
  }
  return result.length ? result.join(',') : 'success'
}

/**
 * 保存数据接口
 */
const saveData = async (data: { taskId: string; datas: any[] }, signal?: AbortSignal) => {
  signal?.throwIfAborted()
  try {
    const res = await request<
      { code: number; data: { newCount: number }; message: string },
      { code: number; data: { newCount: number }; message: string }
    >({
      url: '/api/goods/autoTask/saveAutoPickRecords',
      method: 'post',
      signal,
      data,
    })
    return res
  } catch (error: any) {
    signal?.throwIfAborted()
    return {
      code: error === '当日选品额度不足' ? 403 : 500,
      message: error,
      data: null,
    }
  }
}

export const autoSaveData = async (data: { taskId: string; datas: any[] }, signal?: AbortSignal) => {
  const datas = [...data.datas]
  let newCount = 0
  while (datas.length > 0) {
    signal?.throwIfAborted()
    const chunk = datas.splice(0, 1000)
    const { code, message, data: apiData } = await saveData({ taskId: data.taskId, datas: chunk }, signal)
    if (code) {
      log.error('保存数据失败', message)
      return { code, count: newCount, message }
    }
    newCount += apiData?.newCount || 0
  }
  return { code: 0, count: newCount }
}
