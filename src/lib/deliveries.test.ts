import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  brandKey,
  defaultDelivery,
  oldListHref,
  parseDeliveryKey,
} from './deliveries'

const id = '3f2b8a52-7f0e-4c55-9a53-0b6f3d0a1c11'

describe('«Размещения»: что выбрано', () => {
  it('ключ читается обратно, чужое значение — нет', () => {
    assert.deepEqual(parseDeliveryKey(brandKey(id)), { brandId: id })
    assert.deepEqual(parseDeliveryKey(brandKey(null)), { brandId: null })
    assert.deepEqual(parseDeliveryKey(id), { orderId: id })
    for (const bad of ['', 'brand:', 'brand:1', "1' or 1=1"]) {
      assert.equal(parseDeliveryKey(bad), null, bad)
    }
  })

  it('по умолчанию — где ждут факта, иначе первый', () => {
    const [a, b] = [{ waiting: 0 }, { waiting: 2 }]
    assert.equal(defaultDelivery([a, b]), b)
    assert.equal(defaultDelivery([a]), a)
    assert.equal(defaultDelivery([]), null)
  })

  it('старая ссылка с фильтрами ведёт в таблицу, выбранный заказ — нет', () => {
    assert.equal(
      oldListHref({ month: 'all', verdict: 'waiting', page: '2' }),
      '/facts/list?month=all&verdict=waiting&page=2',
    )
    assert.equal(oldListHref({}), null)
    assert.equal(oldListHref({ page: '2' }), null)
    assert.equal(oldListHref({ order: id, month: 'all' }), null)
  })
})
