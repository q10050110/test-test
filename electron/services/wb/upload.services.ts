import { randomUUID } from 'node:crypto'
import type { Config, ShopData, Task } from '../collection/type.js'
import { currencyConversion, getShopCurCode } from '../../utils/index.js'
import { wbUploadSkus } from './data.services.js'
import { mergeWbFilteredSkus } from './sku-merge.services.js'

type UploadContext = {
  configs: Config[]
  shops: ShopData[]
  rate: any
  submit: (data: any, signal?: AbortSignal) => Promise<{ code: number; message?: unknown }>
}

/** 对齐插件 WB 批量上架：每个 SPU 单独提交完整的 SKU 数组，不跨 SPU 拼批。 */
export async function uploadWbSpus(
  task: Task,
  rows: any[],
  context: UploadContext,
  signal?: AbortSignal,
) {
  signal?.throwIfAborted()
  const config = task.upDataConfigId
    ? context.configs.find((item) => item._id === task.upDataConfigId)
    : undefined
  if (task.upDataConfigId && !config) throw new Error('未找到当前平台的上架配置')
  const shopId = config ? config.shopData[0]?.client_id : task.client_id
  const shop = context.shops.find((item) => String(item.client_id) === String(shopId))
  if (config ? !config.shopData.length : !shop) throw new Error('未找到当前平台的上架店铺')
  const unit = task.unit ?? getShopCurCode(shop?.currency_code || 'CNY')
  const configuredDimensions: Record<string, number> = {}
  for (const key of ['length', 'width', 'height'] as const) {
    const value = config?.dimensions?.[key]
    if (value != null && Number.isFinite(Number(value)) && Number(value) > 0)
      configuredDimensions[key] = Number(value)
  }
  // 提交前检查完整数据；逐 SKU 合并筛选结果，不能用列表 SKU 售价覆盖同 SPU 其他颜色。
  const groups = rows.map((row) => {
    const skus = mergeWbFilteredSkus(wbUploadSkus(row), row.skus)
    const goods = skus.map((sku) => {
      if (sku.imt_id != null && String(sku.imt_id) !== String(row.spuId))
        throw new Error(`WB SPU ${row.spuId} 包含其他 SPU 的 SKU ${sku.goods_id}`)
      const resMoney = Number(sku.resMoney ?? row.resMoney)
      if (!(resMoney > 0) || !Number.isFinite(resMoney))
        throw new Error(`WB SPU ${row.spuId} 的 SKU ${sku.goods_id} 缺少有效定价，无法上架`)
      const sale = currencyConversion(resMoney, context.rate, unit)
      const price = config?.price ? Number(((sale * config.price) / 100).toFixed(2)) : sale
      if (!(price > 0) || !Number.isFinite(price))
        throw new Error(`WB SPU ${row.spuId} 的 SKU ${sku.goods_id} 上架价格无效`)
      const oldPrice = (sale * (config?.cropPrice ? config.cropPrice / 100 : 1.6)).toFixed(2)
      return {
        ...sku,
        ...(Object.keys(configuredDimensions).length
          ? { dimensions: { ...sku.dimensions, ...configuredDimensions } }
          : {}),
        offer_id: `${config?.offerIdPrefix || 'ob'}-${randomUUID().replace(/-/g, '').slice(0, 16)}`,
        price,
        old_price: oldPrice,
        origin_price: oldPrice,
        goods_source_url: row['1688link'] ?? row.goods_source_url,
        goods_source_remark: row.sourceRemark ?? row.goods_source_remark,
        goods_purchase_cost: row.sourcePrice ?? row.goods_purchase_cost,
        stock: config ? undefined : task.stock ?? undefined,
        warehouseId: config ? undefined : task.warehouse_id ?? undefined,
      }
    })
    return { spuId: row.spuId, goods }
  })
  for (const { goods } of groups) {
    signal?.throwIfAborted()
    const res = await context.submit(
      {
        platform: 'WB',
        client_id: config ? -1 : task.client_id,
        upDataConfigId: task.upDataConfigId,
        watermark_id: config?.imgWaterMark,
        collect_ids: [],
        has_brand: config ? config.brands : false,
        img_order_type: config ? config.imgOrder : 0,
        is_ai: config ? config.is_ai : false,
        is_compress: false,
        is_down_fx: config ? config.infringement : false,
        stock: config ? undefined : task.stock ?? undefined,
        warehouseId: config ? undefined : task.warehouse_id ?? undefined,
        use_pack: true,
        total_num: goods.length,
        ocType: 'auto',
        goods,
      },
      signal,
    )
    signal?.throwIfAborted()
    if (res?.code !== 0) return String(res?.message ?? 'WB SPU 上架失败')
  }
  return 'success'
}
