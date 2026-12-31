import assert from 'node:assert/strict'
import { orderBrands } from '@/lib/agencies'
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
import type {
  AdvertiserChoice,
  ContractChoice,
} from '@/components/calendar/BookingFields'
import {
  bannerStock,
  checkAlerts,
  emptyPosition,
  fieldErrors,
  newRequestKey,
  nextDue,
  orderMoney,
  orderStart,
  placesToCheck,
  positionQuote,
  settle,
  shownSlots,
  suggestedDue,
  toRequest,
  shownServices,
  waitingCount,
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

describe('с чего начинается страница заказа', () => {
  const advertiser = (
    id: string,
    over: Partial<AdvertiserChoice> = {},
  ): AdvertiserChoice => ({
    id,
    kind: 'brand',
    name: id,
    status: 'active',
    creativeRequired: false,
    ...over,
  })
  const contract = (
    id: string,
    advertiserId: string,
    brandIds: string[] = [],
  ): ContractChoice => ({
    id,
    advertiserId,
    number: id,
    campaignName: '',
    startDate: null,
    endDate: null,
    paymentDate: null,
    status: 'active',
    discount: '0',
    file: null,
    agencyName: null,
    brandIds,
  })
  const advertisers = [
    advertiser('один'),
    advertiser('два'),
    advertiser('ведомый'),
    advertiser('пустой'),
    advertiser('отключён', { status: 'paused' as AdvertiserChoice['status'] }),
    advertiser('агентство', { kind: 'agency' }),
  ]
  const contracts = [
    contract('к1', 'один'),
    contract('к2', 'два'),
    contract('к3', 'два'),
    contract('к4', 'отключён'),
    contract('к5', 'агентство', ['ведомый']),
  ]
  const OFF = '77777777-7777-4777-8777-777777777777'
  const ONLY = '88888888-8888-4888-8888-888888888888'
  const from = (over: Partial<Parameters<typeof orderStart>[0]>) =>
    orderStart({
      client: '',
      product: '',
      offer: null,
      catalog: {
        ...catalog,
        formats: [
          ...catalog.formats,
          format(OFF, { name: 'Старый', isActive: false }),
          format(ONLY, { name: 'Пакетный', packageOnly: true }),
        ],
      },
      advertisers,
      contracts,
      ...over,
    })
  const offer = {
    id: 'кп',
    number: 5,
    advertiserId: 'два' as string | null,
    campaign: 'Весна',
    rows: [{ kind: 'format' as const, id: POST, units: 3, amount: 700 }],
  }

  it('без параметров — пустая позиция и ни одного пояснения', () => {
    const start = from({})
    assert.deepEqual(
      [start.advertiserId, start.contract, start.notices],
      ['', undefined, []],
    )
    assert.deepEqual(start.positions, [emptyPosition(0)])
  })

  it('клиент подставлен; единственный договор — тоже, из двух выбирает человек', () => {
    const picked = (client: string) => {
      const { advertiserId, contract, notices } = from({ client })
      return [advertiserId, contract?.id, notices.length]
    }
    assert.deepEqual(picked('один'), ['один', 'к1', 0])
    assert.deepEqual(picked('два'), ['два', undefined, 0])
    assert.deepEqual(picked('ведомый'), ['ведомый', 'к5', 0])
  })

  it('дата и время из ссылки — у первой публикации', () => {
    const slots = (over: Parameters<typeof from>[0]) => {
      const { positions, notices } = from(over)
      return [positions[0].slots.map((s) => [s.date, s.time]), notices.length]
    }
    const asked = { product: `format:${POST}`, date: '2027-01-05' }
    assert.deepEqual(slots({ ...asked, time: '14:00' }), [
      [['2027-01-05', '14:00']],
      0,
    ])
    assert.deepEqual(slots(asked), [[['2027-01-05', '10:00']], 0])
    // В пакете выходов несколько: остальные назначают в форме.
    const [first, ...rest] = from({
      ...asked,
      product: `package:${START}`,
      time: '14:00',
    }).positions[0].slots
    assert.deepEqual([first.date, first.time], ['2027-01-05', '14:00'])
    assert.ok(rest.every((s) => s.date === ''))
  })

  it('дату не подставить: публикация пустая, причина названа', () => {
    const product = `format:${POST}`
    for (const [over, reason] of [
      [{ product, date: '2027-02-30', time: '14:00' }, /не подошли/],
      [{ product, date: '2027-01-05', time: '25:00' }, /не подошли/],
      [{ product, time: '14:00' }, /не подошли/],
      [{ date: '2027-01-05', time: '14:00' }, /сначала выберите продукт/],
      [
        { product: `format:${BANNER}`, date: '2027-01-05' },
        /нет времени выхода/,
      ],
      [{ offer, date: '2027-01-05', time: '14:00' }, /из КП/],
    ] as const) {
      const { positions, notices } = from(over)
      assert.equal(notices.length, 1)
      assert.match(notices[0], reason)
      assert.ok(positions[0].slots.every((s) => s.date === ''))
    }
  })

  it('неподходящий клиент: поле пустое, причина названа', () => {
    for (const [client, reason] of [
      ['агентство', /агентство. Выберите бренд, который оно ведёт/],
      ['отключён', /отключён/],
      ['пустой', /нет договора/],
      ['чужой', /не найден/],
      ['<script>', /не найден/],
    ] as const) {
      const start = from({ client })
      assert.equal(start.advertiserId, '', client)
      assert.equal(start.contract, undefined, client)
      assert.equal(start.notices.length, 1, client)
      assert.match(start.notices[0], reason)
    }
  })

  it('в списке — только те, кому можно оформить заказ', () => {
    assert.deepEqual(
      orderBrands(advertisers, contracts).map((a) => a.id),
      ['один', 'два', 'ведомый'],
    )
  })

  it('продукт подставлен с наименьшим количеством и строками под даты', () => {
    const one = from({ product: `format:${BANNER}` })
    assert.deepEqual(
      [one.positions[0].quantity, one.positions[0].services.length],
      ['300', 1],
    )
    const pack = from({ product: `package:${START}` })
    const [p] = pack.positions
    assert.deepEqual([p.slots.length, p.services.length], [1, 1])
    // Следующий ключ не повторит выданные: по ним возвращаются ошибки.
    const used = [...p.slots, ...p.services].map((s) => s.key)
    assert.equal(new Set(used).size, 2)
    assert.equal(pack.lastKey, Math.max(...used))
    assert.deepEqual([...one.notices, ...pack.notices], [])
  })

  it('неподходящий продукт: позиция пустая, причина названа', () => {
    for (const [product, reason] of [
      [`format:${OFF}`, /«Старый» заказать нельзя/],
      [`format:${ONLY}`, /«Пакетный» заказать нельзя/],
      [`format:${START}`, /не найден/],
      [`package:${POST}`, /не найден/],
      [`foo:${POST}`, /не найден/],
      [`format:${POST}:1`, /не найден/],
      [POST, /не найден/],
      ['format:', /не найден/],
    ] as const) {
      const start = from({ product, client: 'один' })
      assert.deepEqual(start.positions, [emptyPosition(0)], product)
      assert.equal(start.notices.length, 1, product)
      assert.match(start.notices[0], reason)
      // Клиенту чужая ошибка не мешает.
      assert.equal(start.advertiserId, 'один')
    }
  })

  it('КП важнее клиента и продукта из ссылки', () => {
    const start = from({
      offer,
      client: 'один',
      product: `package:${START}`,
    })
    assert.equal(start.advertiserId, 'два')
    const [p] = start.positions
    assert.deepEqual(
      [start.positions.length, p.target, p.quantity, p.amount, p.slots.length],
      [1, `format:${POST}`, '3', '700', 3],
    )
    assert.deepEqual(start.notices, [])
  })

  it('клиент КП — агентство, новый или без договора: его выбирают в форме', () => {
    for (const advertiserId of [null, 'агентство', 'пустой', 'чужой']) {
      const start = from({
        offer: { ...offer, advertiserId },
        client: 'один',
      })
      assert.equal(start.advertiserId, '', String(advertiserId))
      assert.equal(start.positions[0].amount, '700')
    }
  })
})

describe('проверка и цена', () => {
  const ready = (value: string, over: Partial<PositionState> = {}) => {
    const { p } = setup(value)
    return {
      ...p,
      services: p.services.map((s) => ({ ...s, due: '2027-01-20' })),
      ...over,
    }
  }
  const money = (positions: PositionState[], discount = 10) =>
    orderMoney(positions.map((p) => positionQuote(p, catalog, discount)))

  it('прайс − скидка + своя цена = к оплате', () => {
    const zero = { price: null, discount: 0, manual: 0, total: 0 }
    assert.deepEqual(money([]), { ...zero, counted: 0, uncounted: 0 })
    assert.deepEqual(money([emptyPosition(0)]), {
      ...zero,
      counted: 0,
      uncounted: 1,
    })
    const post = ready(`format:${POST}`)
    assert.deepEqual(money([post]), {
      price: 1000,
      discount: 100,
      manual: 0,
      total: 900,
      counted: 1,
      uncounted: 0,
    })
    // Скидка на пакет и на вписанную сумму не действует.
    const all = money([
      post,
      ready(`package:${START}`),
      ready(`format:${POST}`, { amount: '1200' }),
      ready(`format:${POST}`, { amount: '0' }),
      emptyPosition(9),
    ])
    assert.deepEqual(all, {
      price: 8000,
      discount: 100,
      manual: -800,
      total: 7100,
      counted: 4,
      uncounted: 1,
    })
    assert.equal(all.price! - all.discount + all.manual, all.total)
  })

  it('цены на дату нет, вписана своя: прайс неизвестен, а не ноль', () => {
    const p = ready(`format:${POST}`, { amount: '500' })
    const early = {
      ...p,
      slots: p.slots.map((s) => ({ ...s, date: '2026-12-31' })),
    }
    const { price, total } = money([early])
    assert.deepEqual([price, total], [null, 500])
  })

  it('копейки в строках сходятся с итогом', () => {
    const all = money(
      Array.from({ length: 3 }, () =>
        ready(`format:${POST}`, { amount: '0,1' }),
      ),
      0,
    )
    assert.deepEqual([all.manual, all.total], [-2999.7, 0.3])
  })

  it('спрашиваем только о назначенных местах, сумма тут ни при чём', () => {
    const p = ready(`format:${POST}`)
    const blank = { ...p, slots: p.slots.map((s) => ({ ...s, date: '' })) }
    assert.equal(placesToCheck([], catalog), '')
    assert.equal(placesToCheck([emptyPosition(0), blank], catalog), '')
    const body = placesToCheck([blank, p], catalog)
    assert.equal(JSON.parse(body).length, 1)
    assert.equal(placesToCheck([{ ...p, amount: '5' }], catalog), body)
    const moved = { ...p, slots: p.slots.map((s) => ({ ...s, time: '11:00' })) }
    assert.notEqual(placesToCheck([moved], catalog), body)
  })

  it('сколько ещё назначить: даты и сроки', () => {
    const p = ready(`package:${START}`)
    assert.equal(waitingCount([p, emptyPosition(9)], catalog), 0)
    const bare = {
      ...p,
      slots: p.slots.map((s) => ({ ...s, date: '' })),
      services: p.services.map((s) => ({ ...s, due: '' })),
    }
    assert.equal(waitingCount([bare, p], catalog), 2)
  })

  describe('ошибки у полей', () => {
    const p = ready(`package:${START}`)
    const slot = `slots.${p.slots[0].key}`
    const service = `services.${p.services[0].key}`
    const moved = {
      ...p,
      slots: p.slots.map((s) => ({ ...s, date: '2027-01-05' })),
    }
    const as = (...positions: PositionState[]) => ({
      positions,
      fields: { campaignName: '' },
    })
    const free = { status: 'done', blocked: {}, over: {} } as const
    const failed = { status: 'failed' } as const

    it('ответ сервера держится, пока строку не поправили', () => {
      const errors = { [`${slot}.time`]: 'Занято', campaignName: 'Укажите' }
      assert.deepEqual(fieldErrors(errors, as(p), as(p), failed), errors)
      assert.deepEqual(fieldErrors(errors, as(p), as(moved), failed), {
        campaignName: 'Укажите',
      })
      // Позицию убрали — и ошибки её больше нет.
      assert.deepEqual(fieldErrors(errors, as(p), as(), failed), {
        campaignName: 'Укажите',
      })
    })

    it('поправили поле шапки или позиции — его ошибка уходит, остальные нет', () => {
      const errors = {
        campaignName: 'Укажите',
        managerId: 'Выберите',
        [`positions.${p.row}.target`]: 'Выберите',
        [`positions.${p.row}.amount`]: 'Число',
      }
      const fixed = {
        positions: [{ ...p, amount: '5' }],
        fields: { campaignName: 'Весна' },
      }
      assert.deepEqual(fieldErrors(errors, as(p), as(p), failed), errors)
      assert.deepEqual(Object.keys(fieldErrors(errors, as(p), fixed, failed)), [
        'managerId',
        `positions.${p.row}.target`,
      ])
    })

    it('о местах точнее знает живая проверка, о ролике и сроке — нет', () => {
      const errors = {
        [`${slot}.time`]: 'Занято',
        [`${slot}.file`]: 'Нужен ролик',
        [`${service}.due`]: 'Раньше начала',
      }
      assert.deepEqual(fieldErrors(errors, as(p), as(p), free), {
        [`${slot}.file`]: 'Нужен ролик',
        [`${service}.due`]: 'Раньше начала',
      })
      assert.deepEqual(fieldErrors(errors, as(p), as(p), failed), errors)
      // Файл грузят отдельно от даты.
      assert.deepEqual(fieldErrors(errors, as(p), as(moved), free), {
        [`${slot}.file`]: 'Нужен ролик',
        [`${service}.due`]: 'Раньше начала',
      })
    })

    it('занятое место видно у поля до отправки', () => {
      const blocked = { [`${slot}.time`]: 'Занято' }
      const check = { ...free, blocked }
      assert.deepEqual(fieldErrors(undefined, undefined, as(p), check), blocked)
    })
  })

  it('предупреждение называет позицию и публикацию', () => {
    const { p } = setup(`format:${POST}`, '2')
    const pack = { ...ready(`package:${START}`), row: 50 }
    const far = {
      ...pack,
      slots: pack.slots.map((s) => ({ ...s, key: 51 })),
      services: pack.services.map((s) => ({ ...s, key: 52 })),
    }
    const text = (key: string) => checkAlerts({ [key]: 'Занято' }, [p, far])
    assert.deepEqual(text(`slots.${p.slots[1].key}.time`), [
      'Позиция 1, публикация 2. Занято',
    ])
    assert.deepEqual(text('slots.51'), ['Позиция 2, публикация 1. Занято'])
    assert.deepEqual(text('services.52.pool'), ['Позиция 2. Занято'])
    assert.deepEqual(text('positions.50'), ['Позиция 2. Занято'])
    assert.deepEqual(text('slots.999.time'), ['Занято'])
  })
})
