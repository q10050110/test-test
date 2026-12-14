<script setup lang="ts">
import type { Task, LogisticsSimpleList } from '@/types/selectGoods'
import { taskSourceServices } from '../../../../electron/services/collection/source-settings'
const formData = defineModel<Task>({ required: true })
const selectedServices = computed({
  get: () => taskSourceServices(formData.value),
  set: (values: (string | number | boolean)[]) => { formData.value.sourceService = values.map(String) },
})
defineProps<{ logisticsSimpleList: LogisticsSimpleList }>()
</script>

<template>
  <div class="pricing-source-fields">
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
                v-model:value="selectedServices"
                :options="[
                  { label: '一件代发', value: 'dropshipping' },
                  { label: '1件代发包邮', value: 'freeShippingDropshipping' },
                  { label: '包邮', value: 'freeShipping' },
                  { label: '退货包运费', value: 'freeReturn' },
                ]" /></a-form-item></a-col
        ></a-row>
      </div>
    </section>
  </div>
</template>

<style lang="scss" scoped>
@use './task-dialog.scss';
.pricing-source-fields {
  margin-bottom: 24px;
}
</style>
