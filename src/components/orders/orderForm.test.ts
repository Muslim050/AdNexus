import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { isUuid } from '@/lib/packages'
import {
  orderTotal,
  quote,
  readPositions,
  resolveTargets,
  totalRefusal,
  type OrderCatalog,
  type OrderFormat,
} from '@/lib/orders'
import {
  emptyPosition,
  newRequestKey,
  nextDue,
  positionQuote,
  settle,
  shownSlots,
  suggestedDue,
  toRequest,
  withQuantity,
  withTarget,
  type PositionState,
} from './orderForm'

const POST = '11111111-1111-4111-8111-111111111111'
const BANNER = '22222222-2222-4222-8222-222222222222'
const START = '33333333-3333-4333-8333-333333333333'

const format = (id: string, over: Partial<OrderFormat>): OrderFormat => ({
  id,
  name: id,
  category: '',
  unit: '',
  color: '#000000',
  channel: null,
  kind: 'slot',
  slotsPerUnit: 1,
  minQuantity: 1,
  packageOnly: false,
  isActive: true,
  impressions: 0,
  pricePerImpression: '0',
  prices: [{ price: '1000', validFrom: '2027-01-01' }],
  ...over,
})
const post = format(POST, {})
const banner = format(BANNER, { kind: 'service', minQuantity: 300 })
const catalog: OrderCatalog = {
  formats: [post, banner],
  packages: [
    {
      id: START,
      name: 'START',
      isActive: true,
      prices: [{ price: '5000', validFrom: '2027-01-01' }],
      items: [
        { format: post, quantity: 1, note: '' },
        { format: banner, quantity: 90, note: 'Mobile' },
      ],
    },
  ],
}

/** Позиция с назначенными датами: 1-й выход — 1 января, 2-й — 2-го… */
function setup(value: string, quantity?: string) {
  let last = 0
  const newKey = () => ++last
  let p = withTarget(emptyPosition(0), value, catalog, newKey)
  if (quantity) p = withQuantity(p, quantity, catalog, newKey)
  p = {
    ...p,
    slots: p.slots.map((s, i) => ({ ...s, date: `2027-01-0${i + 1}` })),
  }
  return { p, newKey }
}
const dates = (p: PositionState) => shownSlots(p, catalog).map((s) => s.date)

describe('форма заказа', () => {
  it('выбор позиции ставит минимальное количество и строки под даты и сроки', () => {
    const { p } = setup(`format:${BANNER}`)
    assert.equal(p.quantity, '300')
    assert.deepEqual([p.slots.length, p.services.length], [0, 1])
    const pack = setup(`package:${START}`).p
    assert.deepEqual([pack.slots.length, pack.services.length], [1, 1])
  })

  it('меньше количество — лишние даты не видны и не уходят на сервер', () => {
    const { p, newKey } = setup(`format:${POST}`, '3')
    const less = withQuantity(p, '1', catalog, newKey)
    assert.deepEqual(dates(less), ['2027-01-01'])
    assert.equal(toRequest(less, catalog).slots.length, 1)
  })

  it('пока количество печатают, даты не теряются, а после — уходят', () => {
    const { p, newKey } = setup(`format:${POST}`, '3')
    const typing = ['', '1', '3'].reduce(
      (now, q) => withQuantity(now, q, catalog, newKey),
      p,
    )
    assert.deepEqual(dates(typing), dates(p))
    const settled = settle(withQuantity(p, '1', catalog, newKey), catalog)
    const again = withQuantity(settled, '3', catalog, newKey)
    assert.deepEqual(dates(again), ['2027-01-01', '', ''])
  })

  it('другая позиция сбрасывает свою сумму, количество и лишние даты', () => {
    const { p, newKey } = setup(`format:${POST}`, '3')
    const next = withTarget(
      { ...p, amount: '77' },
      `package:${START}`,
      catalog,
      newKey,
    )
    assert.deepEqual([next.quantity, next.amount], ['1', ''])
    // Пост стоит и в пакете — первая дата к нему и относится.
    assert.deepEqual(dates(next), ['2027-01-01'])
    assert.equal(next.slots.length, 1)
  })

  it('недопечатанные количество и сумма расчёт не роняют', () => {
    const { p, newKey } = setup(`format:${POST}`)
    const q = (over: Partial<PositionState>) =>
      positionQuote({ ...p, ...over }, catalog, 10)?.amount
    assert.equal(q({}), 900)
    assert.equal(q({ quantity: '' }), undefined)
    assert.equal(q({ quantity: '100000000' }), undefined)
    assert.equal(q({ amount: '.' }), 900)
    assert.equal(q({ amount: '5.' }), 5)
    assert.equal(
      withQuantity(p, '999999', catalog, newKey).slots.length,
      p.slots.length,
    )
  })

  it('сервер читает то, что отправила форма', () => {
    const { p } = setup(`package:${START}`)
    const ready = {
      ...p,
      services: p.services.map((s) => ({ ...s, due: '2027-01-20' })),
    }
    const read = readPositions(JSON.stringify([toRequest(ready, catalog)]))
    assert.ok(read.ok)
    assert.equal(read.positions[0].kind, 'package')
    assert.equal(read.positions[0].slots[0].formatId, POST)
  })

  it('форма и сервер считают один и тот же итог', () => {
    const discount = 33.33
    const cases: [string, string, string][] = [
      [`format:${POST}`, '3', ''],
      [`format:${POST}`, '3', '1000,07'],
      [`format:${BANNER}`, '777', ''],
      [`package:${START}`, '2', ''],
      [`package:${START}`, '1', '0,1'],
      [`package:${START}`, '1', '0'],
    ]
    for (const [value, quantity, amount] of cases) {
      const { p } = setup(value, quantity)
      const ready = {
        ...p,
        amount,
        services: p.services.map((s) => ({ ...s, due: '2027-01-20' })),
      }
      const seen = orderTotal([positionQuote(ready, catalog, discount)])
      const read = readPositions(JSON.stringify([toRequest(ready, catalog)]))
      assert.ok(read.ok, `${value} × ${quantity}`)
      const found = resolveTargets(read.positions, catalog)
      assert.ok(found.ok, `${value} × ${quantity}`)
      const server = found.positions.map(({ position, target }) =>
        quote(
          target,
          position.quantity,
          position.slots.map((s) => s.date),
          position.services.map((s) => s.due),
          discount,
          position.amount,
        ),
      )
      assert.notEqual(seen, '')
      assert.equal(totalRefusal(seen, server), null, `${value} ${amount}`)
    }
  })

  it('ключ формы — uuid, каждый раз новый', () => {
    const keys = Array.from({ length: 50 }, newRequestKey)
    assert.ok(keys.every(isUuid))
    assert.equal(new Set(keys).size, 50)
  })
})

it('«Оплатить до» — из договора, прошедшую дату не подставляем', () => {
  const due = (paymentDate: string | null) =>
    suggestedDue({ paymentDate }, '2027-01-10')
  assert.equal(due('2027-01-10'), '2027-01-10')
  assert.equal(due('2027-01-09'), '')
  assert.equal(due(null), '')
  assert.equal(suggestedDue(undefined, '2027-01-10'), '')
})

it('другой договор меняет срок, только если его не вписали сами', () => {
  const [first, second, past] = ['2027-02-01', '2027-03-01', '2027-01-01'].map(
    (paymentDate) => ({ paymentDate }),
  )
  const next = (
    due: string,
    from: typeof first | undefined,
    to: typeof first | undefined,
  ) => nextDue(due, from, to, '2027-01-10')
  assert.equal(next('', undefined, first), '2027-02-01')
  assert.equal(next('2027-02-01', first, second), '2027-03-01')
  assert.equal(next('2027-02-01', first, past), '')
  assert.equal(next('', past, second), '2027-03-01')
  // Своя дата и убранная дата остаются.
  assert.equal(next('2027-02-15', first, second), '2027-02-15')
  assert.equal(next('', first, second), '')
})
