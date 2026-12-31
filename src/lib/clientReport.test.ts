import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  buildReport,
  hideDeal,
  hideMoney,
  reportState,
  type ReportHeader,
  type ReportSource,
} from './clientReport'
import type { StatMark, StatStatus } from './stats'

const NOW = new Date('2027-01-10T12:00:00+05:00')
type Slot = ReportSource['publications'][number]
type Service = ReportSource['services'][number]

const stat = (value: number, status: StatStatus = 'approved'): StatMark => ({
  id: 's',
  version: 1,
  value,
  status,
})
const slot = (over: Partial<Slot> = {}): Slot => ({
  name: 'Пост',
  brand: 'Кола',
  campaign: 'Весна',
  date: '2027-01-05',
  time: '10:00',
  status: 'active',
  amount: '100.10',
  paid: '0',
  planImpressions: 0,
  fact: null,
  // Проверены — если тест не говорит иного.
  stat: over.fact?.impressions == null ? null : stat(over.fact.impressions),
  ...over,
})
const fact = (over: object = {}) => ({
  outcome: 'published' as const,
  publishedAt: '2027-01-05T05:05:00.000Z',
  link: 'https://t.me/post/1',
  impressions: null,
  planImpressions: 0,
  screenshot: null,
  ...over,
})
const service = (over: Partial<Service> = {}): Service => ({
  itemId: 'a',
  name: 'Съёмка',
  brand: 'Фанта',
  pack: '',
  quantity: 1,
  unit: '',
  dueDate: '2027-01-08',
  startDate: null,
  done: false,
  amount: '50.00',
  paid: '20.00',
  hasSlots: false,
  ...over,
})
const build = (
  publications: Slot[],
  services: Service[] = [],
  header: Partial<ReportHeader> = {},
) =>
  buildReport(
    {
      advertiser: 'Бренд',
      contract: '5',
      order: null,
      campaign: 'Весна',
      from: null,
      to: null,
      note: '',
      withMoney: false,
      withBrands: false,
      ...header,
    },
    { publications, services },
    NOW,
  )

it('без стоимости — ровно отчёт, собранный без сумм', () => {
  const slots = [slot(), slot({ fact: fact({ impressions: 5 }) })]
  const services = [service(), service({ dueDate: '2027-01-09' })]
  const full = build(slots, services, { withMoney: true })
  const clean = JSON.parse(JSON.stringify(hideMoney(full)))
  assert.deepEqual(clean, build(slots, services))
  // Исходный отчёт цел: стоимость можно включить обратно.
  assert.ok(full.money && full.publications[0].amount)
})

it('без сделки — ни сумм, ни договора, ни агентства, ни пакета', () => {
  const full = build([slot()], [service({ pack: 'СТАРТ' })], {
    withMoney: true,
    contract: 'ДОГ-77',
    order: 4242,
    agency: 'Посредник',
  })
  const sent = JSON.stringify(hideDeal(full))
  assert.doesNotMatch(sent, /ДОГ-77|4242|Посредник|СТАРТ|amount|money/)
  // Сама работа на месте.
  assert.match(sent, /Пост.*Съёмка/)
})

describe('агентство', () => {
  it('по его договору у каждой строки свой бренд', () => {
    const r = build([slot()], [service()], { withBrands: true })
    assert.equal(r.publications[0].brand, 'Кола')
    assert.equal(r.services[0].brand, 'Фанта')
  })

  it('в обычном отчёте бренд не повторяется и агентства нет', () => {
    const r = build([slot()], [service()])
    assert.ok(!('brand' in r.publications[0]) && !('brand' in r.services[0]))
    assert.ok(!('agency' in r))
  })
})

describe('что попадает в отчёт', () => {
  it('обе границы периода включительно, у услуг — по сроку', () => {
    const days = ['2027-01-04', '2027-01-05', '2027-01-07', '2027-01-08']
    const r = build(
      days.map((date) => slot({ date })),
      days.map((dueDate, i) => service({ dueDate, itemId: String(i) })),
      { from: '2027-01-05', to: '2027-01-07' },
    )
    const kept = ['2027-01-05', '2027-01-07']
    assert.deepEqual(
      r.publications.map((p) => p.date),
      kept,
    )
    assert.deepEqual(
      r.services.map((s) => s.dueDate),
      kept,
    )
  })

  it('заявки «Отправлен» не входят, порядок — по выходу', () => {
    const r = build([
      slot({ time: '18:00' }),
      slot({ status: 'sent' }),
      slot({ time: '09:00' }),
    ])
    assert.deepEqual(
      r.publications.map((p) => p.time),
      ['09:00', '18:00'],
    )
  })
})

describe('статусы и итог', () => {
  it('без факта: впереди — запланирована, время пришло — ждёт', () => {
    const r = build([
      slot({ date: '2027-01-10', time: '12:00' }),
      slot({ date: '2027-01-10', time: '12:01' }),
    ])
    assert.deepEqual(
      r.publications.map((p) => p.status),
      ['unconfirmed', 'planned'],
    )
    assert.equal(r.totals.waiting, 2)
    assert.equal(r.final, false)
  })

  it('невнесённые показы — не ноль: отчёт промежуточный', () => {
    const r = build([
      slot({ fact: fact({ planImpressions: 1000, impressions: 900 }) }),
      slot({ fact: fact({ planImpressions: 500 }) }),
    ])
    assert.deepEqual(
      [r.publications[1].impressions, r.totals.noImpressions, r.final],
      [null, 1, false],
    )
    assert.deepEqual(
      [r.totals.impressions, r.totals.planImpressions],
      [900, 1500],
    )
  })

  it('измеренный ноль — это данные', () => {
    const r = build([
      slot({ fact: fact({ planImpressions: 10, impressions: 0 }) }),
    ])
    assert.deepEqual([r.totals.noImpressions, r.final], [0, true])
  })

  it('непроверенные показы — без числа и не в сумме, даже без плана', () => {
    const own = (planImpressions: number, impressions: number) =>
      fact({ planImpressions, impressions })
    const r = build([
      slot({ fact: own(1000, 900) }),
      slot({ fact: own(500, 400), stat: stat(400, 'pending') }),
      slot({ fact: own(0, 300), stat: stat(300, 'returned') }),
      slot({ fact: own(0, 200), stat: null }),
    ])
    assert.deepEqual(
      r.publications.map((p) => [p.impressions, p.unverified]),
      [
        [900, undefined],
        [null, true],
        [null, true],
        [null, true],
      ],
    )
    assert.deepEqual(
      [r.totals.impressions, r.totals.unverified, r.totals.noImpressions],
      [900, 3, 0],
    )
    assert.equal(r.final, false)
  })

  it('невышедшая итогу не мешает, невыполненная услуга — мешает', () => {
    const missed = slot({ fact: fact({ outcome: 'missed' }) })
    assert.equal(build([missed], [service({ done: true })]).final, true)
    assert.equal(build([missed], [service()]).final, false)
  })
})

describe('чего клиент не видит', () => {
  // Лишние поля источника: снимок должен брать только свои.
  const secret = {
    ...slot({
      fact: { ...fact(), comment: 'ТАЙНА', createdBy: 'ТАЙНА' } as never,
    }),
    comment: 'ТАЙНА',
    managerName: 'ТАЙНА',
  }

  it('комментарии и сотрудники в снимок не попадают', () => {
    const r = build([secret], [service()], { withMoney: true })
    assert.doesNotMatch(JSON.stringify(r), /ТАЙНА/)
  })

  it('у невышедшей нет ни ссылки, ни скриншота', () => {
    const screenshot = { pathname: 'facts/a.png' } as never
    const [p] = build([
      slot({ fact: fact({ outcome: 'missed', screenshot }) }),
    ]).publications
    assert.deepEqual([p.link, p.screenshot, p.publishedAt], ['', null, null])
  })

  it('без галочки в снимке нет ни одной суммы', () => {
    const r = build([slot()], [service()])
    assert.doesNotMatch(JSON.stringify(r), /amount|paid|money|100\.1|50/)
  })
})

describe('суммы', () => {
  const money = (...args: Parameters<typeof build>) =>
    build(args[0], args[1], { ...args[2], withMoney: true })

  it('до тийина; переплата одной строки не гасит долг другой', () => {
    const r = money([slot({ paid: '150' }), slot({ amount: '0.20' })])
    assert.deepEqual(r.money, { total: 100.3, paid: 150, left: 0.2 })
  })

  it('цена позиции — один раз, у ранней услуги', () => {
    const r = money(
      [],
      [service({ dueDate: '2027-01-09' }), service({ dueDate: '2027-01-08' })],
    )
    assert.deepEqual(
      r.services.map((s) => s.amount),
      [50, null],
    )
    assert.deepEqual(r.money, { total: 50, paid: 20, left: 30 })
  })

  it('период без ранней услуги её цену не берёт', () => {
    const r = money(
      [],
      [service({ dueDate: '2027-01-08' }), service({ dueDate: '2027-01-09' })],
      { from: '2027-01-09' },
    )
    assert.deepEqual([r.services[0].amount, r.money?.total], [null, 0])
  })

  it('услуга пакета с публикациями — в цене пакета', () => {
    const r = money([slot()], [service({ hasSlots: true })])
    assert.deepEqual([r.services[0].amount, r.money?.total], [null, 100.1])
  })
})

it('ссылка закрывается ровно в срок, отзыв важнее срока', () => {
  const state = (expiresAt: string, revokedAt: string | null = null) =>
    reportState({ expiresAt, revokedAt }, NOW)
  assert.equal(state('2027-01-10T07:00:00.001Z'), 'live')
  assert.equal(state('2027-01-10T07:00:00.000Z'), 'expired')
  assert.equal(state('2028-01-01T00:00:00Z', '2027-01-01T00:00:00Z'), 'revoked')
})

it('период показа — только у баннера: прежние снимки без него', () => {
  const r = build([], [service({ startDate: '2027-01-01' }), service()])
  assert.deepEqual(
    r.services.map((s) => s.startDate),
    ['2027-01-01', undefined],
  )
  assert.ok(!('startDate' in r.services[1]))
})
