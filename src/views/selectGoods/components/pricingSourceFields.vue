<script setup lang="ts">
import type { Task, LogisticsSimpleList } from '@/types/selectGoods'
import { QuestionCircleOutlined } from '@ant-design/icons-vue'
import { taskSourceServices } from '../../../../electron/services/collection/source-settings'
import { adjustedSalePrice } from '../../../../electron/services/collection/pricing-settings'
const formData = defineModel<Task>({ required: true })
const props = withDefaults(
  defineProps<{ logisticsSimpleList: LogisticsSimpleList; platform?: 'OZON' | 'WB' }>(),
  { platform: 'OZON' },
)
const adjustmentDirection = ref<'add' | 'subtract'>('add')
watch(
  () => formData.value,
  (task) => {
    adjustmentDirection.value = (task.rejustValue ?? 0) < 0 ? 'subtract' : 'add'
  },
  { immediate: true },
)
const adjustmentAmount = computed({
  get: () =>
    formData.value.rejustValue == null ? undefined : Math.abs(formData.value.rejustValue),
  set: (value: number | undefined | null) => {
    formData.value.rejustValue =
      value == null ? undefined : adjustmentDirection.value === 'subtract' ? -value : value
  },
})
const changeDirection = () => {
  adjustmentAmount.value = adjustmentAmount.value
}
const changePricingMode = () => {
  formData.value.profitMin = undefined
  formData.value.profitMax = undefined
  if (formData.value.pricingMode === 'price') {
    formData.value.myProfitPercent = undefined
    formData.value.basePriceType = 'originSale'
    formData.value.rejustType = 'fixed'
    formData.value.rejustValue = undefined
    adjustmentDirection.value = 'add'
  } else {
    formData.value.basePriceType = undefined
    formData.value.rejustType = undefined
    formData.value.rejustValue = undefined
  }
}
const exampleBase = computed(() =>
  props.platform === 'OZON' && formData.value.basePriceType === 'followMin'
    ? '跟卖最低价'
    : '原商品售价',
)
const examplePrice = computed(() => adjustedSalePrice(100, formData.value))
const selectedServices = computed({
  get: () => taskSourceServices(formData.value),
  set: (values: (string | number | boolean)[]) => {
    formData.value.sourceService = values.map(String)
  },
})
</script>

<template>
  <div class="pricing-source-fields">
    <section>
      <h3 class="section-title">
        <span>商品定价</span>
        <a-tooltip title="选择定价模式，并设置物流、运费和其他费用。">
          <QuestionCircleOutlined class="info-icon" />
        </a-tooltip>
      </h3>
      <div class="form-section">
        <a-row :gutter="[16, 16]" class="mb-15"
          ><a-col :span="24"
            ><a-form-item>
              <template #label>
                <span class="flex-center">
                  定价模式
                  <a-tooltip>
                    <template #title>
                      <div>
                        <strong>按原商品售价定价</strong
                        >：在所选商品售价基础上，按金额或百分比加价、减价；留空按原价。
                      </div>
                      <div><strong>按利润率定价</strong>：根据设定的目标利润率反推建议售价。</div>
                    </template>
                    <QuestionCircleOutlined class="info-icon" />
                  </a-tooltip>
                </span>
              </template>
              <a-radio-group v-model:value="formData.pricingMode" @change="changePricingMode"
                ><a-radio value="price">按原商品售价定价</a-radio
                ><a-radio value="preset">按利润率定价</a-radio></a-radio-group
              ></a-form-item
            ></a-col
          ></a-row
        >
        <div v-if="formData.pricingMode === 'price'" class="price-adjustment">
          <div class="price-adjustment-controls">
            <span>相对于</span>
            <strong v-if="platform === 'WB'">原商品售价</strong>
            <a-select
              v-else
              v-model:value="formData.basePriceType"
              class="price-base-select"
              :options="[
                { label: '商品售价', value: 'originSale' },
                { label: '跟卖最低价', value: 'followMin' },
              ]"
            />
            <a-radio-group
              v-model:value="adjustmentDirection"
              button-style="solid"
              @change="changeDirection"
            >
              <a-radio-button value="add">加价</a-radio-button>
              <a-radio-button value="subtract">减价</a-radio-button>
            </a-radio-group>
            <a-input-number
              v-model:value="adjustmentAmount"
              :min="0"
              :precision="2"
              class="price-adjustment-value"
              placeholder="留空按原价"
            />
            <a-radio-group v-model:value="formData.rejustType" button-style="solid">
              <a-radio-button value="fixed">¥</a-radio-button>
              <a-radio-button value="precent">%</a-radio-button>
            </a-radio-group>
          </div>
          <div class="price-example">
            示例&nbsp; {{ exampleBase }} ¥100 <span class="price-example-arrow">→</span>
            <strong>我的售价 ¥{{ examplePrice }}</strong>
          </div>
        </div>
        <a-row :gutter="[16, 16]">
          <a-col v-if="formData.pricingMode === 'preset'" :span="12">
            <a-form-item
              label="预设利润率"
              name="myProfitPercent"
              :rules="[
                {
                  required: true,
                  type: 'number',
                  message: '请填写预设利润率',
                  trigger: ['change', 'blur'],
                },
              ]"
              ><a-input-number
                v-model:value="formData.myProfitPercent"
                :min="0"
                :max="99.99"
                addon-after="%"
                placeholder="请输入利润率"
            /></a-form-item>
          </a-col>
          <a-col :span="12"
            ><a-form-item
              label="国际物流"
              name="internalExpress"
              :rules="[{ required: true, message: '请选择国际物流', trigger: 'change' }]"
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
          <a-col :span="12"
            ><a-form-item label="国内运费"
              ><a-input-number
                v-model:value="formData.rubExpressPrice"
                :min="0"
                :precision="2"
                addon-after="￥"
                placeholder="请输入国内运费+代贴单" /></a-form-item
          ></a-col>
          <a-col :span="12"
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
            ><a-form-item>
              <template #label>
                <span class="flex-center">
                  1688货源优先方式
                  <a-tooltip title="选择匹配1688货源时的优先方式。">
                    <QuestionCircleOutlined class="info-icon" />
                  </a-tooltip>
                </span>
              </template>
              <a-radio-group v-model:value="formData.sourceType"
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

  :deep(.ant-input-number-group-wrapper),
  :deep(.ant-select),
  .range-input-wrapper {
    width: 100%;
  }

  .range-input-wrapper > :deep(.ant-input-number-group-wrapper) {
    flex: 1;
    min-width: 0;
    width: 0;
  }

  .price-adjustment {
    margin-bottom: 20px;
    padding: 16px;
    border: 1px solid #e1e8f5;
    border-radius: 6px;
    background: #fff;
  }

  .price-adjustment-controls {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 12px;

    :deep(.ant-radio-group) {
      white-space: nowrap;
    }
    :deep(.price-base-select) {
      width: 140px;
    }
    :deep(.price-adjustment-value) {
      width: 132px;
    }
  }

  .price-example {
    margin-top: 12px;
    color: #7c8da8;
    font-size: 12px;

    strong {
      color: #1677ff;
    }
  }

  .price-example-arrow {
    margin: 0 8px;
  }
}
</style>
