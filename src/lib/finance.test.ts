import assert from 'node:assert/strict'
import { it } from 'node:test'
import { addTotals, groupByClient, type ContractRow } from './finance'

const row = (over: Partial<ContractRow>): ContractRow => ({
  contractId: 'c1',
  isAgency: false,
  brands: '',
  number: '1',
  campaignName: '',
  paymentDate: null,
  advertiserId: 'a',
  advertiserName: 'А',
  advertiserLogo: null,
  advertiserColor: null,
  total: 0,
  requests: 0,
  paid: 0,
  left: 0,
  advance: 0,
  late: 0,
  lateDays: 0,
  undated: 0,
  ...over,
})

it('итоги складываются до тийина, пустой список — нули', () => {
  assert.deepEqual(addTotals([]), {
    total: 0,
    requests: 0,
    paid: 0,
    left: 0,
    advance: 0,
    late: 0,
    lateDays: 0,
    undated: 0,
  })
  // Дни не складываются: важна самая давняя просрочка.
  assert.equal(
    addTotals([row({ lateDays: 3 }), row({ lateDays: 10 })]).lateDays,
    10,
  )
  const s = addTotals([row({ total: 0.1 }), row({ total: 0.2, left: 0.2 })])
  assert.deepEqual([s.total, s.left], [0.3, 0.2])
})

it('договоры — по клиентам, брони без клиента отдельно', () => {
  const clients = groupByClient([
    row({ total: 1 }),
    row({ contractId: 'c2', advertiserId: 'b', advertiserName: 'Б', total: 5 }),
    row({ contractId: null, number: null, total: 2 }),
    row({ contractId: null, advertiserId: null, advertiserName: null }),
  ])
  assert.deepEqual(
    clients.map((c) => [c.name, c.contracts.length, c.totals.total]),
    [
      ['А', 2, 3],
      ['Б', 1, 5],
      [null, 1, 0],
    ],
  )
})
