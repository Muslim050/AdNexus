import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  MAX_PUBLICATIONS,
  draftPositions,
  publicationsRefusal,
  amountErrors,
  arrangeSlots,
  bannersOf,
  fileErrors,
  fitSlots,
  orderRefusal,
  orderTotal,
  pricedOn,
  publicationsOf,
  quote,
  readPositions,
  repeatedSlots,
  resolveTargets,
  servicesOf,
  splitAmount,
  totalRefusal,
  type OrderFormat,
  type OrderPackage,
  type OrderPool,
  type OrderPosition,
  type ServiceInput,
  type Target,
} from './orders'

const YEAR = '2027-01-01'
const format = (id: string, over: Partial<OrderFormat> = {}): OrderFormat => ({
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
  pricePerImpression: '0.00',
  prices: [],
  ...over,
})
const at = (price: number, validFrom = YEAR) => [
  { price: price.toFixed(2), validFrom },
]

const article = format('article', { prices: at(12_000_000) })
const post = format('post', { channel: 'TG', prices: at(11_000_000) })
const teaser = format('teaser', { channel: 'TG', packageOnly: true })
const series = format('series', {
  channel: 'TG',
  slotsPerUnit: 10,
  prices: at(8_000_000),
})
const banner = format('banner', {
  kind: 'service',
  minQuantity: 300,
  prices: at(30_000),
})

const pack = (
  items: [OrderFormat, number, string?][],
  over: Partial<OrderPackage> = {},
): OrderPackage => ({
  id: 'pack',
  name: 'START',
  isActive: true,
  prices: at(20_400_000),
  items: items.map(([f, quantity, note = '']) => ({
    format: f,
    quantity,
    note,
  })),
  ...over,
})
const one = (f: OrderFormat): Target => ({ kind: 'format', format: f })
const many = (pkg: OrderPackage): Target => ({ kind: 'package', pkg })
const start = many(
  pack([
    [article, 1],
    [teaser, 1],
  ]),
)
const sum = (list: number[]) =>
  list.reduce((s, n) => s + Math.round(n * 100), 0) / 100

describe('развёртка позиции', () => {
  it('формат: публикация на каждую единицу', () => {
    assert.equal(publicationsOf(one(post), 1).length, 1)
    assert.equal(publicationsOf(one(post), 3).length, 3)
    assert.deepEqual(servicesOf(one(post), 3), [])
  })

  it('серия: столько выходов, сколько в единице', () => {
    assert.equal(publicationsOf(one(series), 1).length, 10)
    assert.equal(publicationsOf(one(series), 2).length, 20)
  })

  it('услуга: одна строка с количеством, без публикаций', () => {
    assert.deepEqual(publicationsOf(one(banner), 300), [])
    assert.deepEqual(servicesOf(one(banner), 300), [
      { format: banner, quantity: 300, note: '' },
    ])
  })

  it('пакет: публикации и услуги по составу, пометки сохраняются', () => {
    const target = many(
      pack([
        [post, 2, 'повтор'],
        [banner, 135, 'Mobile'],
        [banner, 15, 'Desktop'],
      ]),
    )
    assert.deepEqual(
      publicationsOf(target, 1).map((p) => [p.format.id, p.note]),
      [
        ['post', 'повтор'],
        ['post', 'повтор'],
      ],
    )
    assert.deepEqual(
      servicesOf(target, 2).map((s) => [s.quantity, s.note]),
      [
        [270, 'Mobile'],
        [30, 'Desktop'],
      ],
    )
  })

  it('два пакета: состав повторяется целиком', () => {
    assert.deepEqual(
      publicationsOf(start, 2).map((p) => p.format.id),
      ['article', 'teaser', 'article', 'teaser'],
    )
  })
})

describe('splitAmount', () => {
  it('одна публикация получает всё', () => {
    assert.deepEqual(splitAmount(20_400_000, [12_000_000]), [20_400_000])
    assert.deepEqual(splitAmount(5.55, [0]), [5.55])
  })

  it('пропорционально базовым ценам', () => {
    assert.deepEqual(splitAmount(300, [1, 2]), [100, 200])
  })

  it('все базы нулевые — поровну', () => {
    assert.deepEqual(splitAmount(100, [0, 0]), [50, 50])
  })

  it('остаток округления — последней, сумма сходится до тийина', () => {
    assert.deepEqual(splitAmount(100, [1, 1, 1]), [33.33, 33.33, 33.34])
    for (const total of [0, 0.01, 1, 26_600_000, 9_999_999_999_999.99]) {
      for (const weights of [
        [12_000_000, 4_900_000, 0, 0, 2_900_000],
        [1, 1, 1, 1, 1, 1, 1],
        [0.1, 0.2, 0.7],
      ]) {
        const shares = splitAmount(total, weights)
        assert.equal(sum(shares), total)
        assert.ok(shares.every((s) => s >= 0))
      }
    }
  })

  it('публикации без цены остаток не достаётся: её доля — ровно 0', () => {
    assert.deepEqual(splitAmount(100, [1, 1, 1, 0]), [33.33, 33.33, 33.34, 0])
  })

  it('публикаций нет — делить не на что', () => {
    assert.deepEqual(splitAmount(100, []), [])
  })
})

describe('quote', () => {
  it('START: 20 400 000 без скидки, у анонса без цены доля 0', () => {
    const q = quote(start, 1, ['2027-01-12', '2027-01-13'], [], 10)
    assert.deepEqual(q, {
      date: '2027-01-12',
      price: 20_400_000,
      discount: 0,
      amount: 20_400_000,
      shares: [20_400_000, 0],
    })
  })

  it('появилась цена анонса — он сам получает долю', () => {
    const priced = { ...teaser, prices: at(4_000_000) }
    const target = many(
      pack([
        [article, 1],
        [priced, 1],
      ]),
    )
    const q = quote(target, 1, ['2027-01-12', '2027-01-13'], [], 10)
    assert.deepEqual(q.shares, [15_300_000, 5_100_000])
  })

  it('пакет — по самой ранней публикации, а не по первой в списке', () => {
    const pkg = pack(
      [
        [article, 1],
        [teaser, 1],
      ],
      { prices: [...at(100), ...at(200, '2027-02-01')] },
    )
    const q = quote(many(pkg), 1, ['2027-02-03', '2027-01-31'], [], 0)
    assert.equal(q.date, '2027-01-31')
    assert.equal(q.amount, 100)
  })

  it('пакет до начала прайса — цены нет, а не 0', () => {
    const q = quote(start, 1, ['2026-12-31', '2027-01-05'], [], 0)
    assert.equal(q.price, null)
    assert.equal(q.amount, null)
    assert.deepEqual(q.shares, [])
  })

  it('пакет из одних услуг — по самому раннему сроку', () => {
    const q = quote(many(pack([[banner, 300]])), 1, [], ['2027-01-20'], 0)
    assert.deepEqual([q.date, q.amount], ['2027-01-20', 20_400_000])
  })

  it('серия в пакете весит как одна серия, а не по полной цене за выход', () => {
    const target = many(
      pack(
        [
          [article, 1],
          [series, 1],
        ],
        { prices: at(18_000_000) },
      ),
    )
    const dates = Array(11).fill('2027-01-05')
    const { shares } = quote(target, 1, dates, [], 0)
    assert.equal(shares[0], 10_800_000)
    assert.equal(shares[1], 720_000)
    assert.equal(sum(shares), 18_000_000)
  })

  it('отдельный пост: 11 000 000 минус скидка договора', () => {
    const q = quote(one(post), 1, ['2027-01-05'], [], 10)
    assert.deepEqual(
      [q.price, q.discount, q.amount],
      [11_000_000, 10, 9_900_000],
    )
    assert.deepEqual(q.shares, [9_900_000])
  })

  it('несколько отдельных постов — каждый по цене своего дня', () => {
    const f = { ...post, prices: [...at(100), ...at(300, '2027-02-01')] }
    const q = quote(one(f), 2, ['2027-02-01', '2027-01-31'], [], 10)
    assert.equal(q.amount, 360)
    assert.deepEqual(q.shares, [270, 90])
  })

  it('у одного из постов цены на дату нет — суммы нет, вписанную делим поровну', () => {
    const dates = ['2026-12-31', '2027-01-05']
    assert.equal(quote(one(post), 2, dates, [], 0).amount, null)
    assert.deepEqual(quote(one(post), 2, dates, [], 0, 500).shares, [250, 250])
  })

  it('серия — по самому раннему выходу, скидка действует', () => {
    const f = { ...series, prices: [...at(1000), ...at(5000, '2027-01-05')] }
    const dates = arrangeSlots('2027-01-04', '10:00', 10, 'daily').map(
      (s) => s.date,
    )
    const q = quote(one(f), 1, dates, [], 10)
    assert.equal(q.amount, 900)
    assert.deepEqual(q.shares, Array(10).fill(90))
  })

  it('услуга — по сроку и за количество, скидка действует', () => {
    const q = quote(one(banner), 300, [], ['2027-01-20'], 10)
    assert.equal(q.price, 9_000_000)
    assert.equal(q.amount, 8_100_000)
    assert.equal(quote(one(banner), 300, [], ['2026-12-31'], 10).amount, null)
  })

  it('вписанная сумма важнее расчёта, 0 — тоже сумма', () => {
    const dates = ['2027-01-12', '2027-01-13']
    const q = quote(start, 1, dates, [], 0, 15_000_000)
    assert.equal(q.price, 20_400_000)
    assert.deepEqual(q.shares, [15_000_000, 0])
    // Скидку из вписанной суммы не вычитали — в снимок она не идёт.
    assert.equal(quote(one(post), 1, ['2027-01-05'], [], 10, 500).discount, 0)
    assert.equal(quote(start, 1, dates, [], 0, 0).amount, 0)
  })

  it('даты ещё не назначены — считать не от чего', () => {
    assert.equal(quote(start, 1, ['', ''], [], 0).date, null)
    assert.equal(quote(one(post), 2, ['2027-01-05', ''], [], 0).amount, null)
    // У пакета хватает одной: цена уже известна.
    assert.equal(quote(start, 1, ['2027-01-05', ''], [], 0).amount, 20_400_000)
  })
})

describe('orderRefusal', () => {
  const field = (t: Target | undefined, n = 1) => orderRefusal(t, n)?.field

  it('отключённое, ненайденное и «только в пакете» не продаём', () => {
    assert.equal(field(undefined), 'target')
    assert.equal(field(one({ ...post, isActive: false })), 'target')
    assert.equal(field(one(teaser)), 'target')
    assert.equal(
      field(many({ ...pack([[post, 1]]), isActive: false })),
      'target',
    )
    assert.equal(field(many(pack([]))), 'target')
    const off = many(pack([[{ ...post, isActive: false }, 1]]))
    assert.match(orderRefusal(off, 1)?.message ?? '', /«post»/)
  })

  it('серия, услуга и пакет с «только в пакете» продаются', () => {
    assert.equal(orderRefusal(one(series), 1), null)
    assert.equal(orderRefusal(start, 1), null)
  })

  it('минимум — у отдельной позиции, внутри пакета его нет', () => {
    assert.equal(field(one(banner), 299), 'quantity')
    assert.equal(orderRefusal(one(banner), 300), null)
    assert.equal(orderRefusal(many(pack([[banner, 90]])), 1), null)
  })

  it('количество: 0 и больше предела выходов — отказ', () => {
    assert.equal(field(one(post), 0), 'quantity')
    assert.equal(orderRefusal(one(post), MAX_PUBLICATIONS), null)
    assert.equal(field(one(post), MAX_PUBLICATIONS + 1), 'quantity')
    assert.equal(field(one(series), 1_000_000), 'quantity')
  })
})

describe('repeatedSlots', () => {
  const slot = (key: number, f: OrderFormat, time = '10:00') => ({
    key,
    format: f,
    date: '2027-01-05',
    time,
  })

  it('тот же формат в ту же минуту — ошибка у второй публикации', () => {
    const found = repeatedSlots([slot(1, article), slot(2, article)])
    assert.deepEqual([...found.keys()], [2])
  })

  it('другой формат того же канала — тоже одно место', () => {
    const found = repeatedSlots([slot(1, post), slot(2, teaser)])
    assert.match(found.get(2) ?? '', /TG/)
  })

  it('разное время, разные каналы и форматы без канала — можно', () => {
    const other = format('article-ru')
    assert.equal(
      repeatedSlots([
        slot(1, post),
        slot(2, teaser, '10:05'),
        slot(3, article),
        slot(4, other),
      ]).size,
      0,
    )
  })

  it('без даты сравнивать нечего', () => {
    const empty = { ...slot(1, post), date: '' }
    assert.equal(repeatedSlots([empty, { ...empty, key: 2 }]).size, 0)
  })
})

describe('arrangeSlots', () => {
  it('каждый день — через границу месяца', () => {
    assert.deepEqual(arrangeSlots('2027-01-30', '09:30', 3, 'daily'), [
      { date: '2027-01-30', time: '09:30' },
      { date: '2027-01-31', time: '09:30' },
      { date: '2027-02-01', time: '09:30' },
    ])
  })

  it('по будням: с субботы — начиная с понедельника', () => {
    // 2027-01-02 — суббота.
    const dates = arrangeSlots('2027-01-02', '10:00', 6, 'weekdays').map(
      (s) => s.date,
    )
    assert.deepEqual(dates, [
      '2027-01-04',
      '2027-01-05',
      '2027-01-06',
      '2027-01-07',
      '2027-01-08',
      '2027-01-11',
    ])
  })
})

describe('fitSlots', () => {
  const make = (formatId: string) => ({ formatId, date: '' })

  it('меньше выходов — лишние даты уходят, больше — добавляются пустые', () => {
    const slots = [
      { formatId: 'a', date: '1' },
      { formatId: 'a', date: '2' },
    ]
    assert.deepEqual(fitSlots(slots, ['a'], make), [slots[0]])
    assert.deepEqual(fitSlots(slots, ['a', 'a', 'a'], make), [
      ...slots,
      { formatId: 'a', date: '' },
    ])
  })

  it('другой пакет: дата остаётся только у того же формата', () => {
    const slots = [
      { formatId: 'a', date: '1' },
      { formatId: 'b', date: '2' },
    ]
    assert.deepEqual(fitSlots(slots, ['c', 'b'], make), [
      { formatId: 'c', date: '' },
      { formatId: 'b', date: '2' },
    ])
  })
})

describe('draftPositions', () => {
  const id = '11111111-1111-4111-8111-111111111111'
  const row = (n: number, more: object = {}) => ({
    row: n,
    kind: 'format',
    id,
    quantity: '1',
    amount: '',
    slots: [{ key: n, formatId: id, date: '', time: '10:00' }],
    services: [],
    ...more,
  })
  const read = (rows: unknown[]) => draftPositions(JSON.stringify(rows))
  const rows = (n: number) => Array.from({ length: n }, (_, i) => row(i))

  it('пустые даты — не ошибка, а `readPositions` о них скажет', () => {
    const draft = read([row(0)])
    assert.ok(draft.ok)
    assert.equal(draft.positions[0].slots[0].date, '')
    assert.deepEqual(draft.errors, {})
    assert.equal(readPositions(JSON.stringify([row(0)])).ok, false)
  })

  it('без продукта позицию пропускает, без количества — называет', () => {
    const draft = read([row(0, { id: '' }), row(1, { quantity: '0' }), row(2)])
    assert.ok(draft.ok)
    assert.deepEqual(
      draft.positions.map((p) => p.row),
      [2],
    )
    assert.deepEqual(Object.keys(draft.errors), ['positions.1.quantity'])
  })

  it('0, 1, 20 и 21 позиция', () => {
    assert.deepEqual(
      [0, 1, 20, 21].map((n) => read(rows(n)).ok),
      [false, true, true, false],
    )
  })

  it('мусор и повтор ключей — отказ', () => {
    assert.equal(draftPositions('{').ok, false)
    assert.equal(read([row(0), row(0)]).ok, false)
  })
})

describe('publicationsRefusal', () => {
  const of = (...counts: number[]) =>
    publicationsRefusal(
      counts.map((n) => ({ slots: Array.from({ length: n }) })) as never,
    )
  it('100 выходов помещаются, 101 — нет, сколько бы ни было позиций', () => {
    assert.equal(of(), null)
    assert.equal(of(MAX_PUBLICATIONS), null)
    assert.equal(of(60, 40), null)
    assert.match(of(60, 41) ?? '', /101/)
  })
})

describe('readPositions', () => {
  const id = '11111111-1111-4111-8111-111111111111'
  const raw = (over: object = {}) =>
    JSON.stringify([
      {
        row: 4,
        kind: 'format',
        id,
        quantity: '1',
        amount: '',
        slots: [{ key: 7, formatId: id, date: '2027-01-05', time: '10:00' }],
        services: [],
        ...over,
      },
    ])

  it('читает позицию', () => {
    const read = readPositions(raw())
    assert.ok(read.ok)
    assert.deepEqual(read.positions, [
      {
        row: 4,
        kind: 'format',
        id,
        quantity: 1,
        amount: null,
        slots: [{ key: 7, formatId: id, date: '2027-01-05', time: '10:00' }],
        services: [],
      },
    ])
  })

  it('мусор и пустой список — просим позицию', () => {
    for (const bad of ['', '{', '{}', '[]']) {
      const read = readPositions(bad)
      assert.ok(!read.ok)
      assert.ok(read.errors.positions)
    }
  })

  it('пропущенные дата, время и срок — ошибка у своей строки', () => {
    const read = readPositions(
      raw({
        slots: [
          { key: 7, formatId: id, date: '2027-01-05', time: '10:00' },
          { key: 8, formatId: id, date: '', time: '25:00' },
          { key: 9, formatId: id, date: '2027-02-30', time: '10:00' },
        ],
        services: [{ key: 10, formatId: id, due: '' }],
      }),
    )
    assert.ok(!read.ok)
    assert.deepEqual(Object.keys(read.errors), [
      'slots.8.date',
      'slots.8.time',
      'slots.9.date',
      'services.10.due',
    ])
  })

  it('не выбрана позиция, количество 0 и дробное', () => {
    const none = readPositions(raw({ id: '', slots: [] }))
    assert.ok(!none.ok && none.errors['positions.4.target'])
    for (const quantity of ['0', '1.5', '', '-1', '1000001']) {
      const read = readPositions(raw({ quantity }))
      assert.ok(!read.ok && read.errors['positions.4.quantity'], quantity)
    }
  })

  it('вписанная сумма: 0 — сумма, минус и текст — ошибка', () => {
    const zero = readPositions(raw({ amount: '0' }))
    assert.ok(zero.ok)
    assert.equal(zero.positions[0].amount, 0)
    const typed = readPositions(raw({ amount: '1 500 000,5' }))
    assert.ok(typed.ok)
    assert.equal(typed.positions[0].amount, 1_500_000.5)
    for (const amount of ['-1', 'abc', '1e20']) {
      const read = readPositions(raw({ amount }))
      assert.ok(!read.ok && read.errors['positions.4.amount'], amount)
    }
  })

  it('повтор ключей строк не принимаем: ошибки легли бы не туда', () => {
    const slot = { key: 7, formatId: id, date: '2027-01-05', time: '10:00' }
    const read = readPositions(raw({ slots: [slot, slot] }))
    assert.ok(!read.ok && read.errors.positions)
  })
})

describe('проверки заказа на сервере', () => {
  const catalog = {
    formats: [article, post, teaser, series, banner],
    packages: [start.kind === 'package' ? start.pkg : pack([])],
    pools: [],
  }
  const position = (over: Partial<OrderPosition> = {}): OrderPosition => ({
    row: 3,
    kind: 'package',
    id: 'pack',
    quantity: 1,
    amount: null,
    slots: ['article', 'teaser'].map((formatId, key) => ({
      key,
      formatId,
      date: '2027-01-12',
      time: '10:00',
    })),
    services: [],
    ...over,
  })
  const slots = (formatId: string, count: number, from = 0) =>
    Array.from({ length: count }, (_, i) => ({
      key: from + i,
      formatId,
      date: '2027-01-12',
      time: '10:00',
    }))
  const errors = (...positions: OrderPosition[]) => {
    const found = resolveTargets(positions, catalog)
    return found.ok ? [] : Object.keys(found.errors)
  }

  it('состав совпал с прайсом — позиция найдена', () => {
    assert.deepEqual(errors(position()), [])
  })

  it('состав пакета сменился: даты встали бы не туда — отказ', () => {
    const [a, b] = position().slots
    for (const wrong of [[a], [b, a], [a, b, { ...a, key: 9 }]]) {
      assert.deepEqual(errors(position({ slots: wrong })), [
        'positions.3.target',
      ])
    }
  })

  it('состав сменился: совет — по форме, из которой пришли', () => {
    const wrong = [position({ slots: [] })]
    const said = (advice?: string) => {
      const found = resolveTargets(wrong, catalog, advice)
      return found.ok ? '' : found.errors['positions.3.target']
    }
    assert.match(said(), /уберите позицию/)
    assert.match(said('закройте форму'), /— закройте форму$/)
  })

  it('ни услуга без срока, ни лишний срок не проходят', () => {
    const service = { kind: 'format' as const, id: 'banner', quantity: 300 }
    const due = {
      key: 1,
      formatId: 'banner',
      due: '2027-01-20',
      banner: '' as const,
      start: '',
      poolId: '',
    }
    assert.deepEqual(errors(position({ ...service, slots: [] })), [
      'positions.3.target',
    ])
    assert.deepEqual(
      errors(position({ ...service, slots: [], services: [due] })),
      [],
    )
    assert.deepEqual(errors(position({ services: [due] })), [
      'positions.3.target',
    ])
  })

  it('чужой id, «только в пакете» и меньше минимума — отказ', () => {
    assert.deepEqual(errors(position({ id: 'нет' })), ['positions.3.target'])
    assert.deepEqual(
      errors(position({ kind: 'format', id: 'teaser', slots: [] })),
      ['positions.3.target'],
    )
    assert.deepEqual(
      errors(position({ kind: 'format', id: 'banner', quantity: 299 })),
      ['positions.3.quantity'],
    )
  })

  it('больше 100 выходов на весь заказ — отказ, даже если каждая позиция в пределе', () => {
    const posts = (row: number, quantity: number) =>
      position({
        row,
        kind: 'format',
        id: 'post',
        quantity,
        slots: slots('post', quantity, row * 1000),
      })
    assert.deepEqual(errors(posts(1, 60), posts(2, 40)), [])
    assert.deepEqual(errors(posts(1, 60), posts(2, 41)), ['positions'])
  })

  it('позиция без суммы — ошибка, а не 0 сум; вписанный 0 проходит', () => {
    const q = (date: string, manual: number | null = null) => [
      {
        position: position(),
        quote: quote(start, 1, [date, date], [], 0, manual),
      },
    ]
    assert.deepEqual(Object.keys(amountErrors(q('2026-12-31'))), [
      'positions.3.amount',
    ])
    assert.deepEqual(amountErrors(q('2026-12-31', 0)), {})
    assert.deepEqual(amountErrors(q('2027-01-12')), {})
    // Больше, чем вмещает колонка суммы, — ошибка у поля, а не сбой записи.
    assert.deepEqual(amountErrors(q('2027-01-12', 1e13)), {})
    assert.deepEqual(Object.keys(amountErrors(q('2027-01-12', 1e13 + 1))), [
      'positions.3.quantity',
    ])
    // Своя сумма мала, а цена позиции в колонку не помещается — тоже отказ.
    const huge = quote(one(post), 1e6, Array(1e6).fill('2027-01-05'), [], 0, 1)
    assert.ok((huge.price ?? 0) > 1e13)
    assert.deepEqual(
      Object.keys(amountErrors([{ position: position(), quote: huge }])),
      ['positions.3.quantity'],
    )
  })

  it('обязательный ролик — у каждой публикации, один файл — один раз', () => {
    const file = (pathname: string) => ({
      name: 'a',
      pathname,
      size: 1,
      contentType: '',
      addedAt: '',
    })
    const files = [
      { key: 1, file: file('bookings/a') },
      { key: 2, file: null },
      { key: 3, file: file('bookings/a') },
    ]
    assert.deepEqual(Object.keys(fileErrors(files, true)), [
      'slots.2.file',
      'slots.3.file',
    ])
    assert.deepEqual(Object.keys(fileErrors(files, false)), ['slots.3.file'])
  })

  it('итог: сумма позиций, а без одной из них сверять нечего', () => {
    const day = ['2027-01-12', '2027-01-13']
    const q = quote(start, 1, day, [], 10)
    const p = quote(one(post), 1, ['2027-01-05'], [], 10)
    assert.equal(orderTotal([q, p]), '30300000.00')
    assert.equal(orderTotal([q, null]), '')
    assert.equal(orderTotal([quote(start, 1, ['', ''], [], 0)]), '')
  })

  it('форма показывала другой итог — отказ с новой суммой', () => {
    const q = [quote(one(post), 1, ['2027-01-05'], [], 10)]
    assert.equal(totalRefusal(orderTotal(q), q), null)
    assert.match(totalRefusal('11000000.00', q) ?? '', /9\s900\s000/)
    assert.ok(totalRefusal('', q))
  })
})

describe('баннер в заказе', () => {
  const JAN = { startDate: '2027-01-01', endDate: '2027-01-31' }
  const [MOBILE, DESKTOP, OTHER] = ['1', '2', '3'].map(
    (n) => `${n.repeat(8)}-1111-4111-8111-111111111111`,
  )
  const pool = (id: string, over: Partial<OrderPool> = {}): OrderPool => ({
    id,
    place: 'Главная',
    device: 'mobile',
    viewability: 70,
    formatIds: ['shows'],
    capacity: [{ ...JAN, impressions: 1_000_000 }],
    booked: [],
    ...over,
  })
  const pools = [
    pool(MOBILE),
    pool(DESKTOP, { device: 'desktop' }),
    pool(OTHER, { formatIds: ['other'] }),
  ]
  const shows = format('shows', {
    kind: 'service',
    banner: 'vcpm',
    prices: [...at(10), ...at(20, '2027-02-01')],
  })
  const plain = format('plain', { kind: 'service' })
  const boost = pack([
    [shows, 100, 'Mobile'],
    [shows, 50, 'Desktop'],
    [plain, 1],
  ])
  const catalog = { formats: [shows, plain], packages: [boost], pools }
  const service = (over: Partial<ServiceInput> = {}): ServiceInput => ({
    key: 1,
    formatId: 'shows',
    due: '2027-01-31',
    banner: 'vcpm',
    start: '2027-01-01',
    poolId: MOBILE,
    ...over,
  })
  const position = (over: Partial<OrderPosition> = {}): OrderPosition => ({
    row: 0,
    kind: 'format',
    id: 'shows',
    quantity: 300,
    amount: null,
    slots: [],
    services: [service()],
    ...over,
  })
  const errors = (over: Partial<OrderPosition>) => {
    const found = resolveTargets([position(over)], catalog)
    return found.ok ? {} : found.errors
  }

  const read = (
    over: object,
  ): { service?: ServiceInput; errors: Record<string, string> } => {
    const id = '11111111-1111-4111-8111-111111111111'
    const result = readPositions(
      JSON.stringify([
        { row: 0, id, quantity: '1', services: [{ ...service(), ...over }] },
      ]),
    )
    return result.ok
      ? { service: result.positions[0].services[0], errors: {} }
      : { errors: result.errors }
  }

  it('место и оба дня обязательны, период — не наоборот и не длиннее года', () => {
    assert.deepEqual(read({}).service, service())
    assert.deepEqual(
      Object.keys(read({ poolId: '', start: '', due: '' }).errors),
      ['services.1.pool', 'services.1.start', 'services.1.due'],
    )
    const due = (start: string, end: string) =>
      read({ start, due: end }).errors['services.1.due']
    assert.match(due('2027-01-31', '2027-01-30') ?? '', /раньше начала/)
    assert.equal(due('2027-01-31', '2027-01-31'), undefined)
    assert.equal(due('2027-01-01', '2028-01-01'), undefined)
    assert.match(due('2027-01-01', '2028-01-02') ?? '', /не длиннее 366/)
  })

  it('у обычной услуги места и начала не читаем', () => {
    assert.deepEqual(
      read({ banner: '' }).service,
      service({ banner: '', start: '', poolId: '' }),
    )
  })

  it('место не из прайса и место другого продукта — отказ у поля', () => {
    assert.deepEqual(errors({}), {})
    for (const poolId of [OTHER, crypto.randomUUID()]) {
      const found = errors({ services: [service({ poolId })] })
      assert.match(found['services.1.pool'], /выберите его заново/)
    }
  })

  it('строка пакета с пометкой берёт только своё устройство', () => {
    const inPack = (first: string, second: string) =>
      errors({
        kind: 'package',
        id: 'pack',
        quantity: 1,
        services: [
          service({ poolId: first }),
          service({ key: 2, poolId: second }),
          service({
            key: 3,
            formatId: 'plain',
            banner: '',
            start: '',
            poolId: '',
          }),
        ],
      })
    assert.deepEqual(inPack(MOBILE, DESKTOP), {})
    assert.deepEqual(Object.keys(inPack(DESKTOP, MOBILE)), [
      'services.1.pool',
      'services.2.pool',
    ])
  })

  it('форма считала показы иначе, чем прайс, — просим проверить', () => {
    for (const banner of ['cpm', ''] as const) {
      const found = errors({ services: [service({ banner })] })
      assert.match(found['positions.0.target'], /считать иначе/)
    }
    const bannerNow = errors({
      id: 'plain',
      services: [service({ formatId: 'plain' })],
    })
    assert.match(bannerNow['positions.0.target'], /считать иначе/)
  })

  it('занимает показы по доле видимых, в пакете — по каждой строке', () => {
    const load = (target: Target, quantity: number, services: ServiceInput[]) =>
      bannersOf(target, quantity, services, pools).map((b) => [b.key, b.load])
    assert.deepEqual(load(one(shows), 300, [service()]), [[1, 428_572]])
    assert.deepEqual(
      load({ kind: 'package', pkg: boost }, 2, [
        service(),
        service({ key: 2, poolId: DESKTOP }),
        service({ key: 3, formatId: 'plain', banner: '' }),
      ]),
      [
        [1, 285_715],
        [2, 142_858],
      ],
    )
    // Период ещё не выбрали — показы не занимаем.
    assert.deepEqual(load(one(shows), 300, [service({ due: '' })]), [])
  })

  it('цена — на первый день показа', () => {
    const period = service({ start: '2027-01-31', due: '2027-02-28' })
    assert.equal(pricedOn(period), '2027-01-31')
    assert.equal(
      quote(one(shows), 300, [], [pricedOn(period)], 0).amount,
      3_000,
    )
    assert.equal(
      pricedOn(service({ banner: '', due: '2027-02-28' })),
      '2027-02-28',
    )
  })
})
