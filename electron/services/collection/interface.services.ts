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
import { toWbPickRecord } from '../wb/record.services.js'
import { formatWbCollection, type WbAttribute } from '../wb/collection-format.services.js'
import { mergeWbFilteredSkus } from '../wb/sku-merge.services.js'
import { mapConcurrent } from '../common/concurrent-map.services.js'
import { uploadWbSpus } from '../wb/upload.services.js'
let configList: ConfigList = []
let shopList: ShopData[] = []
let rate: any = null

/**
 * 获取物流
 */
export const getLogisticsList = async (platform: CollectionPlatform = 'OZON') => {
  try {
    const res = await request({
      url: platform === 'WB' ? '/api/other/pricer/getWbLogistics' : '/api/auto/other/getLogisticsSimple',
      method: 'post',
      data: {},
    })
    return {
      code: 400,
      data: platform === 'WB'
        ? res.data.map((item: { _id: string; name: string }) => ({ label: item.name, value: item._id, icon: '' }))
        : res.data,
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
const wbWarehouses = (warehouse: any) => (Array.isArray(warehouse) ? warehouse : [])
  .map((item: any) => ({
    ...item,
    warehouse_id: [item.warehouse_id, item.id, item.warehouseId]
      .find(value => value != null && String(value).trim() !== ''),
  }))
  .filter((item: any) => item.warehouse_id != null)

export const getShopList = async (platform: CollectionPlatform = 'OZON') => {
  try {
    const user = operationStore.get('user')
    if (platform === 'WB' && !user?._id) throw new Error('请先登录')
    const res = await request({
      url: platform === 'WB' ? '/api/other/shop/getAllShopList' : '/api/other/shop/getShopList',
      method: 'post',
      data: platform === 'WB' ? {
        platform, nameAndClientId: '', status: null, account_ids: [user._id], pageNo: 1, pageSize: 99999,
      } : {},
    })
    const rows = platform === 'WB' ? res.data?.list : res.data
    if (!Array.isArray(rows)) throw new Error('店铺列表数据格式异常')
    // 管理列表可能仅返回仓库名称；从上架使用的店铺接口补齐真实仓库 ID。
    // 不用名称或下标伪造 ID，也不把 undefined 渲染成“默认选中的第一个仓库”。
    let listingShops: any[] = []
    if (platform === 'WB' && rows.some((item: any) =>
      (!item.platform || item.platform === 'WB') &&
      (!item.account_id || item.account_id === user._id) &&
      Array.isArray(item.warehouse) && item.warehouse.length && !wbWarehouses(item.warehouse).length)) {
      const listing = await request({ url: '/api/other/shop/getShopList', method: 'post', data: { platform: 'WB' } })
      if (!Array.isArray(listing.data)) throw new Error('上架店铺仓库数据格式异常')
      listingShops = listing.data.filter((item: any) => (!item.platform || item.platform === 'WB') &&
        (!item.account_id || item.account_id === user._id))
    }
    const data = platform === 'WB'
      ? rows.filter((item: any) => (!item.platform || item.platform === platform) &&
        (!item.account_id || item.account_id === user._id) && item.status === 1)
        .map((item: any) => ({
          ...item, platform,
          warehouse: wbWarehouses(item.warehouse).length ? wbWarehouses(item.warehouse)
            : wbWarehouses(listingShops.find(shop => String(shop.client_id) === String(item.client_id))?.warehouse),
        }))
      : rows.filter((item: any) => item.platform === platform && item.account_id === user._id)
    shopList = [...shopList.filter((item: any) => item.platform !== platform), ...data]
    return {
      code: 400,
      data,
      message: '获取成功',
    }
  } catch (error) {
    if (platform === 'WB') shopList = shopList.filter((item: any) => item.platform !== platform)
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
    if (platform === 'WB' && !user?._id) throw new Error('请先登录')
    const res = await request({
      url: '/api/goods/upGoodsConfig/getConfig',
      method: 'post',
      data: platform === 'WB' ? { platform, pageNo: 1, pageSize: 99999999 } : {},
    })
    const rows = Array.isArray(res.data) ? res.data : res.data?.data
    if (!Array.isArray(rows)) throw new Error('上架配置数据格式异常')
    const data = platform === 'WB'
      ? rows.filter((item: any) => (!item.platform || item.platform === platform) &&
        (!item.user_id || item.user_id === user._id))
        .map((item: any) => ({ ...item, platform }))
      : rows.filter((item: any) => item.platform === platform && item.user_id === user._id)
    configList = [...configList.filter(item => item.platform !== platform), ...data]
    return {
      code: 400,
      data: { ...(Array.isArray(res.data) ? {} : res.data), data },
      message: '获取成功',
    }
  } catch (error) {
    if (platform === 'WB') configList = configList.filter(item => item.platform !== platform)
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
  if (platform === 'WB') {
    // WB 独立按 SPU 提交；OZON 才使用下方的 100 商品批次逻辑。
    await getConfigList('WB')
    await getShopList('WB')
    signal?.throwIfAborted()
    if (!rate) rate = await getRate()
    return uploadWbSpus(task, Array.from(goodsData.values()), {
      configs: configList.filter(item => item.platform === 'WB'),
      shops: shopList.filter((item: any) => item.platform === 'WB'),
      rate,
      submit: (data, active) => batchUpGoods(data, active, 'WB'),
    }, signal)
  }
  if (!rate) rate = await getRate()
  signal?.throwIfAborted()
  const source = Array.from(goodsData.values())
  const uploadCount = source.length
  const result = []
  let config: Config | undefined
  signal?.throwIfAborted()
  if (task.upDataConfigId) {
    config = configList?.find((item) => item._id === task.upDataConfigId && item.platform === platform)
  }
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
    has_brand: config ? config?.brands : 126745801,
    img_order_type: config ? config.imgOrder : 0,
    is_ai: config ? config?.is_ai : false,
    is_compress: true,
    is_down_fx: config ? config?.infringement : false,
    stock: config ? undefined : task.stock,
    up_goods_type: 0,
    use_pack: true,
    warehouse_id: task.warehouse_id,
    total_num: uploadCount,
    ocType: 'auto',
  }

  while (source.length > 0) {
    signal?.throwIfAborted()
    const chunk = source
      .splice(0, 100)
      .map((item) => ({
        goods_id: item.id,
        name: '',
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

export const autoSaveData = async (data: { taskId: string; datas: any[]; platform?: CollectionPlatform }, signal?: AbortSignal) => {
  const datas = [...data.datas]
  let newCount = 0
  while (datas.length > 0) {
    signal?.throwIfAborted()
    const chunk = await mapConcurrent(datas.splice(0, 1000), 8, async (item, _index, active) => {
      if ((data.platform ?? taskPlatform(item)) !== 'WB') return item
      const skus = mergeWbFilteredSkus(wbUploadSkus(item), item.skus)
      const subjectID = skus[0]?.subject_id
      if (!subjectID) throw new Error('WB 商品缺少类目 ID，无法封装采集属性')
      const res = await request<{ code: number; data: WbAttribute[] }, { code: number; data: WbAttribute[] }>({
        url: '/api/goods/batchUpGoods/wb/getAttrBySubjectID',
        method: 'post', signal: active, data: { subjectID },
      })
      active.throwIfAborted()
      if (!Array.isArray(res.data) || (res.code != null && res.code !== 0))
        throw new Error('WB 类目属性返回异常，未保存不完整的商品数据')
      return toWbPickRecord(item, formatWbCollection(skus, res.data, item))
    }, signal)
    const { code, message, data: apiData } = await saveData({ taskId: data.taskId, datas: chunk }, signal)
    if (code) {
      log.error('保存数据失败', message)
      return { code, count: newCount, message }
    }
    newCount += apiData?.newCount || 0
  }
  return { code: 0, count: newCount }
}
