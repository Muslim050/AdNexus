import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { MAX_PACKAGE_ITEMS, readPackageItems, unitCount } from './packages'

const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'
const row = (over = {}) => ({ formatId: A, quantity: '1', note: '', ...over })
const read = (rows: unknown) => readPackageItems(JSON.stringify(rows))

describe('readPackageItems', () => {
  it('порядок строк, число с пробелами и пометка без лишних пробелов', () => {
    const result = read([
      row({ quantity: '1 000', note: '  Mobile   app ' }),
      row({ formatId: B }),
    ])
    assert.deepEqual(result, {
      ok: true,
      items: [
        { formatId: A, quantity: 1000, note: 'Mobile app', row: 0 },
        { formatId: B, quantity: 1, note: '', row: 1 },
      ],
    })
  })

  it('один формат с разными пометками — две строки', () => {
    assert.equal(
      read([row({ note: 'Mobile' }), row({ note: 'Desktop' })]).ok,
      true,
    )
  })

  it('повтор формата с той же пометкой — ошибка у второй строки', () => {
    const result = read([row({ note: 'Mobile' }), row({ note: 'mobile' })])
    assert.equal(result.ok, false)
    assert.ok(!result.ok)
    assert.deepEqual(Object.keys(result.errors), ['items.1.formatId'])
  })

  it('пустой состав и испорченные данные — ошибка состава, а не сбой', () => {
    for (const raw of ['[]', '', '{', 'null', '{"a":1}', '"x"']) {
      const result = readPackageItems(raw)
      assert.ok(!result.ok, raw)
      assert.deepEqual(Object.keys(result.errors), ['items'], raw)
    }
  })

  it('количество: 1 и максимум можно, 0, дробь, пусто и больше — нет', () => {
    for (const quantity of ['1', '1000000']) {
      assert.equal(read([row({ quantity })]).ok, true, quantity)
    }
    for (const quantity of ['0', '-1', '1,5', '', 'абв', '1000001', null]) {
      const result = read([row({ quantity })])
      assert.ok(!result.ok, String(quantity))
      assert.deepEqual(Object.keys(result.errors), ['items.0.quantity'])
    }
  })

  it('формат не выбран или не uuid — ошибка у строки', () => {
    for (const formatId of ['', 'x', null, 5]) {
      const result = read([row(), row({ formatId })])
      assert.ok(!result.ok)
      assert.deepEqual(Object.keys(result.errors), ['items.1.formatId'])
    }
  })

  it('ошибка — под ключом строки из формы, а не под её номером', () => {
    const result = read([row({ row: 4 }), row({ row: 7, quantity: '0' })])
    assert.ok(!result.ok)
    assert.deepEqual(Object.keys(result.errors), [
      'items.7.formatId',
      'items.7.quantity',
    ])
  })

  it('две невыбранные строки не считаются повтором друг друга', () => {
    const result = read([row({ formatId: '' }), row({ formatId: '' })])
    assert.ok(!result.ok)
    assert.equal(
      result.errors['items.0.formatId'],
      result.errors['items.1.formatId'],
    )
  })

  it('строка-мусор вместо объекта — ошибка, а не исключение', () => {
    assert.equal(read([null]).ok, false)
    assert.equal(read([1]).ok, false)
  })

  it('граница числа строк', () => {
    const many = (n: number) =>
      Array.from({ length: n }, (_, i) => row({ note: String(i) }))
    assert.equal(read(many(MAX_PACKAGE_ITEMS)).ok, true)
    assert.equal(read(many(MAX_PACKAGE_ITEMS + 1)).ok, false)
  })
})

describe('unitCount', () => {
  it('одна единица — без «1 ×», несколько — с множителем', () => {
    assert.equal(unitCount(1, '1 статья'), '1 статья')
    assert.equal(unitCount(2, '1 пост'), '2 × 1 пост')
    assert.equal(unitCount(300, '1000 vCPM'), '300 × 1000 vCPM')
    assert.equal(unitCount(1, ''), '1 шт.')
    assert.equal(unitCount(3, ''), '3 шт.')
  })
})
