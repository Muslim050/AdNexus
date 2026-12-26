import assert from 'node:assert/strict'
import { afterEach, describe, it } from 'node:test'
import { eq } from 'drizzle-orm'
import { getDb } from '@/db'
import { contracts, payments } from '@/db/schema'
import { deleteBooking, updateBooking } from '@/app/actions/bookings'
import { cancelOrder, removeOrderItem } from '@/app/actions/orders'
import {
  addBookingPayment,
  addContractPayment,
  addOrderPayment,
  creditBooking,
  creditOrder,
  deletePayment,
  returnToAdvance,
} from '@/app/actions/payments'
import { moneyOf } from '@/lib/orderPlan'
import { listedBookings } from '@/lib/data/bookings'
import { contractFinance, financeRows } from '@/lib/data/finance'
import { listOrders } from '@/lib/data/orders'
import { listPayments } from '@/lib/data/payments'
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
  orderRows,
  format,
  formData,
  pay,
  payIn,
  payItem,
  person,
  placed,
  publish,
  service,
  single,
  slot,
  succeeded,
  setupStand,
} from './db/stand'
import { revalidated } from './stubs/cache'

let manager: Awaited<ReturnType<typeof person>>
let viewer: typeof manager
let finance: typeof manager
let client: Awaited<ReturnType<typeof brand>>
setupStand(async () => {
  manager = await person('manager')
  finance = await person('finance')
  viewer = await person('viewer')
  client = await brand()
})

/** Незачтённые деньги договора, как их видит сводка. */
async function advance(buyer: { contract: { id: string } }) {
  const f = await as(manager, () => contractFinance(buyer.contract.id))
  assert.ok(f)
  return f.totals.advance
}

/** Главное равенство: поступило = зачтено + аванс, и лишнего не зачли. */
afterEach(async () => {
  for (const { contractId, paid, advance: rest } of await as(
    manager,
    financeRows,
  )) {
    if (!contractId) continue
    const f = await as(manager, () => contractFinance(contractId))
    const received = f?.payments.reduce((sum, p) => sum + Number(p.amount), 0)
    assert.ok(Math.abs((received ?? 0) - paid - rest) < 0.001)
    for (const p of f?.payments ?? []) {
      const spent = p.parts.reduce((sum, part) => sum + Number(part.amount), 0)
      assert.ok(spent < Number(p.amount) + 0.001, 'Зачли больше, чем пришло')
    }
  }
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
/** Удаляет то, что показано: в карточке брони `id` строки — зачёт. */
const remove = (p: {
  id: string
  paymentId?: string
  parts: { id: string }[]
}) =>
  as(finance, () =>
    deletePayment(
      p.paymentId ?? p.id,
      p.parts.map((part) => part.id),
    ),
  )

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
        ({ id, paymentId, parts, ...p }) => (
          assert.ok(paymentId),
          assert.deepEqual(
            parts.map((part) => part.id),
            [id],
          ),
          p
        ),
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
    succeeded(await remove(extra))
    const { payments, paid } = await card(booking.id)
    assert.deepEqual(
      [payments.map((p) => p.comment), paid],
      [['верная'], '200000.00'],
    )
    const { error } = await changesNothing(() => remove(extra))
    assert.match(error ?? '', /уже удалено/)
  })

  it('два удаления сразу: второе — «уже удалено»', async () => {
    const booking = await booked()
    succeeded(await add(booking.id))
    const [shown] = (await card(booking.id)).payments
    const states = await Promise.all([remove(shown), remove(shown)])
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

  it('публикации: лишнее по одной не гасит долг другой', async () => {
    const own = await brand()
    const [over, debt] = [
      await booked({}, own),
      await booked({ date: day(1) }, own),
    ]
    assert.deepEqual(await totals(own.user), [1_000_000, 0, 1_000_000])
    succeeded(await add(over.id, { amount: '700000' }))
    succeeded(await add(debt.id, { amount: '0,5' }))
    assert.deepEqual(await totals(own.user), [1_000_000, 500_000.5, 499_999.5])
    await remove((await card(over.id)).payments[0])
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
    assert.deepEqual(await shown(), [1_200_000, 600_000, 600_000])
    await remove((await card(plan.slots[0].id)).payments[0])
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
    const { message } = succeeded(await payOrder(plan.id, '1'))
    assert.match(message ?? '', /1 сум внесено в аванс договора/)
  })

  it('больше остатка — лишнее в аванс', async () => {
    const own = await brand()
    const { plan } = await ordered(own)
    const { message } = succeeded(await payOrder(plan.id, '1 200 000,01'))
    assert.match(message ?? '', /1\s200\s000 сум зачтено, 0,01 сум — в аванс/)
    assert.deepEqual(await spread(plan), [500_000, 200_000, 500_000])
    assert.equal(await advance(own), 0.01)
  })

  it('за услугу — только на неё', async () => {
    const own = await brand()
    const { plan } = await ordered(own)
    const itemId = plan.items[2].id
    succeeded(await payOrder(plan.id, '50000', { itemId }))
    assert.deepEqual(await spread(plan), [0, 50_000, 0])
    succeeded(await payOrder(plan.id, '150001', { itemId }))
    assert.deepEqual(await spread(plan), [0, 200_000, 0])
    assert.equal(await advance(own), 1)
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

  it('два сотрудника сразу — зачтут не больше остатка', async () => {
    const own = await brand()
    const { plan } = await ordered(own)
    const states = await during(
      (tx) =>
        tx.query('select 1 from orders where id = $1 for update', [plan.id]),
      () =>
        Promise.all([payOrder(plan.id, '700000'), payOrder(plan.id, '700000')]),
      2,
    )
    states.forEach(succeeded)
    assert.deepEqual(await spread(plan), [500_000, 200_000, 500_000])
    assert.equal(await advance(own), 200_000)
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
    succeeded(await remove(payment))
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
    assert.match(
      low.errors?.amount ?? '',
      /Уже оплачено 300\s000 сум.*финансы или администратор/,
    )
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
    assert.match(errors?.amount ?? '', /меньше нынешней, 50 сум/)
  })

  it('старая переплата: ниже нынешней суммы нельзя, прочее правится', async () => {
    const booking = await booked()
    await pay(booking.id, '600000')
    const { errors } = await changesNothing(() =>
      update(booking, { amount: '499999' }),
    )
    assert.match(errors?.amount ?? '', /меньше нынешней, 500\s000 сум/)
    succeeded(await update(booking, { comment: 'новый' }))
    assert.equal((await bookingRow(booking.id)).comment, 'новый')
  })

  it('рекламодатель у оплаченной заявки договор не меняет', async () => {
    const booking = await booked({ status: 'sent' })
    succeeded(await add(booking.id))
    const [second] = await getDb()
      .insert(contracts)
      .values({ advertiserId: client.id, number: 'второй' })
      .returning()
    const { error } = await changesNothing(() =>
      update(booking, { contractId: second.id }, client.user),
    )
    assert.match(error ?? '', /уже есть оплата — изменить её может менеджер/)
  })

  it('бронь без договора оплату не принимает', async () => {
    const booking = await booked({ contractId: null })
    const { error } = await changesNothing(() => add(booking.id))
    assert.match(error ?? '', /укажите договор/)
  })
})

describe('аванс', () => {
  const deposit = async (own: typeof client, amount: string, date?: string) =>
    succeeded(
      await as(manager, () =>
        addContractPayment(
          {},
          paymentForm('', {
            contractId: own.contract.id,
            amount,
            ...(date && { date }),
          }),
        ),
      ),
    )
  const credit = (id: string) => as(manager, () => creditOrder(id))
  const bookingCredit = (id: string) => as(manager, () => creditBooking(id))
  const giveBack = (id: string) => as(finance, () => returnToAdvance(id))
  const ordered = async (own: typeof client) =>
    placed(own, manager, [
      slot(await format(), day(0)),
      service(await format({ kind: 'service' }), day(1)),
    ])
  const paidOf = async (id: string) =>
    (await as(manager, () => orderPlan(id)))?.summary.paid

  it('лежит на договоре, долг не уменьшает; повтор формы — один', async () => {
    const own = await brand()
    const plan = await ordered(own)
    const fd = paymentForm('', { contractId: own.contract.id })
    succeeded(await as(manager, () => addContractPayment({}, fd)))
    succeeded(await as(manager, () => addContractPayment({}, fd)))
    assert.equal(await advance(own), 100_000)
    const opened = await as(own.user, () => orderPlan(plan.id))
    assert.deepEqual(
      [opened?.advance, opened?.summary.left],
      [100_000, 700_000],
    )
  })

  it('договора нет — отказ', async () => {
    for (const contractId of [crypto.randomUUID(), 'мусор']) {
      const { error } = await changesNothing(() =>
        as(manager, () =>
          addContractPayment({}, paymentForm('', { contractId })),
        ),
      )
      assert.match(error ?? '', /Договор не найден/)
    }
  })

  it('зачитывается меньшее из аванса и остатка, старые деньги первыми', async () => {
    const own = await brand()
    const plan = await ordered(own)
    await deposit(own, '600000', '2026-03-20')
    await deposit(own, '300000', '2026-03-01')
    const { message } = succeeded(await credit(plan.id))
    assert.match(message ?? '', /зачтено 700\s000 сум/)
    assert.equal(await advance(own), 200_000)
    const f = await as(manager, () => contractFinance(own.contract.id))
    assert.deepEqual(
      f?.payments.map((p) => p.parts.map((part) => part.amount)),
      [['300000.00'], ['200000.00', '200000.00']],
    )
    const again = await changesNothing(() => credit(plan.id))
    assert.match(again.error ?? '', /Зачитывать нечего/)
  })

  it('два заказа сразу одни деньги не потратят', async () => {
    const own = await brand()
    const plans = [await ordered(own), await ordered(own)]
    await deposit(own, '900000')
    const states = await during(
      (tx) =>
        tx.query('select 1 from contracts where id = $1 for update', [
          own.contract.id,
        ]),
      () => Promise.all(plans.map((p) => credit(p.id))),
      2,
    )
    states.forEach(succeeded)
    const paid = await Promise.all(plans.map((p) => paidOf(p.id)))
    assert.deepEqual(paid.sort(), [200_000, 700_000])
    assert.equal(await advance(own), 0)
  })

  it('в бронь — только свой договор', async () => {
    const [own, stranger] = [await brand(), await brand()]
    await deposit(stranger, '100')
    const booking = await booked({}, own)
    const { error } = await changesNothing(() => bookingCredit(booking.id))
    assert.match(error ?? '', /Зачитывать нечего/)
    await deposit(own, '100')
    succeeded(await bookingCredit(booking.id))
    const shown = await card(booking.id)
    assert.deepEqual([shown.paid, Number(shown.advance)], ['100.00', 0])
    assert.equal(await advance(stranger), 100)
  })

  it('зачёт возвращается в аванс, повтор — отказ', async () => {
    const own = await brand()
    const booking = await booked({}, own)
    succeeded(await add(booking.id))
    const [part] = (await card(booking.id)).payments
    succeeded(await giveBack(part.id))
    assert.equal(await advance(own), 100_000)
    assert.equal((await card(booking.id)).paid, '0.00')
    const { error } = await changesNothing(() => giveBack(part.id))
    assert.match(error ?? '', /уже возвращён/)
  })

  it('снятая бронь возвращает деньги, если сумму видели', async () => {
    const own = await brand()
    const booking = await booked({}, own)
    succeeded(await add(booking.id))
    const seen = (await card(booking.id)).payments.map((p) => p.id)
    succeeded(await add(booking.id, { amount: '5' }))
    const { error } = await changesNothing(() =>
      as(manager, () => deleteBooking(booking.id, seen)),
    )
    assert.match(error ?? '', /Оплата брони изменилась/)
    const now = (await card(booking.id)).payments.map((p) => p.id)
    const { message } = succeeded(
      await as(manager, () => deleteBooking(booking.id, now)),
    )
    assert.match(message ?? '', /100\s005 сум — в авансе/)
    assert.equal(await advance(own), 100_005)
  })

  it('отменённый заказ возвращает деньги публикаций и услуг', async () => {
    const own = await brand()
    const plan = await ordered(own)
    await deposit(own, '600000')
    succeeded(await credit(plan.id))
    const { error } = await changesNothing(() =>
      as(manager, () => cancelOrder(plan.id, plan.seen)),
    )
    assert.match(error ?? '', /Оплата изменилась/)
    // Окно собирает зачёты из карточки заказа — так же и здесь.
    const shown = await as(manager, () => orderPlan(plan.id))
    assert.ok(shown)
    const paid = moneyOf(shown.payments, shown.items).map((p) => p.id)
    assert.equal(paid.length, 2)
    const { message } = succeeded(
      await as(manager, () => cancelOrder(plan.id, { ...plan.seen, paid })),
    )
    assert.match(message ?? '', /600\s000 сум — в авансе/)
    assert.equal(await advance(own), 600_000)
  })

  it('услугу оплатили, пока её снимали, — остаётся', async () => {
    const own = await brand()
    const plan = await ordered(own)
    const itemId = plan.items[1].id
    const { error } = await during(
      (tx) =>
        tx.query(
          `with p as (
             insert into payments (contract_id, amount, paid_at, request_key, created_by)
             values ($1, 100, now(), gen_random_uuid(), 'касса') returning id
           )
           insert into payment_allocations (payment_id, order_item_id, amount, created_by)
           select id, $2::uuid, 100, 'касса' from p`,
          [own.contract.id, itemId],
        ),
      () => as(manager, () => removeOrderItem(plan.id, itemId, plan.seen)),
    )
    assert.match(error ?? '', /Оплата изменилась/)
    assert.equal(await paidOf(plan.id), 100)
  })

  it('с фактом бронь не снимается и с увиденной оплатой', async () => {
    const booking = await booked()
    succeeded(await add(booking.id))
    await publish(booking.id)
    const seen = (await card(booking.id)).payments.map((p) => p.id)
    const { error } = await changesNothing(() =>
      as(manager, () => deleteBooking(booking.id, seen)),
    )
    assert.match(error ?? '', /есть факт публикации/)
  })

  it('рекламодатель оплаченную заявку не отменит, даже назвав зачёты', async () => {
    const own = await brand()
    const booking = await booked({ status: 'sent' }, own)
    succeeded(await add(booking.id))
    const seen = (await card(booking.id)).payments.map((p) => p.id)
    const { error } = await changesNothing(() =>
      as(own.user, () => deleteBooking(booking.id, seen)),
    )
    assert.match(error ?? '', /уже есть оплата/)
  })

  it('снятая оплаченная услуга возвращает деньги, заказ остаётся', async () => {
    const own = await brand()
    const plan = await ordered(own)
    const itemId = plan.items[1].id
    await payItem(plan, itemId)
    const { seen } = await orderRows(plan.id)
    const { message } = succeeded(
      await as(manager, () => removeOrderItem(plan.id, itemId, seen)),
    )
    assert.match(message ?? '', /снята, 100 сум — в авансе/)
    assert.equal(await advance(own), 100)
    assert.equal((await orderRows(plan.id)).items.length, 1)
  })

  it('аванс зачли, пока подтверждали удаление, — переспросит', async () => {
    const own = await brand()
    const plan = await ordered(own)
    await deposit(own, '900000')
    const shown = async () =>
      (await as(manager, () => contractFinance(own.contract.id)))!.payments[0]
    const before = await shown()
    succeeded(await credit(plan.id))
    const { error } = await changesNothing(() => remove(before))
    assert.match(error ?? '', /успели зачесть/)
    assert.equal(await paidOf(plan.id), 700_000)
    succeeded(await remove(await shown()))
    assert.equal(await paidOf(plan.id), 0)
  })

  it('договор брони сменили посреди зачёта и оплаты — чужих денег нет', async () => {
    const [own, other] = [await brand(), await brand()]
    await deposit(own, '100000')
    for (const [act, refusal] of [
      [bookingCredit, /договор сменили/],
      [add, /Договор брони сменили/],
    ] as const) {
      const booking = await booked({}, own)
      const { error } = await during(
        (tx) =>
          tx.query('update bookings set contract_id = $1 where id = $2', [
            other.contract.id,
            booking.id,
          ]),
        () => act(booking.id),
      )
      assert.match(error ?? '', refusal)
      assert.equal((await card(booking.id)).paid, '0.00')
    }
    assert.equal(await advance(own), 100_000)
  })

  it('чужой бренд поступлений не видит', async () => {
    const own = await brand()
    await deposit(own, '100')
    const seenBy = (who: typeof manager) =>
      as(who, () => listPayments(eq(payments.contractId, own.contract.id)))
    assert.equal((await seenBy(own.user)).length, 1)
    assert.deepEqual(await seenBy(client.user), [])
    assert.deepEqual(await seenBy(await person('advertiser')), [])
  })

  it('viewer и рекламодатель аванс не трогают', async () => {
    const own = await brand()
    const plan = await ordered(own)
    succeeded(await add(plan.slots[0].id))
    await deposit(own, '100')
    const [part] = (await card(plan.slots[0].id)).payments
    for (const who of [viewer, own.user]) {
      const fd = paymentForm('', { contractId: own.contract.id })
      await forbidden(who, () => addContractPayment({}, fd))
      await forbidden(who, () => creditOrder(plan.id))
      await forbidden(who, () => creditBooking(plan.slots[0].id))
      await forbidden(who, () => returnToAdvance(part.id))
    }
  })
})
