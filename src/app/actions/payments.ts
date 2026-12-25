'use server'

import { revalidatePath } from 'next/cache'
import { asc, eq, inArray, sql } from 'drizzle-orm'
import { getDb } from '@/db'
import {
  PAYMENT_REQUEST_INDEX,
  bookings,
  orderItems,
  orders,
  payments,
} from '@/db/schema'
import { requireRole } from '@/lib/auth'
import { BOOKING_GONE } from '@/lib/bookings'
import { lockBooking } from '@/lib/data/materials'
import { allocate, charges, lockContract, lockOrder } from '@/lib/data/payments'
import {
  dateField,
  formatSum,
  isUniqueViolation,
  numberField,
  text,
  type FormState,
} from '@/lib/forms'
import { isUuid } from '@/lib/packages'
import { EDITORS } from '@/lib/roles'

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/

const ORDER_GONE = 'Заказ не найден — возможно, его уже отменили'

function refresh() {
  revalidatePath('/today')
  revalidatePath('/calendar')
  revalidatePath('/orders')
  revalidatePath('/orders/plans')
  revalidatePath('/orders/plans/[id]', 'page')
  revalidatePath('/orders/finance')
  revalidatePath('/orders/finance/[contractId]', 'page')
  revalidatePath('/facts')
}

/** Поля поступления — одни для брони и заказа. */
function readPayment(fd: FormData) {
  const requestKey = text(fd, 'requestKey', 36)
  if (!isUuid(requestKey)) {
    return {
      state: { error: 'Форма устарела — закройте её и откройте заново' },
    }
  }
  const amount = numberField(fd, 'amount')
  const date = dateField(fd, 'date')
  const time = text(fd, 'time', 5)

  const errors: Record<string, string> = {}
  if (amount === false || amount <= 0) errors.amount = 'Сумма больше нуля'
  if (!date) errors.date = 'Укажите дату'
  if (!TIME.test(time)) errors.time = 'Укажите время'
  if (Object.keys(errors).length || amount === false || !date) {
    return { state: { errors } }
  }
  return {
    values: {
      requestKey,
      amount: amount.toFixed(2),
      // Дата и время — по Ташкенту.
      paidAt: new Date(`${date}T${time}:00+05:00`),
      comment: text(fd, 'comment', 500),
    },
  }
}

type PaymentValues = NonNullable<ReturnType<typeof readPayment>['values']>

/** Поступление, которое уже записала эта форма: двойной клик, потерянный ответ. */
async function repeated(requestKey: string): Promise<FormState | null> {
  const [saved] = await getDb()
    .select({ amount: payments.amount })
    .from(payments)
    .where(eq(payments.requestKey, requestKey))
  if (!saved) return null
  refresh()
  return {
    ok: true,
    message: `Поступление ${formatSum(saved.amount)} уже внесено прошлой отправкой. Правки, внесённые после неё, не вошли`,
  }
}

/** Записывает поступление; `write` вернёт null, если всё записано. */
async function record(
  fd: FormData,
  write: (values: PaymentValues) => Promise<FormState | null>,
): Promise<FormState> {
  const { values, state } = readPayment(fd)
  if (!values) return state
  const before = await repeated(values.requestKey)
  if (before) return before
  let refused: FormState | null
  try {
    refused = await write(values)
  } catch (err) {
    if (!isUniqueViolation(err, PAYMENT_REQUEST_INDEX)) throw err
    refused = { error: 'Не удалось внести оплату. Попробуйте ещё раз' }
  }
  if (refused) return (await repeated(values.requestKey)) ?? refused
  refresh()
  return {
    ok: true,
    message: `Поступление ${formatSum(values.amount)} внесено`,
  }
}

/** Поступление по публикации. */
export async function addBookingPayment(
  _prev: FormState,
  fd: FormData,
): Promise<FormState> {
  const user = await requireRole(EDITORS)
  const bookingId = text(fd, 'bookingId', 36)
  return record(fd, async ({ requestKey, amount, paidAt, comment }) => {
    const db = getDb()
    const [booking] = isUuid(bookingId)
      ? await db
          .select({ contractId: bookings.contractId })
          .from(bookings)
          .where(eq(bookings.id, bookingId))
      : []
    if (!booking) return { error: BOOKING_GONE }
    const { contractId } = booking
    if (!contractId) {
      return { error: 'Сначала укажите договор брони: оплата идёт по договору' }
    }
    const id = crypto.randomUUID()
    const [, , { rowCount }] = await db.batch([
      lockContract(contractId),
      lockBooking(bookingId),
      // Бронь сняли или перевели на другой договор — не пишем ничего.
      db.execute(sql`
        insert into payments (id, contract_id, amount, paid_at, comment, request_key, created_by)
        select ${id}::uuid, b.contract_id, ${amount}::numeric, ${paidAt.toISOString()}::timestamptz, ${comment}, ${requestKey}::uuid, ${user.name}
        from bookings b
        where b.id = ${bookingId}::uuid and b.contract_id = ${contractId}::uuid`),
      db.execute(sql`
        insert into payment_allocations (payment_id, booking_id, amount, created_by)
        select p.id, ${bookingId}::uuid, p.amount, p.created_by
        from payments p where p.id = ${id}::uuid`),
    ])
    if (rowCount) return null
    refresh()
    const [left] = await db
      .select({ id: bookings.id })
      .from(bookings)
      .where(eq(bookings.id, bookingId))
    return {
      error: left
        ? 'Договор брони сменили, пока форма была открыта. Проверьте бронь и внесите ещё раз'
        : BOOKING_GONE,
    }
  })
}

/**
 * Поступление по заказу целиком или, с `itemId`, по его позиции без публикаций.
 * Деньги идут с ранних публикаций и услуг.
 */
export async function addOrderPayment(
  _prev: FormState,
  fd: FormData,
): Promise<FormState> {
  const user = await requireRole(EDITORS)
  const orderId = text(fd, 'orderId', 36)
  const itemId = text(fd, 'itemId', 36)
  return record(fd, async ({ requestKey, amount, paidAt, comment }) => {
    const db = getDb()
    if (!isUuid(orderId) || (itemId && !isUuid(itemId))) {
      return { error: ORDER_GONE }
    }
    // Договор заказа не меняется: читать его до блокировки можно.
    const [order] = await db
      .select({ contractId: orders.contractId })
      .from(orders)
      .where(eq(orders.id, orderId))
    if (!order) return { error: ORDER_GONE }

    const id = crypto.randomUUID()
    const target = itemId
      ? sql`c.order_id = ${orderId}::uuid and c.order_item_id = ${itemId}::uuid`
      : sql`c.order_id = ${orderId}::uuid`
    const left = sql`(select coalesce(sum(c.due), 0) from ${charges} c where ${target})`
    const items = () =>
      db
        .select({ id: orderItems.id })
        .from(orderItems)
        .where(eq(orderItems.orderId, orderId))
    const [, , , , { rowCount }] = await db.batch([
      lockContract(order.contractId),
      lockOrder(orderId),
      db
        .select({ id: bookings.id })
        .from(bookings)
        .where(inArray(bookings.orderItemId, items()))
        .orderBy(asc(bookings.id))
        .for('update'),
      items().orderBy(asc(orderItems.id)).for('update'),
      db.execute(sql`
        insert into payments (id, contract_id, amount, paid_at, comment, request_key, created_by)
        select ${id}::uuid, o.contract_id, ${amount}::numeric, ${paidAt.toISOString()}::timestamptz, ${comment}, ${requestKey}::uuid, ${user.name}
        from orders o
        where o.id = ${orderId}::uuid and ${amount}::numeric <= ${left}`),
      allocate({
        contractId: order.contractId,
        paymentId: id,
        target,
        createdBy: user.name,
      }),
    ])
    if (rowCount) return null
    refresh()
    const { rows } = await db.execute<{ due: string }>(
      sql`select sum(c.due) as due from ${charges} c where ${target}`,
    )
    if (!rows[0]?.due) {
      return {
        error: itemId
          ? 'Позиция не найдена — возможно, её уже сняли'
          : ORDER_GONE,
      }
    }
    return {
      errors: {
        amount: Number(rows[0].due)
          ? `Больше остатка: осталось ${formatSum(rows[0].due)}`
          : 'Уже оплачено полностью',
      },
    }
  })
}

/** Удалить ошибочное поступление вместе со всеми его зачётами. */
export async function deletePayment(id: string): Promise<FormState> {
  await requireRole(EDITORS)
  if (!isUuid(id)) return { error: 'Поступление уже удалено' }
  const db = getDb()
  const [, removed] = await db.batch([
    lockContract(
      sql`(select p.contract_id from ${payments} p where p.id = ${id}::uuid)`,
    ),
    db.delete(payments).where(eq(payments.id, id)).returning({
      id: payments.id,
    }),
  ])
  if (!removed.length) return { error: 'Поступление уже удалено' }
  refresh()
  return { ok: true, message: 'Поступление удалено' }
}
