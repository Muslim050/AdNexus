import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { addBookingPayment, deleteBookingPayment } from '@/app/actions/bookings'
import { listedBookings } from '@/lib/data/bookings'
import { listOrders } from '@/lib/data/orders'
import { listPlans, orderPlan } from '@/lib/data/plans'
import {
  as,
  bookingRow,
  brand,
  changesNothing,
  day,
  during,
  forbidden,
  format,
  formData,
  person,
  placed,
  service,
  single,
  slot,
  succeeded,
  setupStand,
} from './db/stand'
import { revalidated } from './stubs/cache'

let manager: Awaited<ReturnType<typeof person>>
let viewer: typeof manager
let client: Awaited<ReturnType<typeof brand>>
setupStand(async () => {
  manager = await person('manager')
  viewer = await person('viewer')
  client = await brand()
})

const paymentForm = (bookingId: string, changes: Record<string, string> = {}) =>
  formData({
    bookingId,
    amount: '100000',
    date: '2026-03-10',
    time: '12:00',
    ...changes,
  })

const add = (bookingId: string, changes?: Record<string, string>) =>
  as(manager, () => addBookingPayment({}, paymentForm(bookingId, changes)))
const remove = (id: string) => as(manager, () => deleteBookingPayment(id))

/** Одиночная бронь за 500 000 сум. */
const booked = async (
  values?: Parameters<typeof single>[2],
  buyer: typeof client = client,
) => single(buyer, (await format()).id, values)

/** Бронь, как её показывает карточка. */
async function card(id: string, who: typeof manager = manager) {
  const { date } = await bookingRow(id)
  const { rows } = await as(who, () => listedBookings(date, date))
  const found = rows.find((r) => r.id === id)
  assert.ok(found)
  return found
}

describe('внесение оплаты', () => {
  it('сумма, комментарий, кто внёс; время — по Ташкенту', async () => {
    const booking = await booked()
    const state = succeeded(
      await add(booking.id, {
        amount: '150 000,50',
        date: '2026-03-10',
        time: '02:30',
        comment: 'предоплата',
      }),
    )
    assert.match(state.message ?? '', /150\s000,5 сум внесено/)
    const { payments, paid } = await card(booking.id)
    assert.deepEqual(
      payments.map(({ id, ...p }) => (assert.ok(id), p)),
      [
        {
          amount: '150000.50',
          // Полтретьего ночи в Ташкенте — ещё 9 марта по UTC.
          paidAt: '2026-03-09T21:30:00.000Z',
          comment: 'предоплата',
          createdBy: manager.name,
        },
      ],
    )
    assert.equal(paid, '150000.50')
    for (const page of ['/orders', '/orders/plans', '/calendar', '/today']) {
      assert.ok(revalidated.has(page), page)
    }
  })

  it('история — по дате оплаты, в одну минуту — по порядку внесения', async () => {
    const booking = await booked()
    for (const [comment, date] of [
      ['вторая', '2026-03-10'],
      ['третья', '2026-03-10'],
      ['первая', '2026-03-01'],
    ]) {
      succeeded(await add(booking.id, { comment, date }))
    }
    assert.deepEqual(
      (await card(booking.id)).payments.map((p) => p.comment),
      ['первая', 'вторая', 'третья'],
    )
  })

  for (const [field, value] of [
    ['amount', '0'],
    ['amount', ''],
    ['amount', '-1'],
    ['amount', 'сто'],
    ['date', ''],
    ['date', '10.03.2026'],
    ['time', ''],
    ['time', '24:00'],
  ]) {
    it(`${field}: «${value}» — ошибка у поля`, async () => {
      const booking = await booked()
      const { errors } = await changesNothing(() =>
        add(booking.id, { [field]: value }),
      )
      assert.deepEqual(Object.keys(errors ?? {}), [field])
    })
  }

  it('брони нет — отказ', async () => {
    const { error } = await changesNothing(() => add(crypto.randomUUID()))
    assert.match(error ?? '', /Бронь не найдена/)
  })

  it('бронь сняли, пока оплату вносили, — отказ', async () => {
    const booking = await booked()
    const { error } = await during(
      (tx) => tx.query('delete from bookings where id = $1', [booking.id]),
      () => add(booking.id),
    )
    assert.match(error ?? '', /Бронь не найдена/)
  })
})

describe('удаление оплаты', () => {
  it('удаляет одну, остальные на месте; повтор — «уже удалено»', async () => {
    const booking = await booked()
    succeeded(await add(booking.id, { comment: 'лишняя' }))
    succeeded(await add(booking.id, { comment: 'верная', amount: '200000' }))
    const [extra] = (await card(booking.id)).payments
    succeeded(await remove(extra.id))
    const { payments, paid } = await card(booking.id)
    assert.deepEqual(
      [payments.map((p) => p.comment), paid],
      [['верная'], '200000.00'],
    )
    const { error } = await changesNothing(() => remove(extra.id))
    assert.match(error ?? '', /уже удалено/)
  })

  it('два удаления сразу: второе — «уже удалено»', async () => {
    const booking = await booked()
    succeeded(await add(booking.id))
    const [{ id }] = (await card(booking.id)).payments
    const states = await Promise.all([remove(id), remove(id)])
    assert.equal(states.filter((s) => s.ok).length, 1)
    assert.match(states.find((s) => !s.ok)?.error ?? '', /уже удалено/)
  })
})

it('viewer и рекламодатель оплату не вносят и не удаляют', async () => {
  const booking = await booked()
  succeeded(await add(booking.id))
  const [{ id }] = (await card(booking.id)).payments
  for (const who of [viewer, client.user]) {
    await forbidden(who, () => addBookingPayment({}, paymentForm(booking.id)))
    await forbidden(who, () => deleteBookingPayment(id))
  }
  // Но историю своей брони рекламодатель видит.
  assert.equal((await card(booking.id, client.user)).payments.length, 1)
})

describe('итоги', () => {
  const totals = async (who: typeof manager) => {
    const { stats } = await as(who, () =>
      listOrders({ status: 'all', page: 1 }),
    )
    return [stats.total, stats.paid, stats.remaining]
  }

  it('публикации: переплата одной не гасит долг другой', async () => {
    const own = await brand()
    const [over, debt] = [
      await booked({}, own),
      await booked({ date: day(1) }, own),
    ]
    assert.deepEqual(await totals(own.user), [1_000_000, 0, 1_000_000])
    succeeded(await add(over.id, { amount: '700000' }))
    succeeded(await add(debt.id, { amount: '0,5' }))
    assert.deepEqual(await totals(own.user), [1_000_000, 700_000.5, 499_999.5])
    await remove((await card(over.id)).payments[0].id)
    assert.deepEqual(await totals(own.user), [1_000_000, 0.5, 999_999.5])
  })

  it('заказ: список и карточка сходятся после внесения и удаления', async () => {
    const own = await brand()
    const plan = await placed(own, manager, [
      slot(await format(), day(0)),
      slot(await format(), day(1)),
      service(await format({ kind: 'service' })),
    ])
    const shown = async () => {
      const { rows } = await as(own.user, () => listPlans({ page: 1 }))
      const opened = await as(own.user, () => orderPlan(plan.id))
      assert.deepEqual(opened?.summary, rows[0].summary)
      const { total, paid, left } = rows[0].summary
      return [total, paid, left]
    }
    succeeded(await add(plan.slots[0].id, { amount: '600000' }))
    succeeded(await add(plan.slots[1].id, { amount: '100000' }))
    // Услуга на 200 000 в «Остаток» пока не входит: вносить её некуда.
    assert.deepEqual(await shown(), [1_200_000, 700_000, 400_000])
    await remove((await card(plan.slots[0].id)).payments[0].id)
    assert.deepEqual(await shown(), [1_200_000, 100_000, 900_000])
  })
})
