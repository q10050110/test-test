<script setup lang="ts">
import type { FormInstance } from 'ant-design-vue'
import { QuestionCircleOutlined, EditOutlined } from '@ant-design/icons-vue'
import type { Task, ShopList, ConfigList, LogisticsSimpleList } from '@/types/selectGoods'
import { isWbListUrl } from '../../../../electron/services/collection/platform'
import {
  wbPricingForDialog,
  wbPricingPayload,
} from '../../../../electron/services/wb/task-settings'
import { taskSourceServices } from '../../../../electron/services/collection/source-settings'
import feedback from '@/utils/feedback'
import PricingSourceFields from './pricingSourceFields.vue'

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
  sourceType: '0',
  sourceService: [],
  brandType: '2',
  pricingMode: 'price',
  basePriceType: 'originSale',
  rejustType: 'fixed',
  isUseAutoUpGoods: false,
})
const formData = ref<Task>(defaults())
const open = ref(false)
const mode = ref(true)
const submitting = ref(false)
const autoUpConfirming = ref(false)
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
  () =>
    props.shopList.find((shop) => String(shop.client_id) === String(formData.value.client_id))
      ?.warehouse ?? [],
)
const cancelHandle = () => {
  open.value = false
  formData.value = defaults()
  mode.value = true
  formRef.value?.clearValidate()
}
const openDialog = () => {
  formData.value = {
    ...defaults(),
    ...formData.value,
    ...wbPricingForDialog(formData.value),
    sourceType: String(formData.value.sourceType ?? '0'),
    sourceService: taskSourceServices(formData.value),
    warehouse_id: formData.value.warehouse_id ?? undefined,
    platform: 'WB',
  }
  // 任务接口和店铺接口的 ID 可能分别为字符串和数字，回填为选项的实际值。
  if (formData.value.warehouse_id != null) {
    const selected = warehouses.value.find(
      (item) => String(item.warehouse_id) === String(formData.value.warehouse_id),
    )
    if (selected) formData.value.warehouse_id = selected.warehouse_id
  }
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

const autoUpHandle = async (value: boolean | string | number) => {
  if (submitting.value || autoUpConfirming.value) return
  if (!value) {
    formData.value.isUseAutoUpGoods = false
    return
  }
  const task = formData.value
  autoUpConfirming.value = true
  try {
    const confirmed = await feedback.confirm(
      '系统将在任务结束后，自动将符合条件的商品，全部上架到指定店铺，请谨慎操作！！',
      { title: '是否将商品自动上架到店铺 ？' },
    )
    if (confirmed && open.value && formData.value === task) task.isUseAutoUpGoods = true
  } finally {
    autoUpConfirming.value = false
  }
}

const saveHandle = async (execute: boolean) => {
  if (submitting.value) return
  try {
    await formRef.value?.validate()
  } catch {
    feedback.error('请完善表单报错项')
    return
  }
  if (!isWbListUrl(formData.value.targetUrl.trim()))
    return feedback.error('请输入 www.wildberries.ru 域名的 HTTPS 链接')
  for (const range of ranges) {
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
    if (mode.value && !formData.value.client_id) return feedback.error('请选择自动上架店铺')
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
      upMode: undefined,
      rejustType: undefined,
      rejustValue: undefined,
      targetProfitPercent: undefined,
      targetProfitPercentMax: undefined,
      ...wbPricingPayload(formData.value),
      // 显式清空选填项，避免 JSON 省略 undefined 后服务端保留旧值。
      warehouse_id: formData.value.warehouse_id ?? null,
      stock: formData.value.stock ?? null,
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
                      show-count
                      placeholder="请输入任务名称"
                    />
                  </a-form-item>
                </a-col>
                <a-col :span="12">
                  <a-form-item>
                    <template #label
                      ><label class="flex-center"
                        >目标数量<a-tooltip
                          title="选填，留空表示不限数量；填写后，符合条件的商品数量达到目标时任务结束。"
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
                <a-col :span="24">
                  <a-form-item
                    name="targetUrl"
                    :rules="[
                      {
                        required: true,
                        whitespace: true,
                        message: '请输入有效的 Wildberries HTTPS 链接',
                      },
                    ]"
                  >
                    <template #label
                      ><label class="flex-center"
                        >Wildberries 前台链接<a-tooltip
                          title="支持 WB 商城列表页链接，包括类目链接、店铺链接、搜索结果页链接。"
                          ><QuestionCircleOutlined class="info-icon" /></a-tooltip></label
                    ></template>
                    <a-textarea
                      v-model:value="formData.targetUrl"
                      :rows="3"
                      placeholder="请输入 WB 商城列表页链接"
                    />
                  </a-form-item>
                </a-col>
              </a-row>
            </div>
          </section>
          <section>
            <h3 class="section-title">
              <span>自动上架</span>
              <a-tooltip title="开启后，任务结束后将自动上架所有符合条件的商品">
                <QuestionCircleOutlined class="info-icon" />
              </a-tooltip>
              <a-switch
                :checked="formData.isUseAutoUpGoods"
                :disabled="submitting || autoUpConfirming"
                size="small"
                class="ml-10"
                @change="autoUpHandle"
              />
              <a-tooltip title="自动上架为上品帮erp会员专属功能，上架时会消耗上品帮erp的上架额度">
                <span class="erp-vip-badge">
                  <img src="@/assets/view/vip-logo.png" class="erp-vip-icon" alt="" />
                  上品帮 ERP 会员专属
                </span>
              </a-tooltip>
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
                  ><a-form-item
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
                  ><a-form-item
                    ><a-select
                      v-model:value="formData.warehouse_id"
                      :disabled="!formData.isUseAutoUpGoods || !formData.client_id"
                      placeholder="请选择仓库（选填）"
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
                  ><a-form-item
                    ><a-input-number
                      v-model:value="formData.stock"
                      :disabled="!formData.isUseAutoUpGoods"
                      :min="1"
                      :precision="0"
                      placeholder="请输入库存（选填）" /></a-form-item
                ></a-col>
              </a-row>
              <a-row v-else :gutter="[16, 16]" class="mt-15">
                <a-col :span="24">
                  <a-form-item>
                    <div class="upload-config-row">
                      <a-select
                        v-model:value="formData.upDataConfigId"
                        class="upload-config-select"
                        :disabled="!formData.isUseAutoUpGoods"
                        placeholder="请选择上架配置"
                        allow-clear
                        @dropdown-visible-change="emit('refreshConfig')"
                      >
                        <a-select-option
                          v-for="config in configList"
                          :key="config._id"
                          :value="config._id"
                          >{{ config.name }}</a-select-option
                        >
                      </a-select>
                      <div class="auto-col">
                        <a-button type="link" @click="goConfig">
                          <template #icon><EditOutlined /></template>
                          修改配置
                        </a-button>
                        <a-tooltip
                          title="跳转到默认浏览器打开ERP修改上架配置，请确保登录的账号一致。修改配置后请重新选择上架配置获取最新数据。"
                        >
                          <QuestionCircleOutlined class="info-icon" />
                        </a-tooltip>
                      </div>
                    </div>
                  </a-form-item>
                </a-col>
              </a-row>
            </div>
          </section>
          <PricingSourceFields
            v-model="formData"
            platform="WB"
            :logistics-simple-list="logisticsSimpleList"
          />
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
