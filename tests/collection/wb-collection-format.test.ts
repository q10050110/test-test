import { test } from 'node:test'
import assert from 'node:assert/strict'
import { formatWbCollection } from '../../electron/services/wb/collection-format.services.js'

const attrs = [
  { name: 'Пол', charcID: 115032 },
  { name: 'Цвет', charcID: 14177449 },
  { name: 'Материал', charcID: 14177450 },
  { name: 'Количество', charcID: 10, charcType: 4 },
  { name: 'Дополнение', charcID: 11 },
]
const raw = (id: string, color: string, name = 'title') => ({
  goods_id: id,
  nm_id: Number(id),
  imt_id: 900,
  subject_id: 1666,
  subject_root_id: 723,
  name,
  description: 'description',
  brand_name: 'brand',
  weight: 0.2,
  dimensions: { length: 30, width: 20, height: 10 },
  images: [`${id}-main.webp`, `${id}-extra.webp`],
  sizes_table: [{ wbSize: 'M', techSize: '40', price: '694 ₽' }],
  options: [
    { name: 'Пол', value: 'унисекс' },
    { name: 'Цвет', value: color },
    { name: 'Материал', value: 'хлопок; полиэстер' },
    { name: 'Количество', value: '0' },
    { name: 'Длина упаковки', value: '30 см' },
    { name: 'weight', charc_type: 4, value: 0.2 },
  ],
})

test('WB collection matches the supplied record shape with shared formData and individual SKU attributes', () => {
  const first = raw('123', 'черный', 'first title'),
    second = raw('124', 'синий', 'second title')
  second.options.push({ name: 'Дополнение', value: 'только второй' })
  const source = [first, second]
  const before = structuredClone(source)
  const data = formatWbCollection(source, attrs, {
    url: 'wb-link',
    '1688link': 'source-link',
    sourcePrice: 0,
  })
  assert.equal(data.name, null)
  assert.equal(data.goods_id, '123')
  assert.equal(data.collect_type, 'WB')
  assert.equal(data.collect_url, 'wb-link')
  assert.equal(data.spb_site, 'WB')
  assert.equal(data.goods_purchase_cost, 0)
  assert.deepEqual(data.formData, {
    imtID: 900,
    subject_id: [723, 1666],
    brand_name: 'brand',
    description: 'description',
    length: 30,
    width: 20,
    height: 10,
    '115032': ['унисекс'],
    '14177450': ['хлопок', ' полиэстер'],
    '10': 0,
  })
  assert.deepEqual(data.skus[0]!['14177449'], ['черный'])
  assert.deepEqual(data.skus[1]!['14177449'], ['синий'])
  assert.deepEqual(data.skus[1]!['11'], ['только второй'])
  assert.equal(data.skus[0]!.name, 'first title')
  assert.equal(data.skus[0]!.primary_image, '123-main.webp')
  assert.deepEqual(data.skus[0]!.images, ['123-extra.webp'])
  assert.equal(data.skus[0]!.nmID, 123)
  assert.equal(data.skus[0]!.weight, 0.2)
  assert.equal(data.skus[0]!.origin_price, '694 ₽')
  assert.match(data.skus[0]!.create_sku_id, /^[a-f0-9]{32}$/)
  assert.notEqual(data.skus[0]!.create_sku_id, data.skus[1]!.create_sku_id)
  assert.deepEqual(data.origin_data, {
    skus: data.skus,
    formData: data.formData,
    name: null,
    des: null,
  })
  assert.deepEqual(source, before)
  data.skus[0]!['14177449'][0] = 'changed'
  data.formData['115032'][0] = 'changed'
  assert.deepEqual(data.origin_data.skus[0]!['14177449'], ['черный'])
  assert.deepEqual(data.origin_data.formData['115032'], ['унисекс'])
})

test('WB collection keeps variant packaging in SKU fields and shared titles in formData', () => {
  const first = raw('123', 'черный'),
    second = raw('124', 'синий')
  second.dimensions.length = 40
  second.options.find((option) => option.name === 'Количество')!.value = '1,5 кг'
  const data = formatWbCollection([first, second], attrs, {})
  assert.equal(data.name, 'title')
  assert.equal(data.formData.name, 'title')
  assert.equal(data.formData.length, undefined)
  assert.equal(data.skus[0]!.length, 30)
  assert.equal(data.skus[1]!.length, 40)
  assert.equal(data.skus[0]!['10'], 0)
  assert.equal(data.skus[1]!['10'], 1.5)
  assert.equal(data.skus[0]!.name, undefined)
  assert.deepEqual(data.skus[0]!.options, first.options)
})

test('WB collection refuses missing SKU/size data instead of creating an empty export', () => {
  assert.throws(() => formatWbCollection([], attrs, {}), /尺码数据/)
  assert.throws(() => formatWbCollection([{ goods_id: '123' }], attrs, {}), /尺码数据/)
})
