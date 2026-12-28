import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  bannerResult,
  monthNotes,
  needsLook,
  resultText,
  showsText,
  toBars,
  deviceOf,
  freeOn,
  inMeasure,
  issueText,
  loadOf,
  poolTotals,
  soldWithoutCapacity,
  toPeriods,
  type PoolUse,
} from './banners'

const JAN = { startDate: '2027-01-01', endDate: '2027-01-31' }
const FEB = { startDate: '2027-02-01', endDate: '2027-02-28' }
const poolUse = (
  capacity: PoolUse['capacity'],
  booked: PoolUse['booked'] = [],
): PoolUse => ({ capacity, booked })
const january = (impressions: number, booked: PoolUse['booked'] = []) =>
  poolUse([{ ...JAN, impressions }], booked)
const free = (u: PoolUse, start = JAN.startDate, end = JAN.endDate) =>
  freeOn(u, start, end).free

describe('сколько ёмкости занимает баннер', () => {
  it('CPM — один к одному, vCPM — больше на долю невидимых', () => {
    assert.equal(loadOf(300, 'cpm', 70), 300_000)
    assert.equal(loadOf(300, 'vcpm', 70), 428_572)
    assert.equal(loadOf(300, 'vcpm', 100), 300_000)
    assert.equal(loadOf(300, 'vcpm', 50), 600_000)
  })

  it('обратно — вниз: обещаем не больше, чем есть', () => {
    assert.equal(inMeasure(428_572, 'vcpm', 70), 300_000)
    assert.equal(inMeasure(428_571, 'vcpm', 70), 299_999)
    assert.equal(inMeasure(428_571, 'cpm', 70), 428_571)
  })
})

describe('показы словами', () => {
  it('склоняются по числу', () => {
    const say = (n: number, measure: 'cpm' | 'vcpm') =>
      showsText(n, measure).replace(/\s/g, ' ')
    assert.equal(say(0, 'cpm'), '0 показов')
    assert.equal(say(1, 'cpm'), '1 показ')
    assert.equal(say(11, 'cpm'), '11 показов')
    assert.equal(say(428_572, 'cpm'), '428 572 показа')
    assert.equal(say(12, 'vcpm'), '12 видимых показов')
    assert.equal(say(22, 'vcpm'), '22 видимых показа')
    assert.equal(say(250_001, 'vcpm'), '250 001 видимый показ')
    assert.equal(say(300_000, 'vcpm'), '300 000 видимых показов')
  })
})

describe('остаток показов', () => {
  it('месяц продаётся целиком: деление на дни не съедает показы', () => {
    for (const n of [0, 1, 31, 999_999, 1_000_000, 1_000_001, 6_000_000]) {
      assert.equal(free(january(n)), n, String(n))
      assert.equal(free(january(n, [{ ...JAN, load: n }])), 0, String(n))
    }
  })

  it('на часть месяца — доля по дням', () => {
    assert.equal(free(january(3_100_000), '2027-01-01', '2027-01-03'), 300_000)
    assert.equal(free(january(3_100_000), '2027-01-31', '2027-01-31'), 100_000)
  })

  it('решает самый занятый день', () => {
    const booked = [
      { startDate: '2027-01-10', endDate: '2027-01-10', load: 60_000 },
    ]
    const u = january(3_100_000, booked)
    assert.equal(free(u, '2027-01-09', '2027-01-11'), 120_000)
    assert.equal(free(u, '2027-01-01', '2027-01-09'), 900_000)
  })

  it('на стыке месяцев у каждого дня своя ёмкость', () => {
    const u = poolUse([
      { ...JAN, impressions: 3_100_000 },
      { ...FEB, impressions: 1_400_000 },
    ])
    assert.equal(free(u, '2027-01-31', '2027-02-01'), 100_000)
  })

  it('перепродано — ноль, а не минус', () => {
    assert.equal(free(january(100, [{ ...JAN, load: 200 }])), 0)
  })

  it('дни без ёмкости названы, а не посчитаны нулём', () => {
    assert.deepEqual(freeOn(january(3_100_000), '2027-01-30', '2027-02-02'), {
      free: 0,
      missing: [{ startDate: '2027-02-01', endDate: '2027-02-02' }],
    })
  })

  it('конец раньше начала — ничего, а не бесконечность', () => {
    assert.equal(free(january(100), '2027-01-02', '2027-01-01'), 0)
  })
})

describe('итог места', () => {
  it('продано и свободно в сумме дают ёмкость', () => {
    const u = january(3_100_000, [
      { startDate: '2027-01-30', endDate: '2027-02-02', load: 200_000 },
    ])
    assert.deepEqual(poolTotals(u, JAN.startDate, JAN.endDate), {
      capacity: 3_100_000,
      sold: 100_000,
      free: 3_000_000,
      over: 0,
      missing: [],
    })
  })

  it('перепроданный день не гасится свободным', () => {
    const u = january(3_100_000, [
      { startDate: '2027-01-01', endDate: '2027-01-01', load: 150_000 },
    ])
    const totals = poolTotals(u, JAN.startDate, JAN.endDate)
    assert.equal(totals.over, 50_000)
    assert.equal(totals.free, 3_000_000)
  })
})

it('проданные дни без ёмкости названы один раз, непроданные — нет', () => {
  const load = 100
  const u = january(3_100, [
    { startDate: '2027-01-30', endDate: '2027-02-02', load },
    { startDate: '2027-02-02', endDate: '2027-02-03', load },
    { startDate: '2027-02-10', endDate: '2027-02-10', load },
  ])
  assert.deepEqual(soldWithoutCapacity(u), [
    { startDate: '2027-02-01', endDate: '2027-02-03' },
    { startDate: '2027-02-10', endDate: '2027-02-10' },
  ])
  assert.deepEqual(soldWithoutCapacity(january(1, [{ ...JAN, load }])), [])
})

it('дни подряд складываются в периоды', () => {
  assert.deepEqual(toPeriods(['2027-01-31', '2027-02-01', '2027-02-03']), [
    { startDate: '2027-01-31', endDate: '2027-02-01' },
    { startDate: '2027-02-03', endDate: '2027-02-03' },
  ])
})

it('устройство — только из пометки, которая целиком о нём', () => {
  assert.equal(deviceOf(' Mobile '), 'mobile')
  assert.equal(deviceOf('desktop'), 'desktop')
  assert.equal(deviceOf('для Mobile и Desktop'), null)
  assert.equal(deviceOf(''), null)
})

it('отказ называет остаток в показах продукта', () => {
  const text = (over = {}) =>
    issueText(
      { gone: false, missing: [], free: 200_000, ...over },
      { units: 300, measure: 'vcpm', viewability: 70 },
    ).replace(/\s/g, ' ')
  assert.match(text(), /Свободно 140 000 видимых показов, а нужно 300 000/)
  assert.match(
    text({ missing: [{ startDate: '2027-04-01', endDate: '2027-04-01' }] }),
    /Ёмкость не внесена: 01\.04\.2027\./,
  )
  assert.match(text({ gone: true }), /Место только что изменили/)
})

describe('факт и недобор', () => {
  const banner = { units: 310, ...JAN }
  /** Без `entered` число внесли сегодня. */
  const result = (
    impressions: number,
    measuredOn: string,
    today: string,
    entered = today,
  ) =>
    bannerResult(
      banner,
      { impressions, measuredOn, createdAt: `${entered}T10:00:00+05:00` },
      today,
    )

  it('недобор — только с итоговым замером', () => {
    assert.equal(result(300_000, '2027-01-31', '2027-02-01').short, 10_000)
    assert.equal(result(310_000, '2027-01-31', '2027-02-01').short, 0)
    assert.equal(result(400_000, '2027-02-02', '2027-02-03').short, 0)
  })

  it('до конца периода — ход показа и чего ждали', () => {
    const now = result(90_000, '2027-01-10', '2027-01-11')
    assert.deepEqual(
      [now.state, now.short, now.expected],
      ['running', null, 100_000],
    )
  })

  it('период прошёл, а замер старый — итога ещё нет', () => {
    const now = result(90_000, '2027-01-10', '2027-02-01')
    assert.deepEqual([now.state, now.short], ['unfinished', null])
  })

  it('внесённое в последний день — ещё не итог, и завтра тоже', () => {
    const now = result(300_000, '2027-01-31', '2027-01-31')
    assert.deepEqual(
      [now.state, now.short, now.expected],
      ['running', null, 310_000],
    )
    const next = result(300_000, '2027-01-31', '2027-02-01', '2027-01-31')
    assert.deepEqual([next.state, next.short], ['unfinished', null])
    // Полночь — по Ташкенту: в UTC ещё 31 января.
    const midnight = {
      impressions: 300_000,
      measuredOn: '2027-01-31',
      createdAt: '2027-01-31T19:00:00Z',
    }
    assert.equal(bannerResult(banner, midnight, '2027-02-01').short, 10_000)
    // Замер накануне конца итоговым не станет.
    assert.equal(
      result(300_000, '2027-01-30', '2027-02-01').state,
      'unfinished',
    )
  })

  it('строка факта и что требует внимания', () => {
    const line = (
      fact: { impressions: number; measuredOn: string } | null,
      today: string,
    ) => {
      const r = bannerResult(
        banner,
        fact && { ...fact, createdAt: `${today}T10:00:00+05:00` },
        today,
      )
      return [resultText(r, fact?.measuredOn).replace(/\s/g, ' '), needsLook(r)]
    }
    const end = (impressions: number) => ({
      impressions,
      measuredOn: '2027-01-31',
    })
    const cases: [ReturnType<typeof line>, string, boolean][] = [
      [line(null, '2027-01-31'), 'Показы ещё не внесены', false],
      [line(null, '2027-02-01'), 'Показ закончился, факт не внесён', true],
      [
        line({ impressions: 0, measuredOn: '2027-01-02' }, '2027-01-03'),
        'Показано 0 из 310 000 на 02.01.2027',
        false,
      ],
      [
        line({ impressions: 5000, measuredOn: '2027-01-02' }, '2027-02-01'),
        'Показано 5 000 из 310 000 на 02.01.2027, итогового замера нет',
        true,
      ],
      [
        line(end(309_999), '2027-02-01'),
        'Показано 309 999 из 310 000 на 31.01.2027, недобор 1',
        true,
      ],
      [
        line(end(310_000), '2027-02-01'),
        'Показано 310 000 из 310 000 на 31.01.2027, план выполнен',
        false,
      ],
    ]
    for (const [got, text, look] of cases) assert.deepEqual(got, [text, look])
  })

  it('без замера — не ноль', () => {
    assert.equal(bannerResult(banner, null, '2027-01-31').state, 'waiting')
    assert.equal(bannerResult(banner, null, '2027-02-01').state, 'unknown')
  })
})

describe('месяц в календаре', () => {
  const [from, to] = ['2027-01-01', '2027-01-31']
  const sale = (startDate: string, endDate: string, load = 31_000) => ({
    startDate,
    endDate,
    load,
  })
  const place = (sales: ReturnType<typeof sale>[]) =>
    toBars(sales, from, to).map((b) => [b.from, b.to, b.lane])

  it('полоски: края месяца, один день, стык и пересечение', () => {
    assert.deepEqual(
      place([
        sale('2026-12-20', '2027-01-10'),
        sale('2027-01-10', '2027-01-10'),
        sale('2027-01-11', '2027-02-05'),
      ]),
      [
        [1, 11, 1],
        [10, 11, 2],
        [11, 32, 1],
      ],
    )
    assert.deepEqual(
      place([
        sale('2026-12-01', '2026-12-31'),
        sale('2027-02-01', '2027-02-02'),
      ]),
      [],
    )
  })

  const notes = (
    impressions: number | null,
    booked: ReturnType<typeof sale>[],
    endDate = to,
  ) => {
    const n = monthNotes(
      {
        capacity:
          impressions === null
            ? []
            : [{ startDate: from, endDate, impressions }],
        booked,
      },
      from,
      to,
    )
    return JSON.parse(JSON.stringify(n).replace(/\u00a0|\u202f/g, ' '))
  }

  it('ёмкость, продано и свободно — словами', () => {
    const n = notes(62_000, [sale(from, to)])
    assert.equal(n.total, 'Ёмкость 62 000, продано 31 000')
    assert.deepEqual([n.free, n.over, n.missing], ['Свободно 31 000', '', ''])
    assert.equal(notes(31_000, [sale(from, to)]).free, 'Свободных показов нет')
    assert.equal(notes(62_000, []).total, 'Ёмкость 62 000, ничего не продано')
  })

  it('перепродано: весь месяц и один день', () => {
    const all = notes(31_000, [sale(from, to, 62_000)])
    assert.deepEqual([all.over, all.free], ['Перепродано на 31 000', ''])
    const day = notes(31_000, [sale(from, from, 1500)])
    assert.deepEqual(
      [day.over, day.free],
      ['Перепродано на 500', 'Свободно 30 000 в остальные дни'],
    )
  })

  it('ёмкости нет — это не ноль', () => {
    const n = notes(null, [sale('2026-12-31', '2027-01-02', 3000)])
    assert.equal(n.total, 'Ёмкость на этот месяц не внесена, продано 2 000')
    assert.deepEqual([n.free, n.over, n.missing], ['', '', ''])
    // Дни других месяцев сюда не попадают.
    assert.deepEqual(n.uncovered, [{ startDate: from, endDate: '2027-01-02' }])
  })

  it('ёмкость на часть месяца — остальные дни названы', () => {
    const n = notes(10_000, [], '2027-01-10')
    assert.equal(n.missing, 'Ёмкость не внесена: 11.01.2027 — 31.01.2027')
    assert.equal(n.free, 'Свободно 10 000')
  })
})
