import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { createSourceFile, isImportDeclaration, transpileModule, ScriptTarget } from 'typescript'
import { ref, computed, watch, nextTick } from 'vue'
import {
  adjustedSalePrice,
  pricingPayload,
} from '../../electron/services/collection/pricing-settings.js'
import { taskSourceServices } from '../../electron/services/collection/source-settings.js'

// 执行共享表单的实际脚本，验证按钮、输入和任务回填之间的响应式交互。
function pricingForm(task: any) {
  const source = readFileSync(
    new URL('../../src/views/selectGoods/components/pricingSourceFields.vue', import.meta.url),
    'utf8',
  )
  const scriptSource = source.match(/<script setup lang="ts">([\s\S]*?)<\/script>/)![1]
  const sourceFile = createSourceFile('pricing.ts', scriptSource, ScriptTarget.ES2022)
  const script = sourceFile.statements
    .filter((node) => !isImportDeclaration(node))
    .map((node) => node.getText(sourceFile))
    .join('\n')
  const model = ref(task)
  const code = transpileModule(script, {
    compilerOptions: { target: ScriptTarget.ES2022 },
  }).outputText
  return runInNewContext(
    code +
      '\n({ formData, adjustmentDirection, adjustmentAmount, changeDirection, changePricingMode, examplePrice })',
    {
      ref,
      computed,
      watch,
      adjustedSalePrice,
      taskSourceServices,
      defineModel: () => model,
      defineProps: () => ({ logisticsSimpleList: [] }),
      withDefaults: (props: any, defaults: any) => ({ ...defaults, ...props }),
    },
  )
}

test('sale-price form restores subtract, keeps its direction for blank values, and submits signed amounts', async () => {
  const form = pricingForm({ pricingMode: 'price', rejustType: 'fixed', rejustValue: -10 })
  assert.equal(form.adjustmentDirection.value, 'subtract')
  assert.equal(form.adjustmentAmount.value, 10)
  assert.equal(form.examplePrice.value, 90)
  form.adjustmentAmount.value = undefined
  assert.equal(form.examplePrice.value, 100)
  form.adjustmentAmount.value = 20
  assert.equal(pricingPayload(form.formData.value).rejustValue, -20)
  form.adjustmentDirection.value = 'add'
  form.changeDirection()
  assert.equal(form.formData.value.rejustValue, 20)
  assert.equal(form.examplePrice.value, 120)
  form.formData.value = { pricingMode: 'price', rejustType: 'precent', rejustValue: -5 }
  await nextTick()
  assert.equal(form.adjustmentDirection.value, 'subtract')
  assert.equal(form.adjustmentAmount.value, 5)
  assert.equal(form.examplePrice.value, 95)
})

test('switching the two pricing choices clears inactive settings without changing source-service choices', () => {
  const form = pricingForm({
    pricingMode: 'preset',
    myProfitPercent: 20,
    profitMin: 10,
    profitMax: 30,
    sourceType: '2',
    sourceService: ['dropshipping', 'freeShipping'],
  })
  form.formData.value.pricingMode = 'price'
  form.changePricingMode()
  assert.equal(form.formData.value.myProfitPercent, undefined)
  assert.equal(form.formData.value.profitMin, undefined)
  assert.equal(form.formData.value.profitMax, undefined)
  assert.equal(form.formData.value.basePriceType, 'originSale')
  assert.equal(form.formData.value.rejustType, 'fixed')
  assert.equal(pricingPayload(form.formData.value).rejustValue, 0)
  form.formData.value.rejustValue = -10
  form.formData.value.pricingMode = 'preset'
  form.changePricingMode()
  assert.equal(form.formData.value.basePriceType, undefined)
  assert.equal(form.formData.value.rejustType, undefined)
  assert.equal(form.formData.value.rejustValue, undefined)
  assert.equal(form.formData.value.sourceType, '2')
  assert.deepEqual(Array.from(form.formData.value.sourceService), ['dropshipping', 'freeShipping'])
})
