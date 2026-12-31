import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { orderSummary, paymentState, planFilter, termErrors } from './orderPlan'

const TODAY = '2027-01-10'

const pub = (
  date: string,
  outcome: 'published' | 'missed' | null = null,
  over: { itemId?: string; amount?: string; paid?: string } = {},
) => ({ itemId: 'a', amount: '100.00', paid: '0', ...over, date, outcome })
const service = (dueDate: string, done = false) => ({ dueDate, done })
const items = [{ id: 'a', amount: '200.00', paid: '0' }]
const summary = (
  publications: ReturnType<typeof pub>[],
  services: ReturnType<typeof service>[] = [],
) => orderSummary({ items, publications, services, paymentDue: null }, TODAY)

describe('статус заказа', () => {
  it('ничего не вышло — запланирован, ближайшая дата впереди', () => {
    const s = summary([pub('2027-01-20'), pub('2027-01-12')])
    assert.equal(s.state, 'planned')
    assert.deepEqual([s.released, s.publications], [0, 2])
    assert.deepEqual([s.nextDate, s.overdue], ['2027-01-12', false])
  })

  it('вышло 1 из 2 — в работе; вышедшая дату не держит', () => {
    const s = summary([pub('2027-01-10', 'published'), pub('2027-01-12')])
    assert.equal(s.state, 'running')
    assert.deepEqual([s.released, s.publications], [1, 2])
    assert.equal(s.nextDate, '2027-01-12')
  })

  it('всё вышло, но услуга не сделана — ещё в работе', () => {
    const s = summary(
      [pub('2027-01-05', 'published')],
      [service('2027-01-15'), service('2027-01-06', true)],
    )
    assert.equal(s.state, 'running')
    assert.deepEqual([s.done, s.services, s.nextDate], [1, 2, '2027-01-15'])
  })

  it('всё вышло и сделано — выполнен, ближайшей даты нет', () => {
    const s = summary(
      [pub('2027-01-05', 'published')],
      [service('2027-01-06', true)],
    )
    assert.equal(s.state, 'completed')
    assert.deepEqual([s.nextDate, s.overdue], [null, false])
  })

  it('не вышедшая — не «Выполнен»', () => {
    const closed = summary([
      pub('2027-01-05', 'published'),
      pub('2027-01-06', 'missed'),
    ])
    assert.equal(closed.state, 'missed')
    assert.deepEqual([closed.released, closed.missed], [1, 1])
    // Пока есть что делать, заказ в работе.
    assert.equal(
      summary([pub('2027-01-06', 'missed'), pub('2027-01-12')]).state,
      'running',
    )
  })

  it('заказ только из услуг: статус — по отметкам', () => {
    const only = (...done: boolean[]) =>
      summary(
        [],
        done.map((d) => service('2027-01-12', d)),
      ).state
    assert.equal(only(false, false), 'planned')
    assert.equal(only(true, false), 'running')
    assert.equal(only(true, true), 'completed')
  })

  it('сегодня — ещё не просрочено, прошлое без факта — просрочено', () => {
    assert.equal(summary([pub(TODAY)]).overdue, false)
    const late = summary([pub('2027-01-08'), pub('2027-01-09')])
    assert.deepEqual([late.nextDate, late.overdue], ['2027-01-08', true])
    // Есть и просроченная, и будущая — ближайшая впереди.
    assert.equal(
      summary([pub('2027-01-08'), pub('2027-01-11')]).nextDate,
      '2027-01-11',
    )
  })
})

describe('закончившийся показ баннера', () => {
  const show = (dueDate: string, done = false) => ({
    ...service(dueDate, done),
    isBanner: true,
  })

  it('без отметки — не просрочка, но и не «Выполнен»', () => {
    const s = summary([], [show('2027-01-09')])
    assert.deepEqual([s.nextDate, s.overdue, s.ended], [null, false, 1])
    assert.equal(s.state, 'planned')
    assert.equal(
      summary([], [show('2027-01-09'), show('2027-01-08', true)]).state,
      'running',
    )
  })

  it('последний день — ещё идёт, отмеченный — выполнен', () => {
    const now = summary([], [show(TODAY)])
    assert.deepEqual([now.nextDate, now.overdue, now.ended], [TODAY, false, 0])
    const done = summary([], [show('2027-01-09', true)])
    assert.deepEqual([done.state, done.ended], ['completed', 0])
  })

  it('просрочку обычной услуги не прячет', () => {
    const s = summary([], [show('2027-01-07'), service('2027-01-08')])
    assert.deepEqual([s.nextDate, s.overdue], ['2027-01-08', true])
  })
})

describe('деньги заказа', () => {
  it('позиции без публикаций — отдельной суммой, переплата долг не гасит', () => {
    const s = orderSummary(
      {
        items: [
          { id: 'a', amount: '200.10', paid: '0' },
          { id: 'video', amount: '50.20', paid: '20.10' },
        ],
        publications: [
          pub('2027-01-12', null, { amount: '100.05', paid: '150.05' }),
          pub('2027-01-13', null, { amount: '100.05', paid: '0.05' }),
        ],
        services: [service('2027-01-12')],
        paymentDue: null,
      },
      TODAY,
    )
    assert.equal(s.total, 250.3)
    assert.equal(s.servicesAmount, 50.2)
    assert.equal(s.paid, 170.2)
    assert.equal(s.left, 130.1)
  })
})

describe('просрочка заказа', () => {
  const late = (paymentDue: string | null) => {
    const s = orderSummary(
      {
        items: [...items, { id: 'video', amount: '50', paid: '20' }],
        publications: [
          pub('2027-01-12', null, { paid: '150' }),
          pub('2027-01-05', 'published', { paid: '0.50' }),
          // Не вышла: в остатке есть, но торопить не за что.
          pub('2027-01-06', 'missed'),
        ],
        services: [service('2027-01-12')],
        paymentDue,
      },
      TODAY,
    )
    assert.equal(s.left, 229.5)
    return [s.late, s.lateDays]
  }

  it('сам день срока — ещё не просрочка, следующий — уже', () => {
    assert.deepEqual(late('2027-01-10'), [0, 0])
    assert.deepEqual(late('2027-01-09'), [129.5, 1])
    assert.deepEqual(late('2026-12-31'), [129.5, 10])
  })

  it('без срока просрочки нет', () => assert.deepEqual(late(null), [0, 0]))

  it('всё оплачено — дней просрочки тоже нет', () => {
    const s = orderSummary(
      {
        items: [{ id: 'a', amount: '1', paid: '1' }],
        publications: [],
        services: [],
        paymentDue: '2026-01-01',
      },
      TODAY,
    )
    assert.deepEqual([s.late, s.lateDays], [0, 0])
  })
})

describe('условия публикации заказа', () => {
  const current = {
    formatId: 'f1',
    advertiserId: 'b1',
    contractId: 'c1',
    campaignName: 'Зима',
    amount: '1500000.50',
  }
  const errors = (sent: Record<string, string>) =>
    Object.keys(termErrors(current, (key) => sent[key] ?? null))

  it('полей в форме нет или они прежние — можно', () => {
    assert.deepEqual(errors({}), [])
    assert.deepEqual(errors({ ...current, amount: '1 500 000,5' }), [])
  })

  it('другие формат, бренд, договор, кампания и сумма — ошибка у поля', () => {
    for (const [key, value] of Object.entries({
      formatId: 'f2',
      advertiserId: '',
      contractId: 'c2',
      campaignName: 'Лето',
      amount: '0',
    })) {
      assert.deepEqual(errors({ [key]: value }), [key])
    }
    // Пустая и нечисловая суммы — тоже не прежняя.
    assert.deepEqual(errors({ amount: '' }), ['amount'])
    assert.deepEqual(errors({ amount: 'x' }), ['amount'])
  })
})

describe('оплата заказа', () => {
  const state = (
    publications: ReturnType<typeof pub>[],
    paymentDue: string | null = null,
  ) => {
    const s = orderSummary(
      { items, publications, services: [], paymentDue },
      TODAY,
    )
    const { label, tone } = paymentState(s)
    return [label, tone]
  }
  const paid = (amount: string) => pub('2027-01-20', null, { paid: amount })

  it('ничего, часть и всё до последнего тийина', () => {
    assert.deepEqual(state([paid('0')]), ['Не оплачен', 'warning'])
    assert.deepEqual(state([paid('0.01')]), ['Частично оплачен', 'warning'])
    assert.deepEqual(state([paid('99.99')]), ['Частично оплачен', 'warning'])
    assert.deepEqual(state([paid('100.00')]), ['Оплачен', 'success'])
  })

  it('переплата одной публикации долг другой не гасит', () => {
    assert.deepEqual(state([paid('200.00'), paid('0')]), [
      'Частично оплачен',
      'warning',
    ])
  })

  it('просроченный остаток — красным, погашенный — нет', () => {
    assert.deepEqual(state([paid('0')], '2027-01-09'), ['Не оплачен', 'danger'])
    assert.deepEqual(state([paid('50')], '2027-01-09'), [
      'Частично оплачен',
      'danger',
    ])
    assert.deepEqual(state([paid('0')], TODAY), ['Не оплачен', 'warning'])
    assert.deepEqual(state([paid('100')], '2027-01-09'), ['Оплачен', 'success'])
  })

  it('заказ без суммы не выдаём за оплаченный', () => {
    assert.equal(
      paymentState({ total: 0, paid: 0, left: 0, late: 0 }).label,
      'Без суммы',
    )
  })
})

it('фильтр реестра: незнакомый из адреса — «Все»', () => {
  for (const value of ['all', 'open', 'done'] as const) {
    assert.equal(planFilter(value), value)
  }
  for (const value of ['', 'completed', 'DONE', '__proto__']) {
    assert.equal(planFilter(value), 'all')
  }
})
