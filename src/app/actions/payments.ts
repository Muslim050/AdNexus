'use server'

import { revalidatePath } from 'next/cache'
import { and, asc, eq, inArray, sql, type SQL } from 'drizzle-orm'
import { getDb } from '@/db'
import {
  PAYMENT_REQUEST_INDEX,
  bookings,
  contracts,
  orderItems,
  orders,
  paymentAllocations,
  payments,
} from '@/db/schema'
import { requireRight } from '@/lib/auth'
import { writeAs } from '@/lib/data/audit'
import { BOOKING_GONE } from '@/lib/bookings'
import { lockBooking } from '@/lib/data/materials'
import { ownContract } from '@/lib/data/clientScope'
import { notYourClient } from '@/lib/data/ownership'
import {
  allocate,
  charges,
  lockContract,
  lockOrder,
  noUnseenMoney,
} from '@/lib/data/payments'
import {
  dateField,
  formatSum,
  isUniqueViolation,
  numberField,
  text,
  type FormState,
} from '@/lib/forms'
import { isUuid } from '@/lib/packages'
import { sumMoney } from '@/lib/orderPlan'
import type { SessionUser } from '@/lib/roles'

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/

const PAYMENT_GONE = 'Поступление уже удалено'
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
async function repeated(
  requestKey: string,
  user: SessionUser,
): Promise<FormState | null> {
  const [saved] = await getDb()
    .select({ amount: payments.amount })
    .from(payments)
    .where(
      and(
        eq(payments.requestKey, requestKey),
        ownContract(payments.contractId, user),
      ),
    )
  if (!saved) return null
  return {
    ok: true,
    message: `Поступление ${formatSum(saved.amount)} уже внесено прошлой отправкой. Правки, внесённые после неё, не вошли`,
  }
}

/** Что внесено и куда ушло. */
function recorded(amount: string, rows: { amount: string }[]): FormState {
  const credited = sumMoney(rows.map((r) => Number(r.amount)))
  const rest = sumMoney([Number(amount), -credited])
  return {
    ok: true,
    message: !credited
      ? `Поступление ${formatSum(amount)} внесено в аванс договора`
      : rest > 0
        ? `Поступление ${formatSum(amount)} внесено: ${formatSum(credited)} зачтено, ${formatSum(rest)} — в аванс договора`
        : `Поступление ${formatSum(amount)} внесено`,
  }
}

/** Проверяет форму и записывает поступление один раз на её ключ. */
async function record(
  user: SessionUser,
  fd: FormData,
  write: (values: PaymentValues) => Promise<FormState>,
): Promise<FormState> {
  const { values, state } = readPayment(fd)
  if (!values) return state
  const before = await repeated(values.requestKey, user)
  if (before) {
    refresh()
    return before
  }
  let result: FormState
  try {
    result = await write(values)
  } catch (err) {
    if (!isUniqueViolation(err, PAYMENT_REQUEST_INDEX)) throw err
    result = { error: 'Не удалось внести оплату. Попробуйте ещё раз' }
  }
  refresh()
  return result.ok
    ? result
    : ((await repeated(values.requestKey, user)) ?? result)
}

const insertPayment = (
  id: string,
  { requestKey, amount, paidAt, comment }: PaymentValues,
  user: SessionUser,
  /** Откуда взять договор: строки нет — не пишем ничего. */
  source: SQL,
) =>
  getDb().execute(sql`
    insert into payments (id, contract_id, amount, paid_at, comment, request_key, created_by)
    select ${id}::uuid, s.contract_id, ${amount}::numeric, ${paidAt.toISOString()}::timestamptz, ${comment}, ${requestKey}::uuid, ${user.name}
    from (${source}) s`)

/** Поступление по договору: целиком в аванс. */
export async function addContractPayment(
  _prev: FormState,
  fd: FormData,
): Promise<FormState> {
  const user = await requireRight('payments.write')
  const contractId = text(fd, 'contractId', 36)
  const foreign = await notYourClient(
    'payments.write',
    'contract',
    contractId,
    user,
  )
  if (foreign) return foreign
  return record(user, fd, async (values) => {
    const [{ rowCount }] = isUuid(contractId)
      ? await writeAs(user, [
          insertPayment(
            crypto.randomUUID(),
            values,
            user,
            sql`select c.id as contract_id from ${contracts} c where c.id = ${contractId}::uuid`,
          ),
        ])
      : [{ rowCount: 0 }]
    return rowCount
      ? recorded(values.amount, [])
      : { error: 'Договор не найден' }
  })
}

/** Договор публикации; `error` — платить некуда. */
async function bookingContract(bookingId: string) {
  const [booking] = isUuid(bookingId)
    ? await getDb()
        .select({ contractId: bookings.contractId })
        .from(bookings)
        .where(eq(bookings.id, bookingId))
    : []
  if (!booking) return { error: BOOKING_GONE }
  return booking.contractId
    ? { contractId: booking.contractId }
    : { error: 'Сначала укажите договор брони: оплата идёт по договору' }
}

/** Поступление по публикации; лишнее — в аванс. */
export async function addBookingPayment(
  _prev: FormState,
  fd: FormData,
): Promise<FormState> {
  const user = await requireRight('payments.write')
  const bookingId = text(fd, 'bookingId', 36)
  const foreign = await notYourClient(
    'payments.write',
    'booking',
    bookingId,
    user,
  )
  if (foreign) return foreign
  return record(user, fd, async (values) => {
    const { contractId, error } = await bookingContract(bookingId)
    if (!contractId) return { error }
    const id = crypto.randomUUID()
    const [, , { rowCount }, { rows }] = await writeAs(user, [
      lockContract(contractId),
      lockBooking(bookingId),
      // Бронь сняли или перевели на другой договор — не пишем ничего.
      insertPayment(
        id,
        values,
        user,
        sql`select b.contract_id from ${bookings} b where b.id = ${bookingId}::uuid and b.contract_id = ${contractId}::uuid`,
      ),
      allocate({
        contractId,
        paymentId: id,
        target: sql`c.booking_id = ${bookingId}::uuid`,
        createdBy: user.name,
      }),
    ])
    if (rowCount) return recorded(values.amount, rows)
    const now = await bookingContract(bookingId)
    return {
      error:
        now.error ??
        'Договор брони сменили, пока форма была открыта. Проверьте бронь и внесите ещё раз',
    }
  })
}

/** Договор заказа не меняется: читать его до блокировки можно. */
async function orderContract(orderId: string) {
  const [order] = isUuid(orderId)
    ? await getDb()
        .select({ contractId: orders.contractId })
        .from(orders)
        .where(eq(orders.id, orderId))
    : []
  return order?.contractId
}

/** Держит договор, заказ, его публикации и позиции — в этом порядке. */
const lockOrderMoney = (contractId: string, orderId: string) => {
  const db = getDb()
  const items = () =>
    db
      .select({ id: orderItems.id })
      .from(orderItems)
      .where(eq(orderItems.orderId, orderId))
  return [
    lockContract(contractId),
    lockOrder(orderId),
    db
      .select({ id: bookings.id })
      .from(bookings)
      .where(inArray(bookings.orderItemId, items()))
      .orderBy(asc(bookings.id))
      .for('update'),
    items().orderBy(asc(orderItems.id)).for('update'),
  ] as const
}

/**
 * Поступление по заказу целиком или, с `itemId`, по его позиции без публикаций.
 * Деньги идут с ранних публикаций и услуг, невышедшие — последними, лишнее — в
 * аванс.
 */
export async function addOrderPayment(
  _prev: FormState,
  fd: FormData,
): Promise<FormState> {
  const user = await requireRight('payments.write')
  const orderId = text(fd, 'orderId', 36)
  const itemId = text(fd, 'itemId', 36)
  const foreign = await notYourClient('payments.write', 'order', orderId, user)
  if (foreign) return foreign
  return record(user, fd, async (values) => {
    const contractId = await orderContract(orderId)
    if (!contractId || (itemId && !isUuid(itemId))) {
      return { error: ORDER_GONE }
    }
    const id = crypto.randomUUID()
    const target = itemId
      ? sql`c.order_id = ${orderId}::uuid and c.order_item_id = ${itemId}::uuid`
      : sql`c.order_id = ${orderId}::uuid`
    const [, , , , { rowCount }, { rows }] = await writeAs(user, [
      ...lockOrderMoney(contractId, orderId),
      insertPayment(
        id,
        values,
        user,
        sql`select o.contract_id from ${orders} o where o.id = ${orderId}::uuid and exists (select 1 from ${charges} c where ${target})`,
      ),
      allocate({ contractId, paymentId: id, target, createdBy: user.name }),
    ])
    if (rowCount) return recorded(values.amount, rows)
    return {
      error:
        itemId && (await orderContract(orderId))
          ? 'Позиция не найдена — возможно, её уже сняли'
          : ORDER_GONE,
    }
  })
}

/* ---------------------------------- аванс --------------------------------- */

const credited = (rows: { amount: string }[]): FormState => {
  refresh()
  const amount = sumMoney(rows.map((r) => Number(r.amount)))
  return amount
    ? { ok: true, message: `Из аванса зачтено ${formatSum(amount)}` }
    : {
        error:
          'Зачитывать нечего: аванс потрачен, долга нет или договор сменили. Проверьте карточку',
      }
}

/**
 * Зачесть аванс договора в заказ. Берётся меньшее из аванса и остатка, поэтому
 * повторное нажатие лишнего не спишет.
 */
export async function creditOrder(orderId: string): Promise<FormState> {
  const user = await requireRight('payments.write')
  const foreign = await notYourClient('payments.write', 'order', orderId, user)
  if (foreign) return foreign
  const contractId = await orderContract(orderId)
  if (!contractId) return { error: ORDER_GONE }
  const [, , , , { rows }] = await writeAs(user, [
    ...lockOrderMoney(contractId, orderId),
    allocate({
      contractId,
      target: sql`c.order_id = ${orderId}::uuid`,
      createdBy: user.name,
    }),
  ])
  return credited(rows)
}

/** То же — в одну публикацию. */
export async function creditBooking(bookingId: string): Promise<FormState> {
  const user = await requireRight('payments.write')
  const foreign = await notYourClient(
    'payments.write',
    'booking',
    bookingId,
    user,
  )
  if (foreign) return foreign
  const { contractId, error } = await bookingContract(bookingId)
  if (!contractId) return { error }
  const [, , { rows }] = await writeAs(user, [
    lockContract(contractId),
    lockBooking(bookingId),
    allocate({
      contractId,
      target: sql`c.booking_id = ${bookingId}::uuid`,
      createdBy: user.name,
    }),
  ])
  return credited(rows)
}

/** Вернуть зачёт в аванс: деньги остаются на договоре. */
export async function returnToAdvance(id: string): Promise<FormState> {
  const user = await requireRight('payments.remove')
  if (!isUuid(id)) return { error: 'Зачёт уже возвращён' }
  const foreign = await notYourClient('payments.remove', 'allocation', id, user)
  if (foreign) return foreign
  const db = getDb()
  const [, removed] = await writeAs(user, [
    lockContract(
      sql`(select p.contract_id from ${payments} p join ${paymentAllocations} a on a.payment_id = p.id where a.id = ${id}::uuid)`,
    ),
    db
      .delete(paymentAllocations)
      .where(eq(paymentAllocations.id, id))
      .returning({ amount: paymentAllocations.amount }),
  ])
  refresh()
  return removed.length
    ? {
        ok: true,
        message: `${formatSum(removed[0].amount)} — снова в авансе договора`,
      }
    : { error: 'Зачёт уже возвращён в аванс или удалён' }
}

/**
 * Удалить ошибочное поступление вместе со всеми его зачётами. `seen` — зачёты,
 * которые перечислило предупреждение: появились другие — просим подтвердить
 * заново.
 */
export async function deletePayment(
  id: string,
  seen: string[] = [],
): Promise<FormState> {
  const user = await requireRight('payments.remove')
  if (!isUuid(id)) return { error: PAYMENT_GONE }
  const foreign = await notYourClient('payments.remove', 'payment', id, user)
  if (foreign) return foreign
  const db = getDb()
  const [, removed, left] = await writeAs(user, [
    lockContract(
      sql`(select p.contract_id from ${payments} p where p.id = ${id}::uuid)`,
    ),
    db
      .delete(payments)
      .where(
        and(
          eq(payments.id, id),
          noUnseenMoney(sql`a.payment_id = ${id}::uuid`, seen),
        ),
      )
      .returning({ id: payments.id }),
    db.select({ id: payments.id }).from(payments).where(eq(payments.id, id)),
  ])
  refresh()
  if (removed.length) return { ok: true, message: 'Поступление удалено' }
  return {
    error: left.length
      ? 'Деньги успели зачесть в другое место. Проверьте, откуда они уйдут, и подтвердите ещё раз'
      : PAYMENT_GONE,
  }
}
