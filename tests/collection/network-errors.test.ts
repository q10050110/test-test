import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isProductNetworkError } from '../../electron/services/common/ozon-parse.services.js'
import { TaskTimeoutError } from '../../electron/services/common/task-scope.services.js'
import { VerificationFailedError } from '../../electron/services/common/verification-coordinator.services.js'

test('product network errors recognize renderer TypeError messages and serialized stacks', () => {
  const serialized = 'TypeError: Failed to fetch\n    at <anonymous>:6:34\n    at <anonymous>:16:9'
  for (const error of [
    new TypeError('Failed to fetch'),
    new Error(serialized),
    serialized,
    new Error('fetch failed'),
    new Error('TypeError: fetch failed'),
    new Error('NetworkError when attempting to fetch resource.'),
    new TaskTimeoutError('OZON 接口请求'),
  ]) assert.equal(isProductNetworkError(error), true, String(error))
})

test('verification and unrelated programming errors remain fatal even with network text', () => {
  for (const error of [
    new VerificationFailedError('TypeError: Failed to fetch'),
    new TypeError("Cannot read properties of undefined (reading 'price')"),
    new Error('解析数据异常：TypeError: Failed to fetch'),
    new Error('OZON 请求窗口异常关闭'),
    new Error('Failed to fetchPrice'),
  ]) assert.equal(isProductNetworkError(error), false, String(error))
})
