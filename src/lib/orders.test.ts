import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  MAX_PUBLICATIONS,
  arrangeSlots,
  fitSlots,
  orderRefusal,
  publicationsOf,
  quote,
  readPositions,
  repeatedSlots,
  servicesOf,
  splitAmount,
  type OrderFormat,
  type OrderPackage,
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
