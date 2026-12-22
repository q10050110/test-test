import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { createSourceFile, isImportDeclaration, transpileModule, ScriptTarget } from 'typescript'
import { computed, ref } from 'vue'
import { isWbListUrl } from '../../electron/services/collection/platform.js'
import { wbPricingForDialog, wbPricingPayload } from '../../electron/services/wb/task-settings.js'
import { taskSourceServices } from '../../electron/services/collection/source-settings.js'

function dialog(shopList = [{ client_id: 'shop' as string | number, warehouse: [{ warehouse_id: 42, name: '我的仓库' }] }]) {
  const source = readFileSync(new URL('../../src/views/selectGoods/components/wbTaskDialog.vue', import.meta.url), 'utf8')
  const script = createSourceFile('dialog.ts', source.match(/<script setup lang="ts">([\s\S]*?)<\/script>/)![1], ScriptTarget.ES2022)
  const code = transpileModule(script.statements.filter(node => !isImportDeclaration(node)).map(node => node.getText(script)).join('\n'), {
    compilerOptions: { target: ScriptTarget.ES2022 },
  }).outputText
  const calls: any[] = []
  const errors: string[] = []
  const form = runInNewContext(code + '\n({ formData, formRef, openDialog, saveHandle, changeShop, warehouses })', {
    ref, computed, isWbListUrl, wbPricingForDialog, wbPricingPayload, taskSourceServices,
    defineProps: () => ({ shopList, configList: [], logisticsSimpleList: [] }),
    defineEmits: () => () => {}, defineExpose: () => {},
    feedback: { error: (message: string) => errors.push(message), success() {} },
    window: { electronAPI: { invoke: async (channel: string, args: any) => { calls.push({ channel, data: args.data }); return { code: 200 } } } },
  })
  form.formRef.value = { validate: async () => {}, clearValidate() {} }
  return { form, calls, errors }
}

test('WB warehouse options and selected labels survive numeric/string ID differences', () => {
  const { form } = dialog([{ client_id: 42, warehouse: [{ warehouse_id: 123, name: '我的仓库' }] }])
  form.formData.value = { client_id: '42', warehouse_id: '123', pricingMode: 'price' }
  form.openDialog()
  assert.equal(form.warehouses.value.length, 1)
  assert.equal(form.warehouses.value[0].name, '我的仓库')
  assert.equal(form.formData.value.warehouse_id, 123)
})

test('WB save and save-and-execute keep an optional warehouse empty across editing and clearing', async () => {
  for (const execute of [false, true]) {
    const { form, calls, errors } = dialog()
    form.formData.value = { taskName: 'warehouse', targetUrl: 'https://www.wildberries.ru/', platform: 'WB',
      isUseAutoUpGoods: true, client_id: 'shop', pricingMode: 'price', internalExpress: 'logistics' }
    form.openDialog()
    assert.equal(form.formData.value.warehouse_id, undefined)
    await form.saveHandle(execute)
    assert.equal(calls[0].data.warehouse_id, null)
    assert.equal(calls[0].data.stock, null)
    form.formData.value = { ...calls[0].data, _id: 'task' }
    form.openDialog()
    assert.equal(form.formData.value.warehouse_id, undefined)
    form.formData.value.warehouse_id = 42
    await form.saveHandle(execute)
    assert.equal(calls[1].data.warehouse_id, 42)
    form.formData.value = { ...calls[1].data }
    form.openDialog()
    form.changeShop()
    await form.saveHandle(execute)
    assert.equal(calls[2].data.warehouse_id, null)
    assert.equal(errors.length, 0)
  }
})
