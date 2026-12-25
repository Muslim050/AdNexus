import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { updateBooking } from '@/app/actions/bookings'
import { cancelOrder } from '@/app/actions/orders'
import {
  addBookingPayment,
  addOrderPayment,
  deletePayment,
} from '@/app/actions/payments'
import { listedBookings } from '@/lib/data/bookings'
import { listOrders } from '@/lib/data/orders'
import { listPlans, orderPlan } from '@/lib/data/plans'
import {
  as,
  bookingForm,
  bookingRow,
  brand,
  changesNothing,
  day,
  during,
  forbidden,
  format,
  formData,
  payIn,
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
    requestKey: crypto.randomUUID(),
    bookingId,
    amount: '100000',
    date: '2026-03-10',
    time: '12:00',
    ...changes,
  })

const add = (bookingId: string, changes?: Record<string, string>) =>
  as(manager, () => addBookingPayment({}, paymentForm(bookingId, changes)))
const remove = (id: string) => as(manager, () => deletePayment(id))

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
      payments.map(
        ({ id, paymentId, ...p }) => (assert.ok(id && paymentId), p),
      ),
      [
        {
          amount: '150000.50',
          total: '150000.50',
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
    succeeded(await remove(extra.paymentId))
    const { payments, paid } = await card(booking.id)
    assert.deepEqual(
      [payments.map((p) => p.comment), paid],
      [['верная'], '200000.00'],
    )
    const { error } = await changesNothing(() => remove(extra.paymentId))
    assert.match(error ?? '', /уже удалено/)
  })

  it('два удаления сразу: второе — «уже удалено»', async () => {
    const booking = await booked()
    succeeded(await add(booking.id))
    const [{ paymentId: id }] = (await card(booking.id)).payments
    const states = await Promise.all([remove(id), remove(id)])
    assert.equal(states.filter((s) => s.ok).length, 1)
    assert.match(states.find((s) => !s.ok)?.error ?? '', /уже удалено/)
  })
})

it('viewer и рекламодатель оплату не вносят и не удаляют', async () => {
  const booking = await booked()
  succeeded(await add(booking.id))
  const [{ paymentId: id }] = (await card(booking.id)).payments
  for (const who of [viewer, client.user]) {
    await forbidden(who, () => addBookingPayment({}, paymentForm(booking.id)))
    await forbidden(who, () => deletePayment(id))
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
    await remove((await card(over.id)).payments[0].paymentId)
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
    assert.deepEqual(await shown(), [1_200_000, 700_000, 600_000])
    await remove((await card(plan.slots[0].id)).payments[0].paymentId)
    assert.deepEqual(await shown(), [1_200_000, 100_000, 1_100_000])
  })
})

describe('повтор отправки', () => {
  it('та же форма ещё раз — одно поступление, правки не вошли', async () => {
    const booking = await booked()
    const requestKey = crypto.randomUUID()
    succeeded(await add(booking.id, { requestKey }))
    const again = await changesNothing(() =>
      add(booking.id, { requestKey, amount: '999' }),
    )
    assert.match(succeeded(again).message ?? '', /100\s000 сум уже внесено/)
  })

  it('две отправки сразу — одно поступление', async () => {
    const booking = await booked()
    const requestKey = crypto.randomUUID()
    const states = await during(
      (tx) =>
        tx.query('select 1 from bookings where id = $1 for update', [
          booking.id,
        ]),
      () =>
        Promise.all([
          add(booking.id, { requestKey }),
          add(booking.id, { requestKey }),
        ]),
      2,
    )
    states.forEach(succeeded)
    assert.equal((await card(booking.id)).paid, '100000.00')
  })

  it('без ключа форма не принимается', async () => {
    const booking = await booked()
    const { error } = await changesNothing(() =>
      add(booking.id, { requestKey: '' }),
    )
    assert.match(error ?? '', /Форма устарела/)
  })
})

describe('оплата заказа', () => {
  /** Публикации 5-го и 1-го дня по 500 000 и услуга к 3-му за 200 000. */
  async function ordered(own: typeof client = client) {
    const plan = await placed(own, manager, [
      slot(await format(), day(5)),
      slot(await format(), day(1)),
      service(await format({ kind: 'service' }), day(3)),
    ])
    return { plan, late: plan.slots[0], early: plan.slots[1] }
  }
  const orderPayment = (
    orderId: string,
    amount: string,
    more: Record<string, string> = {},
  ) => paymentForm('', { orderId, amount, ...more })
  const payOrder = (...args: Parameters<typeof orderPayment>) =>
    as(manager, () => addOrderPayment({}, orderPayment(...args)))

  /** Оплачено: ранняя публикация, услуга, поздняя. */
  const spread = async (plan: Awaited<ReturnType<typeof ordered>>['plan']) => {
    const opened = await as(manager, () => orderPlan(plan.id))
    assert.ok(opened)
    const [late, early, extra] = opened.items
    return [early.slots[0].paid, extra.paid, late.slots[0].paid].map(Number)
  }

  it('идёт с ранних публикаций и услуг, до тийина', async () => {
    const { plan } = await ordered()
    succeeded(await payOrder(plan.id, '0,01'))
    assert.deepEqual(await spread(plan), [0.01, 0, 0])
    succeeded(await payOrder(plan.id, '600 000'))
    assert.deepEqual(await spread(plan), [500_000, 100_000.01, 0])
    succeeded(await payOrder(plan.id, '599 999,99'))
    assert.deepEqual(await spread(plan), [500_000, 200_000, 500_000])
    const { errors } = await changesNothing(() => payOrder(plan.id, '1'))
    assert.match(errors?.amount ?? '', /оплачено полностью/)
  })

  it('больше остатка — ошибка у поля', async () => {
    const { plan } = await ordered()
    const { errors } = await changesNothing(() =>
      payOrder(plan.id, '1 200 000,01'),
    )
    assert.match(errors?.amount ?? '', /осталось 1\s200\s000 сум/)
  })

  it('за услугу — только на неё', async () => {
    const { plan } = await ordered()
    const itemId = plan.items[2].id
    succeeded(await payOrder(plan.id, '50000', { itemId }))
    assert.deepEqual(await spread(plan), [0, 50_000, 0])
    const { errors } = await changesNothing(() =>
      payOrder(plan.id, '150001', { itemId }),
    )
    assert.match(errors?.amount ?? '', /осталось 150\s000 сум/)
  })

  it('чужая позиция, позиция с публикациями, нет заказа — отказ', async () => {
    const [{ plan }, stranger] = [await ordered(), await ordered()]
    for (const itemId of [stranger.plan.items[2].id, plan.items[0].id]) {
      const { error } = await changesNothing(() =>
        payOrder(plan.id, '1', { itemId }),
      )
      assert.match(error ?? '', /Позиция не найдена/)
    }
    for (const id of [crypto.randomUUID(), 'мусор']) {
      const { error } = await changesNothing(() => payOrder(id, '1'))
      assert.match(error ?? '', /Заказ не найден/)
    }
  })

  it('два сотрудника сразу — больше остатка не внесут', async () => {
    const { plan } = await ordered()
    const states = await during(
      (tx) =>
        tx.query('select 1 from orders where id = $1 for update', [plan.id]),
      () =>
        Promise.all([payOrder(plan.id, '700000'), payOrder(plan.id, '700000')]),
      2,
    )
    assert.equal(states.filter((s) => s.ok).length, 1)
    assert.deepEqual(await spread(plan), [500_000, 200_000, 0])
  })

  it('заказ отменили, пока вносили, — денег не записано', async () => {
    const { plan } = await ordered()
    const { error } = await during(
      async (tx) => {
        const theirs = '(select id from order_items where order_id = $1)'
        await tx.query('select 1 from orders where id = $1 for update', [
          plan.id,
        ])
        await tx.query(
          `delete from bookings where order_item_id in ${theirs}`,
          [plan.id],
        )
        await tx.query('delete from orders where id = $1', [plan.id])
      },
      () => payOrder(plan.id, '100'),
    )
    assert.match(error ?? '', /Заказ не найден/)
  })

  it('оплаченная услуга не даёт отменить заказ', async () => {
    const { plan } = await ordered()
    succeeded(await payOrder(plan.id, '1', { itemId: plan.items[2].id }))
    const { error } = await changesNothing(() =>
      as(manager, () => cancelOrder(plan.id, plan.seen)),
    )
    assert.match(error ?? '', /Есть поступления/)
  })

  it('поступление в карточке: куда ушло; чужим не видно', async () => {
    const own = await brand()
    const { plan, early } = await ordered(own)
    succeeded(await payOrder(plan.id, '600000'))
    const opened = await as(own.user, () => orderPlan(plan.id))
    const [payment] = opened?.payments ?? []
    assert.equal(payment.amount, '600000.00')
    assert.deepEqual(
      payment.parts.map((p) => [p.bookingId, p.amount, p.orderNumber]).sort(),
      [
        [early.id, '500000.00', plan.order.number],
        [null, '100000.00', plan.order.number],
      ].sort(),
    )
    // В карточке публикации — её доля и всё поступление.
    const [part] = (await card(early.id)).payments
    assert.deepEqual([part.amount, part.total], ['500000.00', '600000.00'])
    assert.equal(await as(client.user, () => orderPlan(plan.id)), null)
    // Удаление снимает деньги со всех строк сразу.
    succeeded(await remove(payment.id))
    assert.deepEqual(await spread(plan), [0, 0, 0])
  })

  it('viewer и рекламодатель не вносят', async () => {
    const { plan } = await ordered()
    for (const who of [viewer, client.user]) {
      await forbidden(who, () =>
        addOrderPayment({}, orderPayment(plan.id, '1')),
      )
    }
  })
})

describe('правка оплаченной брони', () => {
  const update = (
    booking: Awaited<ReturnType<typeof booked>>,
    changes: Record<string, string>,
    who: typeof manager = manager,
  ) =>
    as(who, () =>
      updateBooking(
        {},
        bookingForm(booking, { managerId: manager.id, ...changes }),
      ),
    )

  it('сумма не ниже оплаченной, договор прежний', async () => {
    const booking = await booked()
    succeeded(await add(booking.id, { amount: '300000' }))
    const low = await changesNothing(() =>
      update(booking, { amount: '299999.99' }),
    )
    assert.match(low.errors?.amount ?? '', /Уже оплачено 300\s000 сум/)
    const other = await brand()
    const moved = await changesNothing(() =>
      update(booking, {
        advertiserId: other.id,
        contractId: other.contract.id,
      }),
    )
    assert.match(moved.errors?.contractId ?? '', /договор не меняется/)
    succeeded(await update(booking, { amount: '300000' }))
    assert.equal((await bookingRow(booking.id)).amount, '300000.00')
  })

  it('без оплаты договор и сумма меняются', async () => {
    const booking = await booked()
    const other = await brand()
    succeeded(
      await update(booking, {
        advertiserId: other.id,
        contractId: other.contract.id,
        amount: '1',
      }),
    )
    assert.equal((await bookingRow(booking.id)).contractId, other.contract.id)
  })

  it('оплату внесли, пока бронь правили, — сумма ниже не станет', async () => {
    const booking = await booked({ amount: '50' })
    const { errors } = await during(
      (tx) => payIn(tx, booking.id),
      () => update(booking, { amount: '10' }),
    )
    assert.match(errors?.amount ?? '', /Уже оплачено 100 сум/)
  })

  it('бронь без договора оплату не принимает', async () => {
    const booking = await booked({ contractId: null })
    const { error } = await changesNothing(() => add(booking.id))
    assert.match(error ?? '', /укажите договор/)
  })
})
