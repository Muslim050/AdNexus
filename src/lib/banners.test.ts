import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  bannerResult,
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
  const result = (impressions: number, measuredOn: string, today: string) =>
    bannerResult(banner, { impressions, measuredOn }, today)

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

  it('без замера — не ноль', () => {
    assert.equal(bannerResult(banner, null, '2027-01-31').state, 'waiting')
    assert.equal(bannerResult(banner, null, '2027-02-01').state, 'unknown')
  })
})
