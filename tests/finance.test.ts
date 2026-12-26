import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { eq } from 'drizzle-orm'
import { getDb } from '@/db'
import { bookingFacts, contracts } from '@/db/schema'
import { setPaymentDue } from '@/app/actions/orders'
import {
  addBookingPayment,
  addOrderPayment,
  creditOrder,
  returnToAdvance,
} from '@/app/actions/payments'
import { contractFinance, financeRows } from '@/lib/data/finance'
import { orderPlan } from '@/lib/data/plans'
import { addTotals } from '@/lib/finance'
import { addDays, todayTashkent } from '@/lib/week'
import {
  as,
  brand,
  day,
  format,
  formData,
  person,
  placed,
  service,
  single,
  slot,
  succeeded,
  setupStand,
  publish,
} from './db/stand'

let manager: Awaited<ReturnType<typeof person>>
let viewer: typeof manager
let mine: Awaited<ReturnType<typeof brand>>
let other: typeof mine
let plan: Awaited<ReturnType<typeof placed>>

const payment = (target: Record<string, string>, amount: string) =>
  formData({
    ...target,
    requestKey: crypto.randomUUID(),
    amount,
    date: '2026-03-10',
    time: '12:00',
  })

/** Заказ 500 000 + услуга 200 000, заявка 300 000 и бронь 400 000. */
setupStand(async () => {
  manager = await person('manager')
  viewer = await person('viewer')
  mine = await brand()
  other = await brand()
  plan = await placed(mine, manager, [
    slot(await format(), day(0)),
    service(await format({ kind: 'service' })),
  ])
  await single(mine, (await format()).id, { status: 'sent', amount: '300000' })
  const over = await single(mine, (await format()).id, { amount: '400000' })
  await single(mine, (await format()).id, { contractId: null, amount: '7' })
  await single(mine, (await format()).id, { contractId: null, amount: '0' })
  await single(other, (await format()).id, { amount: '1000' })
  succeeded(
    await as(manager, () =>
      addOrderPayment({}, payment({ orderId: plan.id }, '600000')),
    ),
  )
  // Лишнее по брони долг заказа не гасит: лежит авансом.
  succeeded(
    await as(manager, () =>
      addBookingPayment({}, payment({ bookingId: over.id }, '450000')),
    ),
  )
})

const rowsFor = (who: typeof manager) => as(who, financeRows)
const MINE = {
  total: 1_400_000,
  requests: 300_000,
  paid: 1_000_000,
  left: 400_000,
  advance: 50_000,
  late: 0,
  lateDays: 0,
  // Без заявки: её ещё не приняли.
  undated: 100_000,
}

describe('financeRows', () => {
  it('рекламодатель видит только свой бренд, брони без договора отдельно', async () => {
    const rows = await rowsFor(mine.user)
    assert.deepEqual(
      rows.map((r) => [r.number, addTotals([r])]),
      [
        [mine.contract.number, MINE],
        [null, { ...addTotals([]), total: 7, left: 7, undated: 7 }],
      ],
    )
    assert.ok(rows.every((r) => r.advertiserId === mine.id))
  })

  it('сотрудники — все; без бренда — ничего', async () => {
    for (const who of [manager, viewer]) {
      const rows = await rowsFor(who)
      assert.equal(rows.length, 3)
      assert.equal(addTotals(rows).total, 1_401_007)
    }
    assert.deepEqual(await rowsFor(await person('advertiser')), [])
  })

  it('закрытый договор виден, только если по нему есть деньги', async () => {
    const [empty, used] = [await brand(), await brand()]
    await single(used, (await format()).id)
    for (const { contract } of [empty, used]) {
      await getDb()
        .update(contracts)
        .set({ status: 'completed' })
        .where(eq(contracts.id, contract.id))
    }
    assert.deepEqual(await rowsFor(empty.user), [])
    assert.equal((await rowsFor(used.user)).length, 1)
  })
})

it('бренд брони разошёлся с договором — деньги у договора целиком', async () => {
  const own = await brand()
  await single(own, (await format()).id, { amount: '300000' })
  await single(own, (await format()).id, {
    amount: '200000',
    advertiserId: null,
  })
  for (const who of [manager, own.user]) {
    const found = (await rowsFor(who)).filter(
      (r) => r.contractId === own.contract.id,
    )
    assert.deepEqual(
      found.map((r) => r.total),
      [500_000],
    )
  }
})

describe('просрочка', () => {
  const today = todayTashkent()
  const at = (days: number) => addDays(today, days)
  const setDue = async (own: typeof mine, paymentDate: string | null) =>
    getDb()
      .update(contracts)
      .set({ paymentDate })
      .where(eq(contracts.id, own.contract.id))
  /** Сводка и страница договора обязаны сойтись. */
  const debt = async (own: typeof mine) => {
    const [row] = await rowsFor(own.user)
    const f = await as(manager, () => contractFinance(own.contract.id))
    assert.deepEqual(f?.totals, addTotals([row]))
    return [row.late, row.lateDays, row.undated]
  }
  /** Бронь на 500 000, оформленная `days` дней назад. */
  const booked = async (
    own: typeof mine,
    days: number,
    values: Parameters<typeof single>[2] = {},
  ) =>
    single(own, (await format()).id, {
      createdAt: new Date(Date.now() - days * 86_400_000),
      ...values,
    })

  it('одиночная бронь — по дате договора, сам день не просрочен', async () => {
    const own = await brand()
    await booked(own, 40)
    assert.deepEqual(await debt(own), [0, 0, 500_000])
    await setDue(own, today)
    assert.deepEqual(await debt(own), [0, 0, 0])
    await setDue(own, at(-1))
    assert.deepEqual(await debt(own), [500_000, 1, 0])
    // Рекламодатель и наблюдатель видят то же.
    const [row] = await rowsFor(viewer).then((rows) =>
      rows.filter((r) => r.contractId === own.contract.id),
    )
    assert.equal(row.late, 500_000)
  })

  it('бронь оформили в день срока — срок действует, позже — не задан', async () => {
    const own = await brand()
    await setDue(own, at(-5))
    await booked(own, 5)
    await booked(own, 4)
    assert.deepEqual(await debt(own), [500_000, 5, 500_000])
  })

  it('заявка и невышедшая — не просрочка, но в остатке', async () => {
    const own = await brand()
    await setDue(own, at(-3))
    await booked(own, 10, { status: 'sent' })
    const missed = await booked(own, 10)
    await getDb()
      .insert(bookingFacts)
      .values({ bookingId: missed.id, outcome: 'missed', createdBy: 'тест' })
    assert.deepEqual(await debt(own), [0, 0, 0])
    const [row] = await rowsFor(own.user)
    assert.equal(row.left, 1_000_000)
  })

  it('заказ — по своему сроку, оплата просрочку уменьшает', async () => {
    const own = await brand()
    await setDue(own, at(-30))
    const order = await placed(own, manager, [
      slot(await format(), day(0)),
      service(await format({ kind: 'service' })),
    ])
    assert.deepEqual(await debt(own), [0, 0, 700_000])
    succeeded(await as(manager, () => setPaymentDue(order.id, at(-2))))
    assert.deepEqual(await debt(own), [700_000, 2, 0])
    succeeded(
      await as(manager, () =>
        addOrderPayment({}, payment({ orderId: order.id }, '600000')),
      ),
    )
    assert.deepEqual(await debt(own), [100_000, 2, 0])
    // В карточке — те же цифры.
    const card = await as(own.user, () => orderPlan(order.id))
    assert.deepEqual(
      [card?.paymentDue, card?.summary.late, card?.summary.lateDays],
      [at(-2), 100_000, 2],
    )
    // Убрать срок у просроченного менеджер уже не вправе.
    const director = await person('director')
    succeeded(await as(director, () => setPaymentDue(order.id, '')))
    assert.deepEqual(await debt(own), [0, 0, 100_000])
  })

  it('деньги заказа закрывают невышедшую публикацию последней', async () => {
    const own = await brand()
    const order = await placed(own, manager, [
      slot(await format(), day(0)),
      slot(await format(), day(1)),
      service(await format({ kind: 'service' })),
    ])
    const [early, late] = order.slots
    await getDb()
      .insert(bookingFacts)
      .values({ bookingId: early.id, outcome: 'missed', createdBy: 'тест' })
    // Последней идёт только невышедшая, а не любая с фактом.
    await publish(late.id)
    succeeded(await as(manager, () => setPaymentDue(order.id, at(-2))))
    assert.deepEqual(await debt(own), [700_000, 2, 0])

    const pay = async (amount: string) =>
      succeeded(
        await as(manager, () =>
          addOrderPayment({}, payment({ orderId: order.id }, amount)),
        ),
      )
    const paid = async () => {
      const card = await as(manager, () => orderPlan(order.id))
      const slots = card?.items.flatMap((i) => i.slots) ?? []
      return [early, late].map(({ id }) =>
        Number(slots.find((s) => s.id === id)?.paid),
      )
    }
    // Ранняя не вышла: вышедшее и услуга оплачены — просрочки нет.
    await pay('700000')
    assert.deepEqual(await paid(), [0, 500_000])
    assert.deepEqual(await debt(own), [0, 0, 0])
    // Остаток у невышедшей есть: следующие деньги идут в неё.
    await pay('100000')
    assert.deepEqual(await paid(), [100_000, 500_000])

    // «Зачесть» раскладывает в том же порядке.
    const { payments } = (await as(manager, () => orderPlan(order.id)))!
    const finance = await person('finance')
    for (const part of payments.flatMap((p) => p.parts)) {
      succeeded(await as(finance, () => returnToAdvance(part.id)))
    }
    assert.deepEqual(await paid(), [0, 0])
    succeeded(await as(manager, () => creditOrder(order.id)))
    assert.deepEqual(await paid(), [100_000, 500_000])
  })
})

describe('contractFinance', () => {
  it('те же итоги, что в сводке; заказ, брони и поступления', async () => {
    for (const who of [manager, viewer, mine.user]) {
      const f = await as(who, () => contractFinance(mine.contract.id))
      assert.ok(f)
      assert.deepEqual(f.totals, MINE)
      assert.deepEqual(
        f.orders.map((o) => [o.id, o.total, o.paid, o.left]),
        [[plan.id, 700_000, 600_000, 100_000]],
      )
      assert.equal(f.slots.length, 2)
      assert.deepEqual(
        f.payments.map((p) => [p.amount, p.parts.length]),
        [
          ['600000.00', 2],
          ['450000.00', 1],
        ],
      )
    }
  })

  it('чужой договор — как несуществующий', async () => {
    for (const id of [other.contract.id, crypto.randomUUID(), 'мусор']) {
      assert.equal(await as(mine.user, () => contractFinance(id)), null)
    }
    const nobody = await person('advertiser')
    assert.equal(
      await as(nobody, () => contractFinance(mine.contract.id)),
      null,
    )
  })
})

it('без входа ничего не отдают', async () => {
  await assert.rejects(financeRows(), /NEXT_REDIRECT/)
  await assert.rejects(contractFinance(mine.contract.id), /NEXT_REDIRECT/)
})
