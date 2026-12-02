<script setup lang="ts">
import type { FormInstance } from 'ant-design-vue'
import { QuestionCircleOutlined } from '@ant-design/icons-vue'
import type { Task, ShopList, ConfigList, LogisticsSimpleList } from '@/types/selectGoods'
import { isWbListUrl } from '../../../../electron/services/collection/platform'
import { wbPricingForForm, wbPricingPayload } from '../../../../electron/services/wb/task-settings'
import feedback from '@/utils/feedback'

const props = defineProps<{
  shopList: ShopList
  configList: ConfigList
  logisticsSimpleList: LogisticsSimpleList
}>()
const emit = defineEmits(['refresh', 'refreshConfig'])
const defaults = (): Task => ({
  platform: 'WB',
  taskName: '',
  targetUrl: '',
  taskStatus: 'noExecuted',
  aiSelectType: 1,
  isUseCategorySelect: 1,
  expendType: false,
  upMode: 1,
  sourceType: '0',
  sourceServices: [],
  brandType: '2',
  pricingMode: 'filter',
  isUseAutoUpGoods: false,
})
const formData = ref<Task>(defaults())
const open = ref(false)
const mode = ref(true)
const submitting = ref(false)
const formRef = ref<FormInstance>()
const ranges = [
  { label: '商品价格', min: 'salePriceMin', max: 'salePriceMax', unit: '₽', precision: 2 },
  { label: '评分', min: 'ratingMin', max: 'ratingMax', unit: '分', limit: 5, precision: 1 },
  {
    label: '评论数',
    min: 'numberOfCommentsMin',
    max: 'numberOfCommentsMax',
    unit: '条',
    precision: 0,
  },
  { label: '包装重量', min: 'weightRangeMin', max: 'weightRangeMax', unit: 'kg', precision: 3 },
  { label: '包装长度', min: 'packageLengthMin', max: 'packageLengthMax', unit: 'cm', precision: 2 },
  { label: '包装宽度', min: 'packageWidthMin', max: 'packageWidthMax', unit: 'cm', precision: 2 },
  { label: '包装高度', min: 'packageHeightMin', max: 'packageHeightMax', unit: 'cm', precision: 2 },
] as const
// 表单动态范围绑定，值只允许写到上面声明的数字字段。
const rangeData = computed(() => formData.value as unknown as Record<string, number | undefined>)
const warehouses = computed(
  () => props.shopList.find((shop) => shop.client_id === formData.value.client_id)?.warehouse ?? [],
)
const cancelHandle = () => {
  open.value = false
  formData.value = defaults()
  mode.value = true
  formRef.value?.clearValidate()
}
const openDialog = () => {
  formData.value = { ...defaults(), ...formData.value, ...wbPricingForForm(formData.value), platform: 'WB' }
  open.value = true
}
const saveOldFormdata = () => {}
const goConfig = () =>
  window.electronAPI.sendMessage('go-erp', { platform: 'WB', path: 'upGoodsSetting' })

const changeMode = () => {
  formData.value.client_id = undefined
  formData.value.warehouse_id = undefined
  formData.value.stock = undefined
  formData.value.upDataConfigId = undefined
}
const changeShop = () => {
  formData.value.warehouse_id = undefined
}

const saveHandle = async (execute: boolean) => {
  if (submitting.value) return
  try {
    await formRef.value?.validate()
  } catch {
    return
  }
  if (!isWbListUrl(formData.value.targetUrl.trim()))
    return feedback.error('网址必须以 https://www.wildberries.ru/ 开头')
  for (const range of [
    ...ranges,
    ...(formData.value.pricingMode === 'filter' ? [{ label: '利润率', min: 'profitMin', max: 'profitMax' }] : []),
  ]) {
    const min = rangeData.value[range.min],
      max = rangeData.value[range.max]
    if (min != null && max != null && min > max)
      return feedback.error(`${range.label}最小值不能超过最大值`)
  }
  if (formData.value.pricingMode === 'preset' && formData.value.myProfitPercent == null)
    return feedback.error('请填写预设利润率')
  if (
    (formData.value.myProfitPercent ?? 0) + (formData.value.elsePercent ?? 0) >= 100 &&
    formData.value.pricingMode === 'preset'
  )
    return feedback.error('利润率与其他费用合计必须小于100%')
  if (formData.value.isUseAutoUpGoods) {
    if (
      mode.value &&
      (!formData.value.client_id || !formData.value.warehouse_id || !formData.value.stock)
    )
      return feedback.error('请完善自动上架的店铺、仓库和库存')
    if (
      !mode.value &&
      !props.configList.find((item) => item._id === formData.value.upDataConfigId)?.shopData.length
    )
      return feedback.error('请选择包含店铺的上架配置')
  }
  const data = JSON.parse(
    JSON.stringify({
      ...formData.value,
      platform: 'WB',
      targetUrl: formData.value.targetUrl.trim(),
      aiSelectType: 1,
      isUseCategorySelect: 1,
      categoryIds: [],
      expendType: false,
      upMode: 1,
      ...wbPricingPayload(formData.value),
      ...(mode.value
        ? { upDataConfigId: null }
        : { client_id: null, warehouse_id: null, stock: null }),
      ...(!formData.value.isUseAutoUpGoods
        ? {
            client_id: null,
            warehouse_id: null,
            stock: null,
            upDataConfigId: null,
          }
        : {}),
    }),
  )
  submitting.value = true
  try {
    const { code, message } = await window.electronAPI.invoke<any>(
      execute ? 'collection-create-and-start' : 'collection-create',
      { data },
    )
    if (code !== 200) return feedback.error(message)
    emit('refresh')
    feedback.success(execute ? '任务已创建并开始执行' : '任务已保存')
    cancelHandle()
  } catch (error) {
    feedback.error(error instanceof Error ? error.message : String(error))
  } finally {
    submitting.value = false
  }
}
defineExpose({ formData, mode, openDialog, saveOldFormdata })
</script>

<template>
  <div class="task-page">
    <a-modal
      v-model:open="open"
      :title="formData._id ? '编辑任务' : '新增任务'"
      width="900px"
      destroy-on-close
      :maskClosable="false"
      @cancel="cancelHandle"
    >
      <div class="dialog-content">
        <a-form
          ref="formRef"
          :model="formData"
          layout="vertical"
          :label-col="{ span: 24 }"
          :wrapper-col="{ span: 24 }"
          class="form"
          :disabled="submitting"
        >
          <section>
            <h3 class="section-title">基础信息</h3>
            <div class="form-section">
              <a-row :gutter="[16, 16]" class="mb-15">
                <a-col :span="12">
                  <a-form-item
                    label="任务名称"
                    name="taskName"
                    :rules="[
                      { required: true, whitespace: true, message: '请输入任务名称' },
                      { pattern: /^[^\\/:*?\x22<>|]+$/, message: '任务名称不能包含特殊字符' },
                    ]"
                  >
                    <a-input
                      v-model:value="formData.taskName"
                      :maxlength="40"
                      placeholder="请输入任务名称"
                    />
                  </a-form-item>
                </a-col>
                <a-col :span="12">
                  <a-form-item>
                    <template #label
                      ><label class="flex-center"
                        >目标数量<a-tooltip
                          title="按 SPU 计算，同一商品的颜色 SKU 合并为一个 SPU；0 或留空表示不限。"
                          ><QuestionCircleOutlined class="info-icon" /></a-tooltip></label
                    ></template>
                    <a-input-number
                      v-model:value="formData.targetCount"
                      :min="0"
                      :precision="0"
                      placeholder="请输入目标数量"
                    />
                  </a-form-item>
                </a-col>
              </a-row>
              <a-row :gutter="[16, 16]">
                <a-col :span="12">
                  <a-form-item
                    name="targetUrl"
                    :rules="[{ required: true, whitespace: true, message: '请输入 WB 前台链接' }]"
                  >
                    <template #label
                      ><label class="flex-center"
                        >Wildberries 前台链接<a-tooltip
                          title="网址以 https://www.wildberries.ru/ 开头即可。"
                          ><QuestionCircleOutlined class="info-icon" /></a-tooltip></label
                    ></template>
                    <a-input v-model:value="formData.targetUrl" placeholder="请输入URL" />
                  </a-form-item>
                </a-col>
              </a-row>
            </div>
          </section>
          <section>
            <h3 class="section-title">
              自动上架<a-switch v-model:checked="formData.isUseAutoUpGoods" size="small" />
            </h3>
            <div class="form-section">
              <a-radio-group
                v-model:value="mode"
                @change="changeMode"
                :disabled="!formData.isUseAutoUpGoods"
              >
                <a-radio :value="true">单店铺</a-radio><a-radio :value="false">上架配置</a-radio>
              </a-radio-group>
              <a-row v-if="mode" :gutter="[16, 16]" class="mt-15">
                <a-col :span="8"
                  ><a-form-item label="自动上架店铺"
                    ><a-select
                      v-model:value="formData.client_id"
                      @change="changeShop"
                      :disabled="!formData.isUseAutoUpGoods"
                      placeholder="请选择店铺"
                      allow-clear
                      ><a-select-option
                        v-for="shop in shopList"
                        :key="shop.client_id"
                        :value="shop.client_id"
                        >{{ shop.shop_name }}</a-select-option
                      ></a-select
                    ></a-form-item
                  ></a-col
                >
                <a-col :span="8"
                  ><a-form-item label="自动上架仓库"
                    ><a-select
                      v-model:value="formData.warehouse_id"
                      :disabled="!formData.isUseAutoUpGoods || !formData.client_id"
                      placeholder="请选择仓库"
                      allow-clear
                      ><a-select-option
                        v-for="warehouse in warehouses"
                        :key="warehouse.warehouse_id"
                        :value="warehouse.warehouse_id"
                        >{{ warehouse.name }}</a-select-option
                      ></a-select
                    ></a-form-item
                  ></a-col
                >
                <a-col :span="8"
                  ><a-form-item label="自动上架库存"
                    ><a-input-number
                      v-model:value="formData.stock"
                      :disabled="!formData.isUseAutoUpGoods"
                      :min="1"
                      :precision="0"
                      placeholder="请输入库存" /></a-form-item
                ></a-col>
              </a-row>
              <a-row v-else :gutter="[16, 16]" class="mt-15">
                <a-col :span="12"
                  ><a-form-item label="上架配置"
                    ><a-select
                      v-model:value="formData.upDataConfigId"
                      :disabled="!formData.isUseAutoUpGoods"
                      placeholder="请选择上架配置"
                      allow-clear
                      ><a-select-option
                        v-for="config in configList"
                        :key="config._id"
                        :value="config._id"
                        >{{ config.name }}</a-select-option
                      ></a-select
                    ></a-form-item
                  ></a-col
                >
                <a-col :span="12"
                  ><a-button type="link" @click="goConfig">管理上架配置</a-button
                  ><a-button type="link" @click="emit('refreshConfig')">刷新配置</a-button></a-col
                >
              </a-row>
            </div>
          </section>
          <section>
            <h3 class="section-title">商品定价</h3>
            <div class="form-section">
              <a-row :gutter="[16, 16]" class="mb-15"
                ><a-col :span="24"
                  ><a-form-item label="定价模式"
                    ><a-radio-group v-model:value="formData.pricingMode"
                      ><a-radio value="filter">筛选利润率</a-radio
                      ><a-radio value="preset">预设利润率</a-radio></a-radio-group
                    ></a-form-item
                  ></a-col
                ></a-row
              >
              <a-row :gutter="[16, 16]" class="mb-15">
                <a-col :span="12">
                  <a-form-item v-if="formData.pricingMode === 'filter'" label="利润率区间"
                    ><div class="range-input-wrapper">
                      <a-input-number
                        v-model:value="formData.profitMin"
                        :min="0"
                        :max="100"
                        addon-after="%"
                        placeholder="最低利润率"
                      /><span class="separator">至</span
                      ><a-input-number
                        v-model:value="formData.profitMax"
                        :min="0"
                        :max="100"
                        addon-after="%"
                        placeholder="最高利润率"
                      /></div
                  ></a-form-item>
                  <a-form-item v-else label="预设利润率"
                    ><a-input-number
                      v-model:value="formData.myProfitPercent"
                      :min="0"
                      :max="99.99"
                      addon-after="%"
                      placeholder="请输入利润率"
                  /></a-form-item>
                </a-col>
              </a-row>
              <a-row :gutter="[16, 16]">
                <a-col :span="8"
                  ><a-form-item label="国际物流"
                    ><a-select
                      v-model:value="formData.internalExpress"
                      placeholder="请选择物流"
                      allow-clear
                      ><a-select-option
                        v-for="logistics in logisticsSimpleList"
                        :key="logistics.value"
                        :value="logistics.value"
                        >{{ logistics.label }}</a-select-option
                      ></a-select
                    ></a-form-item
                  ></a-col
                >
                <a-col :span="8"
                  ><a-form-item label="国内运费"
                    ><a-input-number
                      v-model:value="formData.rubExpressPrice"
                      :min="0"
                      :precision="2"
                      addon-after="￥"
                      placeholder="请输入国内运费+代贴单" /></a-form-item
                ></a-col>
                <a-col :span="8"
                  ><a-form-item label="其他（提现、货损等）"
                    ><a-input-number
                      v-model:value="formData.elsePercent"
                      :min="0"
                      :max="100"
                      addon-after="%"
                      placeholder="请输入其他费用" /></a-form-item
                ></a-col>
              </a-row>
            </div>
          </section>
          <section>
            <h3 class="section-title">1688货源</h3>
            <div class="form-section">
              <a-row :gutter="[16, 16]" class="mb-15"
                ><a-col :span="24"
                  ><a-form-item label="1688货源优先方式"
                    ><a-radio-group v-model:value="formData.sourceType"
                      ><a-radio value="0">综合</a-radio><a-radio value="1">价格最低</a-radio
                      ><a-radio value="2">销量最高</a-radio></a-radio-group
                    ></a-form-item
                  ></a-col
                ></a-row
              >
              <a-row :gutter="[16, 16]"
                ><a-col :span="24"
                  ><a-form-item label="1688货源服务"
                    ><a-checkbox-group
                      v-model:value="formData.sourceServices"
                      :options="[
                        { label: '一件代发', value: 'dropshipping' },
                        { label: '1件代发包邮', value: 'freeShippingDropshipping' },
                        { label: '包邮', value: 'freeShipping' },
                        { label: '退货包运费', value: 'freeReturn' },
                      ]" /></a-form-item></a-col
              ></a-row>
            </div>
          </section>
          <section>
            <h3 class="section-title">选品条件</h3>
            <div class="form-section custom">
              <a-row :gutter="[16, 16]"
                ><a-col :span="24"
                  ><a-form-item label="品牌类型"
                    ><a-radio-group v-model:value="formData.brandType"
                      ><a-radio value="0">有品牌</a-radio><a-radio value="1">无品牌</a-radio
                      ><a-radio value="2">不限</a-radio></a-radio-group
                    ></a-form-item
                  ></a-col
                ></a-row
              >
              <a-row :gutter="[16, 16]">
                <a-col v-for="range in ranges" :key="range.min" :span="12"
                  ><a-form-item :label="range.label"
                    ><div class="range-input-wrapper">
                      <a-input-number
                        v-model:value="rangeData[range.min]"
                        :min="0"
                        :max="'limit' in range ? range.limit : undefined"
                        :precision="range.precision"
                        :addon-after="range.unit"
                        placeholder="最小值"
                      /><span class="separator">至</span
                      ><a-input-number
                        v-model:value="rangeData[range.max]"
                        :min="0"
                        :max="'limit' in range ? range.limit : undefined"
                        :precision="range.precision"
                        :addon-after="range.unit"
                        placeholder="最大值"
                      /></div></a-form-item
                ></a-col>
              </a-row>
            </div>
          </section>
        </a-form>
      </div>
      <template #footer
        ><a-button :disabled="submitting" @click="cancelHandle">取消</a-button
        ><a-button type="primary" :loading="submitting" @click="saveHandle(false)">保存</a-button
        ><a-button type="primary" :loading="submitting" @click="saveHandle(true)"
          >保存并执行</a-button
        ></template
      >
    </a-modal>
  </div>
</template>

<style scoped lang="scss">
@use './task-dialog.scss';
</style>
