import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  taskSourceServices,
  sourceServicePayload,
} from '../../electron/services/collection/source-settings.js'

test('sourceService accepts arrays, single strings, delimited strings and JSON strings for checkbox restoration', () => {
  const expected = ['dropshipping', 'freeReturn']
  for (const value of [
    expected,
    'dropshipping,freeReturn',
    '["dropshipping","freeReturn"]',
    '一件代发，退货包运费',
  ])
    assert.deepEqual(taskSourceServices({ sourceService: value }), expected)
  assert.deepEqual(taskSourceServices({ sourceService: 'freeShipping' }), ['freeShipping'])
  assert.deepEqual(
    taskSourceServices({ sourceService: ['1件代发包邮', 'freeShipping', '1件代发包邮'] }),
    ['freeShipping'],
  )
})

test('removed dropshipping-with-free-shipping values are stripped from legacy settings and submissions', () => {
  for (const value of [
    ['freeShippingDropshipping', 'dropshipping'],
    '1件代发包邮,一件代发',
    '["一件代发包邮","dropshipping"]',
  ]) {
    assert.deepEqual(taskSourceServices({ sourceService: value }), ['dropshipping'])
    assert.deepEqual(sourceServicePayload({ sourceServices: value }).sourceService, ['dropshipping'])
  }
  assert.deepEqual(sourceServicePayload({ sourceService: ['freeShippingDropshipping'] }).sourceService, [])
})

test('sourceService explicitly clears legacy selections and is the only field submitted', () => {
  for (const value of [[], '', null, '[]']) {
    const data = sourceServicePayload({
      sourceService: value,
      sourceServices: ['freeReturn'],
      taskName: 'task',
    })
    assert.deepEqual(data.sourceService, [])
    assert.equal('sourceServices' in data, false)
    assert.equal(data.taskName, 'task')
  }
  assert.deepEqual(taskSourceServices({ sourceServices: ['freeReturn'] }), ['freeReturn'])
  assert.deepEqual(taskSourceServices({}), [])
})

test('unknown service keys are preserved for explicit runtime rejection rather than silently dropped', () => {
  assert.deepEqual(taskSourceServices({ sourceService: 'future-service' }), ['future-service'])
  assert.deepEqual(taskSourceServices({ sourceService: 'constructor' }), ['constructor'])
})
