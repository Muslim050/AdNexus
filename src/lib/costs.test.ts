import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { costResult, isCostCategory } from './costs'

const cost = (orderId: string, amount: string, approved = true) => ({
  orderId,
  amount,
  approvedAt: approved ? '2026-12-01T00:00:00.000Z' : null,
})

describe('начислено минус затраты', () => {
  it('записей нет — результата нет, а не ноль затрат', () => {
    assert.equal(costResult([{ id: 'a', total: 100 }], []), null)
  })

  it('неподтверждённые вычитает, но называет отдельно', () => {
    assert.deepEqual(
      costResult(
        [{ id: 'a', total: 1000 }],
        [cost('a', '100.10'), cost('a', '200.20', false)],
      ),
      {
        charged: 1000,
        spent: 300.3,
        pending: 200.2,
        result: 699.7,
        unknown: 0,
      },
    )
  })

  it('заказ без затрат в расчёт не берёт, а считает отдельно', () => {
    const money = costResult(
      [
        { id: 'a', total: 1000 },
        { id: 'b', total: 5000 },
      ],
      [cost('a', '400')],
    )
    assert.equal(money?.charged, 1000)
    assert.equal(money?.result, 600)
    assert.equal(money?.unknown, 1)
  })

  it('затраты больше начисленного — результат с минусом', () => {
    assert.equal(
      costResult([{ id: 'a', total: 100 }], [cost('a', '150')])?.result,
      -50,
    )
  })
})

it('категория — только из списка', () => {
  assert.ok(isCostCategory('production'))
  for (const wrong of ['', 'toString', 'зарплата'])
    assert.ok(!isCostCategory(wrong))
})
