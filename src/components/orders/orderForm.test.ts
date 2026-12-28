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
  type OrderPool,
} from '@/lib/orders'
import {
  bannerStock,
  emptyPosition,
  newRequestKey,
  nextDue,
  positionQuote,
  settle,
  shownSlots,
  suggestedDue,
  toRequest,
  shownServices,
  withQuantity,
  withStart,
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
  banner: null,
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
  pools: [],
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

describe('баннер в форме', () => {
  const JAN = { startDate: '2027-01-01', endDate: '2027-01-31' }
  const [CPM, VCPM, BOOST] = ['4', '5', '6'].map(
    (n) => `${n.repeat(8)}-4444-4444-8444-444444444444`,
  )
  const cpm = format(CPM, { kind: 'service', banner: 'cpm' })
  const vcpm = format(VCPM, { kind: 'service', banner: 'vcpm' })
  const pool = (id: string, over: Partial<OrderPool> = {}): OrderPool => ({
    id,
    place: id,
    device: 'mobile',
    viewability: 70,
    formatIds: [CPM, VCPM],
    capacity: [{ ...JAN, impressions: 1_000_000 }],
    booked: [{ ...JAN, load: 400_000 }],
    ...over,
  })
  const catalog: OrderCatalog = {
    formats: [cpm, vcpm, banner],
    packages: [
      {
        id: BOOST,
        name: 'BOOST',
        isActive: true,
        prices: [],
        items: [
          { format: cpm, quantity: 100, note: 'Mobile' },
          { format: cpm, quantity: 100, note: 'Desktop' },
        ],
      },
    ],
    pools: [pool('m'), pool('d', { device: 'desktop' })],
  }
  let last = 0
  const newKey = () => ++last
  /** Позиция с местом и периодом у каждого баннера. */
  const chosen = (
    value: string,
    quantity: string,
    poolId = 'm',
    period = JAN,
  ): PositionState => {
    const p = withTarget(emptyPosition(newKey()), value, catalog, newKey)
    return {
      ...withQuantity(p, quantity, catalog, newKey),
      services: p.services.map((s) => ({
        ...s,
        poolId,
        start: period.startDate,
        due: period.endDate,
      })),
    }
  }
  const stock = (p: PositionState, all = [p]) =>
    bannerStock(p.services[0].key, all, catalog)

  it('ровно остаток помещается, на тысячу больше — нет', () => {
    assert.deepEqual(stock(chosen(`format:${CPM}`, '600')), {
      text: `Свободно на эти дни: ${(600_000).toLocaleString('ru-RU')} показов`,
      short: false,
    })
    const over = stock(chosen(`format:${CPM}`, '601'))
    assert.equal(over?.short, true)
    assert.match(over?.text ?? '', /а нужно 601.000$/)
  })

  it('vCPM: остаток — в видимых показах', () => {
    // 600 000 × 70 % = 420 000 видимых.
    assert.equal(stock(chosen(`format:${VCPM}`, '420'))?.short, false)
    const over = stock(chosen(`format:${VCPM}`, '421'))
    assert.equal(over?.short, true)
    assert.match(over?.text ?? '', /420.000 видимых показов/)
  })

  it('другая позиция этой же формы тратит то же место, соседнее — нет', () => {
    const [a, b] = ['m', 'm'].map((id) => chosen(`format:${CPM}`, '400', id))
    const aside = chosen(`format:${CPM}`, '400', 'd')
    assert.match(stock(a, [a, b])?.text ?? '', /: 200.000 показов/)
    assert.equal(stock(a, [a, b])?.short, true)
    assert.equal(stock(a, [a, aside])?.short, false)
  })

  it('дни без ёмкости — не ноль, а отдельные слова', () => {
    const late = stock(
      chosen(`format:${CPM}`, '1', 'm', {
        startDate: '2027-01-31',
        endDate: '2027-02-02',
      }),
    )
    assert.match(late?.text ?? '', /не внесена: 01.02.2027 — 02.02.2027/)
    assert.equal(late?.short, true)
  })

  it('период длиннее года — говорим сразу, а не после отправки', () => {
    const on = (endDate: string) =>
      stock(
        chosen(`format:${CPM}`, '1', 'm', { startDate: '2027-01-01', endDate }),
      )?.text ?? ''
    assert.match(on('2028-01-02'), /не длиннее 366/)
    assert.match(on('2028-01-01'), /Ёмкость не внесена/)
  })

  it('пока не выбрано всё, об остатке молчим', () => {
    const p = chosen(`format:${CPM}`, '1')
    const but = (over: object) =>
      stock({ ...p, services: p.services.map((s) => ({ ...s, ...over })) })
    assert.equal(but({ poolId: '' }), null)
    assert.equal(but({ start: '' }), null)
    assert.equal(but({ due: '' }), null)
    assert.equal(stock({ ...p, quantity: '' }), null)
  })

  it('другой продукт сбрасывает место и период, даже если баннер тот же', () => {
    const p = chosen(`format:${CPM}`, '600')
    for (const value of [`format:${VCPM}`, `package:${BOOST}`]) {
      const next = withTarget(p, value, catalog, newKey)
      assert.ok(next.services.length)
      for (const s of next.services) {
        assert.deepEqual([s.poolId, s.start, s.due], ['', '', ''])
      }
    }
  })

  it('«С» позже «По» очищает «По», раньше и в тот же день — нет', () => {
    const [s] = chosen(`format:${CPM}`, '1').services
    assert.equal(withStart(s, '2027-02-01').due, '')
    assert.equal(withStart(s, '2027-01-31').due, '2027-01-31')
    assert.equal(withStart(s, '2027-02-01').start, '2027-02-01')
  })

  it('место пропало из прайса или не того устройства — выбор снова пустой', () => {
    const p = chosen(`format:${CPM}`, '1')
    const ids = (over: Partial<OrderCatalog>, position = p) =>
      shownServices(position, { ...catalog, ...over }).map((s) => s.poolId)
    assert.deepEqual(ids({}), ['m'])
    assert.deepEqual(ids({ pools: [pool('d')] }), [''])
    assert.deepEqual(ids({}, chosen(`package:${BOOST}`, '1')), ['m', ''])
  })

  it('чем считает показы, решает прайс: он мог обновиться', () => {
    const p = chosen(`format:${CPM}`, '1')
    const sent = (now: OrderFormat['banner']) => {
      const [s] = toRequest(p, {
        ...catalog,
        formats: [{ ...cpm, banner: now }],
      }).services
      return [s.banner, s.poolId, s.start, s.due]
    }
    assert.deepEqual(sent('vcpm'), ['vcpm', 'm', '2027-01-01', '2027-01-31'])
    assert.deepEqual(sent(null), ['', '', '', '2027-01-31'])
  })

  it('цена — на первый день показа; без него её ещё нет', () => {
    const p = chosen(`format:${CPM}`, '1')
    assert.equal(positionQuote(p, catalog, 0)?.date, '2027-01-01')
    const open = {
      ...p,
      services: p.services.map((s) => ({ ...s, start: '' })),
    }
    assert.equal(positionQuote(open, catalog, 0)?.date, null)
  })
})
