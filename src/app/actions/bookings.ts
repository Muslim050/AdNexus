'use server'

import { revalidatePath } from 'next/cache'
import { and, eq, isNull, sql } from 'drizzle-orm'
import { getDb } from '@/db'
import {
  BOOKING_CHANNEL_INDEX,
  MATERIAL_FILE_INDEX,
  bookingEvents,
  bookingFacts,
  bookingMaterials,
  bookings,
  contracts,
  paymentAllocations,
  placementFormats,
  type BookingEventKind,
} from '@/db/schema'
import { requireRight } from '@/lib/auth'
import { lateKept, removalKept } from '@/lib/clearance'
import { writeAs } from '@/lib/data/audit'
import { dropFile } from '@/lib/blob'
import {
  blockText,
  clientText,
  isOver,
  overRefusal,
  overText,
  type ChannelIssue,
} from '@/lib/channels'
import {
  RULES_CHANGED,
  channelIssues,
  isRuleBroken,
  keepsRules,
  lockChannels,
  type Placed,
} from '@/lib/data/channels'
import { holdsDebt, isLate } from '@/lib/data/clearance'
import { clientManagerId, writableBookings } from '@/lib/data/clientScope'
import { formatPrices, lockFormat } from '@/lib/data/formats'
import { lockBooking, materialOwner } from '@/lib/data/materials'
import { notYourClient } from '@/lib/data/ownership'
import { checkParties } from '@/lib/data/parties'
import { lockContract, noUnseenMoney, paidSql } from '@/lib/data/payments'
import {
  BOOKING_GONE,
  isBookingStatus,
  type BookingStatus,
} from '@/lib/bookings'
import { formatDay, formatPeriod } from '@/lib/dates'
import { LEAD_MINUTES, bookingRule } from '@/lib/deadline'
import { parseAttachedFile, type AttachedFile } from '@/lib/files'
import {
  dateField,
  formatSum,
  returnedNote,
  isUniqueViolation,
  numberField,
  text,
  type FormState,
} from '@/lib/forms'
import { formatRefusal } from '@/lib/formats'
import { termErrors } from '@/lib/orderPlan'
import { requestAmount } from '@/lib/pricing'
import { can, type SessionUser } from '@/lib/roles'
import { AGENCY_READS, changeDenied } from '@/lib/visibility'

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/

/** «Отправлен» — заявка: её правит и отменяет рекламодатель. */
const NOT_A_REQUEST =
  'Публикация входит в заказ — вернуть её в «Отправлен» нельзя'

const UNTIL_RETURNED = 'финансы или администратор не вернут деньги в аванс'
const TO_REQUEST = 'вернуть бронь в «Отправлен»'

interface BookingValues {
  date: string
  time: string
  managerId: string | null
  formatId: string
  advertiserId: string
  contractId: string
  campaignName: string
  comment: string
  file: AttachedFile | null
  amount: string
}

/**
 * Поля брони из формы и проверка связей.
 * - admin выбирает менеджера и любого рекламодателя;
 * - рекламодатель бронирует только за свой бренд, менеджера назначит admin.
 * Формат активен (или это формат самой брони при правке), договор — у бренда.
 */
async function readBooking(
  fd: FormData,
  user: SessionUser,
  /** Бронь при правке: её формат, бренд и менеджер остаются доступны. */
  current?: {
    formatId: string
    advertiserId: string | null
    contractId: string | null
    managerId: string | null
    campaignName: string
    date: string
    time: string
    amount: string
    file: AttachedFile | null
    hasMaterial: boolean
    /** Позиция заказа: у его публикации условия не меняются. */
    orderItemId: string | null
  },
): Promise<
  | {
      ok: true
      values: BookingValues
      format: { name: string; channel: string | null }
      rule: ReturnType<typeof bookingRule>
      reason: string
      /** Рекламодатель правит заявку: оставить ли сумму, что в брони. */
      keepAmount: boolean
      /** Сумма заявки словами — в ответ рекламодателю. */
      amountNote: string
    }
  | { ok: false; state: FormState }
> {
  const isAdvertiser = user.role === 'advertiser'
  const terms = current?.orderItemId ? current : null
  const date = dateField(fd, 'date')
  const values = {
    time: text(fd, 'time', 5),
    managerId: isAdvertiser ? null : text(fd, 'managerId', 36),
    formatId: text(fd, 'formatId', 36),
    // Бренд рекламодателя берём из сессии, а не из формы.
    advertiserId: isAdvertiser
      ? (user.advertiserId ?? '')
      : text(fd, 'advertiserId', 36),
    contractId: text(fd, 'contractId', 36),
    campaignName: text(fd, 'campaignName', 300),
    comment: text(fd, 'comment', 1000),
    // У брони файл меняют версиями в карточке, форма правки его не трогает.
    file: current
      ? current.file
      : parseAttachedFile(fd.get('file'), 'bookings'),
    // Публикация заказа: что бы ни прислала форма, условия прежние.
    ...(terms && {
      formatId: terms.formatId,
      advertiserId: terms.advertiserId ?? '',
      contractId: terms.contractId ?? '',
      campaignName: terms.campaignName,
    }),
  }
  const reason = text(fd, 'reason', 500)

  const errors: Record<string, string> = terms
    ? termErrors(terms, (key) => (fd.has(key) ? text(fd, key, 300) : null))
    : {}
  if (terms && text(fd, 'status', 20) === 'sent') errors.status = NOT_A_REQUEST
  if (!date) errors.date = 'Укажите дату'
  if (!TIME.test(values.time)) errors.time = 'Укажите время'
  if (!isAdvertiser && !values.managerId)
    errors.managerId = 'Выберите менеджера'
  if (!values.formatId) errors.formatId = 'Выберите формат'
  if (!values.advertiserId) {
    errors.advertiserId = isAdvertiser
      ? 'Учётная запись не привязана к бренду — обратитесь к менеджеру'
      : 'Выберите рекламодателя'
  }
  if (!values.contractId) errors.contractId = 'Выберите договор'
  if (!values.campaignName) errors.campaignName = 'Укажите рекламную кампанию'
  const typedAmount = terms
    ? Number(terms.amount)
    : isAdvertiser
      ? 0
      : numberField(fd, 'amount')
  if (typedAmount === false) errors.amount = 'Сумма — число, например 1 500 000'
  if (Object.keys(errors).length || !date || typedAmount === false) {
    return { ok: false, state: { errors } }
  }

  // Дедлайн — по часам сервера: время на устройстве могут сдвинуть.
  const rule = bookingRule({
    slot: { date, time: values.time },
    previous: current ? { date: current.date, time: current.time } : null,
    formatChanged: !!current && current.formatId !== values.formatId,
    staff: !isAdvertiser,
    now: new Date(),
  })
  if (rule.blocked) {
    const message =
      rule.window === 'past'
        ? 'Это время уже прошло — выберите другое'
        : `Бронь закрывается за ${LEAD_MINUTES / 60} часа до выхода — выберите другое время или обратитесь к менеджеру`
    return { ok: false, state: { errors: { date: message } } }
  }
  if (rule.needsReason && !reason) {
    return {
      ok: false,
      state: {
        errors: {
          reason: rule.moved
            ? 'Напишите, почему переносите бронь'
            : rule.window === 'past'
              ? 'Напишите, почему бронь задним числом'
              : 'Напишите, почему бронь после дедлайна',
        },
      },
    }
  }

  const [[format], prices, parties] = await Promise.all([
    getDb()
      .select({
        id: placementFormats.id,
        name: placementFormats.name,
        channel: placementFormats.channel,
        kind: placementFormats.kind,
        slotsPerUnit: placementFormats.slotsPerUnit,
        packageOnly: placementFormats.packageOnly,
        isActive: placementFormats.isActive,
        impressions: placementFormats.impressions,
        pricePerImpression: placementFormats.pricePerImpression,
      })
      .from(placementFormats)
      .where(eq(placementFormats.id, values.formatId))
      .limit(1),
    formatPrices(values.formatId),
    checkParties(values, current, user, 'bookings.write'),
  ])
  const refusal = formatRefusal(format, current?.formatId)
  if (!format || refusal) {
    return {
      ok: false,
      state: { errors: { formatId: refusal ?? 'Формат не найден' } },
    }
  }
  if (!parties.ok) return { ok: false, state: { errors: parties.errors } }
  const { contract, creativeRequired } = parties
  // Рекламодатель не бронирует вне договора; сотрудника форма предупреждает.
  // Правку
  // старой заявки проверяем, только если сдвинули время или сменили договор.
  if (
    isAdvertiser &&
    (!current ||
      current.date !== date ||
      current.time !== values.time ||
      current.contractId !== values.contractId)
  ) {
    if (contract.status !== 'active') {
      return {
        ok: false,
        state: {
          errors: {
            contractId: 'Договор не действует — обратитесь к менеджеру',
          },
        },
      }
    }
    if (
      (contract.startDate && date < contract.startDate) ||
      (contract.endDate && date > contract.endDate)
    ) {
      return {
        ok: false,
        state: {
          errors: {
            date: `Дата вне срока договора: ${formatPeriod(contract.startDate, contract.endDate)}`,
          },
        },
      }
    }
  }
  // Материалы принадлежат бренду: с бронью их увидел бы другой рекламодатель.
  if (
    current &&
    (current.file || current.hasMaterial) &&
    current.advertiserId &&
    current.advertiserId !== values.advertiserId
  ) {
    return {
      ok: false,
      state: {
        errors: {
          advertiserId:
            'У брони есть материалы прежнего рекламодателя — для другого бренда создайте новую бронь',
        },
      },
    }
  }
  // «Рекламный ролик обязателен»: файл нужен новой брони и брони, которую
  // передают такому бренду. Созданные до включения флага правятся как раньше.
  if (
    creativeRequired &&
    !values.file &&
    (!current || current.advertiserId !== values.advertiserId)
  ) {
    return {
      ok: false,
      state: {
        errors: current
          ? {
              // Загруженный сейчас материал остался бы за прежним брендом.
              advertiserId: current.advertiserId
                ? 'Для этого рекламодателя ролик обязателен — создайте для него новую бронь'
                : 'Для этого рекламодателя ролик обязателен — сначала загрузите материал в карточке брони',
            }
          : { file: 'Для этого рекламодателя ролик обязателен' },
      },
    }
  }
  // Сумму вводит admin; заявке рекламодателя считаем её сами: цена на дату
  // публикации − скидка. Нет цены — 0, сумму назначит площадка.
  const request = requestAmount(
    { ...format, prices },
    contract.discount,
    { ...values, date },
    current,
  )
  const amount = isAdvertiser ? (request.amount ?? 0) : typedAmount
  return {
    ok: true,
    values: { ...values, date, amount: amount.toFixed(2) },
    format,
    rule,
    reason,
    keepAmount: isAdvertiser && request.keep,
    amountNote:
      request.amount === null
        ? 'сумму назначит менеджер'
        : formatSum(request.amount),
  }
}

/**
 * Правила канала: блокировку не обойти никому, лимит и интервал сотрудник
 * превышает с причиной — своей, а не той, что у поздней брони.
 */
async function checkChannel(
  placed: Omit<Placed, 'key' | 'allowed'>,
  fd: FormData,
  user: SessionUser,
): Promise<
  | { ok: true; placed: Placed; over: ChannelIssue | null; overReason: string }
  | { ok: false; state: FormState }
> {
  const overReason = text(fd, 'overReason', 500)
  const row = { ...placed, key: placed.id }
  const issue = (await channelIssues([row])).get(row.key)
  if (!issue) return { ok: true, placed: row, over: null, overReason }
  const refused = (errors: Record<string, string>) => ({
    ok: false as const,
    state: { errors },
  })
  if (user.role === 'advertiser') {
    const field = issue.block || issue.limit ? 'date' : 'time'
    return refused({ [field]: clientText(issue) })
  }
  if (issue.block) {
    return refused({ date: blockText(issue.channel, issue.block) })
  }
  if (isOver(issue) && !overReason) {
    return refused({ overReason: overRefusal([issue]) })
  }
  return {
    ok: true,
    placed: { ...row, allowed: true },
    over: issue,
    overReason,
  }
}

/** Слот занят: этим форматом или другим, но на том же месте канала. */
const slotTaken = (
  err: unknown,
  v: BookingValues,
  format: { name: string; channel: string | null },
): FormState => ({
  errors: {
    time: isUniqueViolation(err, BOOKING_CHANNEL_INDEX)
      ? `Канал занят: «${format.channel}» на ${formatDay(v.date)} в ${v.time} уже отдан другой публикации`
      : `Слот занят: ${format.name} на ${formatDay(v.date)} в ${v.time} уже забронирован`,
  },
})

const slotOf = ({ formatId, date, time }: BookingValues) => ({
  formatId,
  date,
  time,
})

/** Канал брони — из формата в момент записи, а не из прочитанного раньше. */
const channelOf = (formatId: string) =>
  sql<string>`(select f.channel from ${placementFormats} f where f.id = ${formatId}::uuid)`

const FILE_TAKEN: FormState = {
  errors: {
    file: 'Этот файл уже приложен к другой брони — загрузите его заново',
  },
}

function refresh() {
  revalidatePath('/today')
  revalidatePath('/calendar')
  revalidatePath('/orders')
  revalidatePath('/orders/plans')
  revalidatePath('/orders/plans/[id]', 'page')
  revalidatePath('/orders/finance')
  revalidatePath('/orders/finance/[contractId]', 'page')
  revalidatePath('/directory')
  revalidatePath('/directory/channels')
  revalidatePath('/facts')
  revalidatePath('/facts/list')
}

/**
 * Бронь, которую пользователь вправе менять: admin и директор — любую, менеджер — своих
 * клиентов, рекламодатель — свою, по своему договору и пока «Отправлен».
 */
async function editableBooking(id: string, user: SessionUser) {
  const [row] = await getDb()
    .select({
      formatId: bookings.formatId,
      channel: bookings.channel,
      contractId: bookings.contractId,
      managerId: bookings.managerId,
      campaignName: bookings.campaignName,
      orderItemId: bookings.orderItemId,
      date: bookings.date,
      time: bookings.time,
      amount: bookings.amount,
      file: bookings.file,
      status: bookings.status,
      advertiserId: bookings.advertiserId,
      contractClientId: contracts.advertiserId,
      clientManagerId,
      hasFact: sql<boolean>`exists (select 1 from booking_facts f where f.booking_id = bookings.id)`,
      /** Материал бывает и текстом: в `file` его не видно. */
      hasMaterial: sql<boolean>`exists (select 1 from booking_materials m where m.booking_id = bookings.id)`,
      holdsDebt: holdsDebt(id),
    })
    .from(bookings)
    .leftJoin(contracts, eq(contracts.id, bookings.contractId))
    .where(eq(bookings.id, id))
    .limit(1)
  if (!row) return { error: BOOKING_GONE }
  const denied = changeDenied(row, user, 'bookings.write')
  if (denied) return { error: denied }
  if (user.role === 'advertiser') {
    if (row.status !== 'sent' || row.orderItemId) {
      return {
        error:
          'Бронь уже принята в работу — изменить или отменить её может только менеджер',
      }
    }
  }
  return { row }
}

/**
 * Бронь слота: admin или рекламодатель. Бронь рекламодателя всегда
 * начинается со статуса «Отправлен»; admin выбирает статус сам.
 */
export async function createBooking(
  _prev: FormState,
  fd: FormData,
): Promise<FormState> {
  const user = await requireRight('bookings.write')
  if (user.isAgency) return { error: AGENCY_READS }
  const read = await readBooking(fd, user)
  if (!read.ok) return read.state
  const { values, format, rule, reason, amountNote } = read

  const requested = text(fd, 'status', 20)
  const status: BookingStatus =
    can(user, 'bookings.status') && isBookingStatus(requested)
      ? requested
      : 'sent'

  const booked: FormState = {
    ok: true,
    message:
      user.role === 'advertiser'
        ? `Заявка отправлена: ${formatDay(values.date)} ${values.time}, ${format.name}, ${amountNote}`
        : `Слот забронирован: ${formatDay(values.date)} ${values.time}, ${format.name}`,
  }
  const owner = values.file && (await materialOwner(values.file))
  if (owner) {
    // Повтор той же отправки после обрыва связи: бронь уже есть.
    const repeated =
      owner.formatId === values.formatId &&
      owner.date === values.date &&
      owner.time === values.time &&
      owner.advertiserId === values.advertiserId &&
      owner.createdBy === user.name
    if (!repeated) return FILE_TAKEN
    refresh()
    return booked
  }

  const db = getDb()
  const id = crypto.randomUUID()
  const checked = await checkChannel({ id, ...slotOf(values) }, fd, user)
  if (!checked.ok) return checked.state
  const { placed, over, overReason } = checked
  try {
    // Одной транзакцией: бронь без версии материала или причины не появится.
    await writeAs(user, [
      lockFormat(values.formatId, 'share'),
      lockChannels([values.formatId]),
      db.insert(bookings).values({
        ...values,
        id,
        status,
        channel: channelOf(values.formatId),
        createdBy: user.name,
      }),
      ...(values.file
        ? [
            db.insert(bookingMaterials).values({
              bookingId: id,
              version: 1,
              file: values.file,
              createdBy: user.name,
            }),
          ]
        : []),
      ...(rule.window !== 'open'
        ? [
            db.insert(bookingEvents).values({
              bookingId: id,
              kind: 'late',
              toDate: values.date,
              toTime: values.time,
              late: true,
              leadMinutes: LEAD_MINUTES,
              reason,
              createdBy: user.name,
            }),
          ]
        : []),
      ...(over
        ? [
            db.insert(bookingEvents).values({
              bookingId: id,
              kind: 'over',
              toDate: values.date,
              toTime: values.time,
              leadMinutes: LEAD_MINUTES,
              reason: overReason,
              note: overText(over),
              createdBy: user.name,
            }),
          ]
        : []),
      keepsRules([placed]),
    ])
  } catch (err) {
    if (isRuleBroken(err)) return { error: RULES_CHANGED }
    if (isUniqueViolation(err, MATERIAL_FILE_INDEX)) return FILE_TAKEN
    if (isUniqueViolation(err)) return slotTaken(err, values, format)
    throw err
  }

  refresh()
  return booked
}

/**
 * Оплаченное держит условия брони: договор прежний, сумма не ниже оплаченной.
 * Переплату, которая уже есть, правка других полей не задевает.
 */
const keepsPaid = (values: BookingValues, keepAmount: boolean) =>
  and(
    sql`(${bookings.contractId} is not distinct from ${values.contractId}::uuid or ${paidSql} = 0)`,
    keepAmount
      ? undefined
      : sql`${values.amount}::numeric >= least(${bookings.amount}, ${paidSql})`,
  )

/** Ошибки у полей, которые не дала изменить оплата; null — дело не в ней. */
async function paidRefusal(
  id: string,
  values: BookingValues,
  keepAmount: boolean,
  user: SessionUser,
) {
  const [row] = await getDb()
    .select({
      contractId: bookings.contractId,
      amount: bookings.amount,
      paid: paidSql,
    })
    .from(bookings)
    // Бронь уже у агентства — про его оплату бренду не говорим.
    .where(and(eq(bookings.id, id), writableBookings(user, 'bookings.write')))
  const paid = Number(row?.paid ?? 0)
  if (!row || paid === 0) return null
  const errors: Record<string, string> = {}
  if (row.contractId !== values.contractId) {
    errors.contractId = `По брони уже оплачено ${formatSum(paid)} — договор не меняется, пока ${UNTIL_RETURNED}`
  }
  if (
    !keepAmount &&
    Number(values.amount) < Math.min(Number(row.amount), paid)
  ) {
    errors.amount =
      paid > Number(row.amount)
        ? `Бронь переплачена: сумма не может быть меньше нынешней, ${formatSum(row.amount)}, пока ${UNTIL_RETURNED}`
        : `Уже оплачено ${formatSum(paid)} — сумма не может быть меньше, пока ${UNTIL_RETURNED}`
  }
  return Object.keys(errors).length ? errors : null
}

/**
 * Просроченную публикацию из долга не выводим: ни в заявки, ни в другой договор,
 * ни меньшей суммой. Директору и admin можно: они и так вправе её выпустить.
 */
const keepsDebt = (
  id: string,
  values: BookingValues,
  status: BookingStatus,
  inOrder: boolean,
) =>
  // У публикации заказа договор и сумму форма не меняет.
  sql`(not (${status}::text = 'sent' or (${!inOrder}::boolean and (
      bookings.contract_id is distinct from ${values.contractId}::uuid
      or ${values.amount}::numeric < bookings.amount)))
    or not ${isLate(id)})`

/** Ошибки у полей, которые не дала изменить просрочка; null — дело не в ней. */
async function debtRefusal(
  id: string,
  values: BookingValues,
  status: BookingStatus,
  user: SessionUser,
) {
  const [row] = await getDb()
    .select({
      contractId: bookings.contractId,
      amount: bookings.amount,
      late: isLate(id),
    })
    .from(bookings)
    .where(and(eq(bookings.id, id), writableBookings(user, 'bookings.write')))
  if (!row?.late) return null
  const errors: Record<string, string> = {}
  if (status === 'sent') errors.status = lateKept(TO_REQUEST)
  if (row.contractId !== values.contractId) {
    errors.contractId = lateKept('сменить договор')
  }
  if (Number(values.amount) < Number(row.amount)) {
    errors.amount = lateKept('уменьшить сумму')
  }
  return Object.keys(errors).length ? errors : null
}

/** Правка брони. Сдвиг даты или времени попадает в историю переносов. */
export async function updateBooking(
  _prev: FormState,
  fd: FormData,
): Promise<FormState> {
  const user = await requireRight('bookings.write')
  const id = text(fd, 'id', 36)
  const found = await editableBooking(id, user)
  if ('error' in found) return { error: found.error }
  const existing = found.row

  const read = await readBooking(fd, user, existing)
  if (!read.ok) return read.state
  const { values, format, rule, reason, keepAmount, amountNote } = read

  const requested = text(fd, 'status', 20)
  const status =
    can(user, 'bookings.status') && isBookingStatus(requested)
      ? requested
      : existing.status

  const checked = await checkChannel(
    { id, ...slotOf(values), from: existing },
    fd,
    user,
  )
  if (!checked.ok) return checked.state
  const { placed, over, overReason } = checked

  // Файл правкой не пишем: пока форма открыта, могли загрузить новую версию.
  const kept = {
    ...values,
    file: undefined,
    status,
    channel: channelOf(values.formatId),
    // Из условий публикации сложилась цена позиции заказа: их не пишем вовсе.
    ...(existing.orderItemId && {
      formatId: undefined,
      advertiserId: undefined,
      contractId: undefined,
      campaignName: undefined,
      amount: undefined,
    }),
  }
  const db = getDb()
  try {
    // Занятый слот отменяет всё вместе: прежняя бронь остаётся на месте.
    const [, , , updated] = await writeAs(user, [
      lockFormat(values.formatId, 'share'),
      lockChannels([values.formatId]),
      // Оплату, которую вносят прямо сейчас, условия ниже увидят.
      lockBooking(id),
      db
        .update(bookings)
        // Менеджера, статус и сумму, которые задала площадка, рекламодатель
        // не сбрасывает.
        .set(
          user.role === 'advertiser'
            ? {
                ...kept,
                managerId: undefined,
                status: undefined,
                amount: keepAmount ? undefined : values.amount,
              }
            : kept,
        )
        .where(
          and(
            eq(bookings.id, id),
            writableBookings(user, 'bookings.write'),
            // Условия проверили по этой позиции заказа — или по одиночной
            // брони.
            sql`${bookings.orderItemId} is not distinct from ${existing.orderItemId}::uuid`,
            // Пока форма открыта, бронь могли передать другому бренду или
            // приложить к ней его материал.
            sql`${bookings.advertiserId} is not distinct from ${existing.advertiserId}::uuid`,
            existing.advertiserId &&
              existing.advertiserId !== values.advertiserId
              ? and(
                  isNull(bookings.file),
                  sql`not exists (select 1 from ${bookingMaterials} m where m.booking_id = ${bookings.id})`,
                )
              : undefined,
            existing.orderItemId ? undefined : keepsPaid(values, keepAmount),
            // Заявка рекламодателя в долг не входит.
            user.role === 'advertiser' || can(user, 'clearance.grant')
              ? undefined
              : keepsDebt(id, values, status, !!existing.orderItemId),
            // Принятую бронь рекламодатель не правит, даже если её приняли,
            // пока он сохранял.
            // Сумму оставляем или пересчитываем по прежним формату, договору,
            // дате и сумме — их могли сменить соседняя вкладка и менеджер.
            user.role === 'advertiser'
              ? and(
                  eq(bookings.status, 'sent'),
                  eq(bookings.formatId, existing.formatId),
                  eq(bookings.date, existing.date),
                  eq(bookings.amount, existing.amount),
                  sql`${bookings.contractId} is not distinct from ${existing.contractId}::uuid`,
                )
              : undefined,
          ),
        )
        .returning({ id: bookings.id }),
      // Из самой брони: если её не изменили выше, записей в истории нет.
      ...[
        ...(rule.moved
          ? [
              {
                kind: 'moved' as const,
                from: existing,
                late: rule.window !== 'open',
                reason,
                note: '',
              },
            ]
          : []),
        ...(over
          ? [
              {
                kind: 'over' as const,
                from: null,
                late: false,
                reason: overReason,
                note: overText(over),
              },
            ]
          : []),
      ].map((e) =>
        db.insert(bookingEvents).select(
          db
            .select({
              id: sql<string>`gen_random_uuid()`.as('id'),
              bookingId: bookings.id,
              kind: sql<BookingEventKind>`${e.kind}::text`.as('kind'),
              fromDate: sql<string>`${e.from?.date ?? null}::date`.as(
                'from_date',
              ),
              fromTime: sql<string>`${e.from?.time ?? null}::text`.as(
                'from_time',
              ),
              toDate: bookings.date,
              toTime: bookings.time,
              late: sql<boolean>`${e.late}::boolean`.as('late'),
              leadMinutes: sql<number>`${LEAD_MINUTES}::int`.as('lead_minutes'),
              reason: sql<string>`${e.reason}::text`.as('reason'),
              note: sql<string>`${e.note}::text`.as('note'),
              createdBy: sql<string>`${user.name}::text`.as('created_by'),
              createdAt: sql<Date>`now()`.as('created_at'),
            })
            .from(bookings)
            .where(
              and(
                eq(bookings.id, id),
                eq(bookings.date, values.date),
                eq(bookings.time, values.time),
              ),
            ),
        ),
      ),
      keepsRules([placed]),
    ])
    if (!updated.length) {
      refresh()
      const paid = existing.orderItemId
        ? null
        : await paidRefusal(id, values, keepAmount, user)
      if (paid) {
        return user.role === 'advertiser'
          ? { error: 'По заявке уже есть оплата — изменить её может менеджер' }
          : { errors: paid }
      }
      const debt =
        user.role === 'advertiser' || can(user, 'clearance.grant')
          ? null
          : await debtRefusal(id, values, status, user)
      if (debt) return { errors: debt }
      return {
        error:
          'Бронь успели принять, изменить или снять. Закройте форму и проверьте карточку',
      }
    }
  } catch (err) {
    if (isRuleBroken(err)) return { error: RULES_CHANGED }
    if (isUniqueViolation(err)) return slotTaken(err, values, format)
    throw err
  }

  refresh()
  return {
    ok: true,
    message:
      `Бронь сохранена: ${formatDay(values.date)} ${values.time}, ${format.name}` +
      (user.role === 'advertiser' ? `, ${amountNote}` : ''),
  }
}

/** Смена статуса брони: admin — любой, менеджер — своих клиентов. */
export async function setBookingStatus(
  id: string,
  status: string,
): Promise<FormState> {
  const user = await requireRight('bookings.status')
  if (!isBookingStatus(status)) return { error: 'Неизвестный статус' }
  const foreign = await notYourClient('bookings.status', 'booking', id, user)
  if (foreign) return foreign
  const db = getDb()
  const [, updated] = await writeAs(user, [
    lockBooking(id),
    db
      .update(bookings)
      .set({ status })
      .where(
        and(
          eq(bookings.id, id),
          status === 'sent' ? isNull(bookings.orderItemId) : undefined,
          status === 'sent' && !can(user, 'clearance.grant')
            ? sql`not ${isLate(id)}`
            : undefined,
        ),
      )
      .returning({ id: bookings.id }),
  ])
  if (!updated.length) {
    const [kept] = await db
      .select({ orderItemId: bookings.orderItemId })
      .from(bookings)
      .where(eq(bookings.id, id))
    refresh()
    if (!kept) return { error: BOOKING_GONE }
    return { error: kept.orderItemId ? NOT_A_REQUEST : lateKept(TO_REQUEST) }
  }
  refresh()
  return { ok: true }
}

/**
 * Снять бронь: admin — любую, менеджер — своих клиентов, рекламодатель — свою, пока «Отправлен» и без
 * оплаты. Деньги возвращаются в аванс договора: `seen` — зачёты, которые видел
 * сотрудник. Стали другими — не снимаем и просим подтвердить заново.
 */
export async function deleteBooking(
  id: string,
  seen: string[] = [],
): Promise<FormState> {
  const user = await requireRight('bookings.write')
  const found = await editableBooking(id, user)
  if ('error' in found) return { error: found.error }
  if (found.row.orderItemId) {
    return {
      error:
        'Публикация входит в заказ — снимите позицию целиком в карточке заказа',
    }
  }
  // Версии материала уйдут вместе с бронью — запоминаем их файлы заранее.
  const versions = await getDb()
    .select({ file: bookingMaterials.file })
    .from(bookingMaterials)
    .where(eq(bookingMaterials.bookingId, id))
  // Бронь с фактом не снимаем: вместе с ней пропала бы стыковка.
  // Сначала запираем строку: выплата или факт, которые пишут прямо сейчас,
  // лягут раньше и попадут в условия удаления — или позже и уже не найдут
  // брони.
  const db = getDb()
  const [, , [returned], removed] = await writeAs(user, [
    lockContract(
      sql`(select b.contract_id from ${bookings} b where b.id = ${id}::uuid)`,
    ),
    lockBooking(id),
    db
      .select({
        amount: sql<string>`coalesce(sum(${paymentAllocations.amount}), 0)`,
      })
      .from(paymentAllocations)
      .where(eq(paymentAllocations.bookingId, id)),
    db
      .delete(bookings)
      .where(
        and(
          eq(bookings.id, id),
          // Публикацию заказа снимают только вместе с позицией.
          isNull(bookings.orderItemId),
          writableBookings(user, 'bookings.write'),
          user.role === 'advertiser' ? eq(bookings.status, 'sent') : undefined,
          noUnseenMoney(
            sql`a.booking_id = ${bookings.id}`,
            user.role === 'advertiser' ? [] : seen,
          ),
          sql`not exists (select 1 from ${bookingFacts} f where f.booking_id = ${bookings.id})`,
          can(user, 'clearance.grant') ? undefined : sql`not ${holdsDebt(id)}`,
        ),
      )
      .returning({ id: bookings.id, file: bookings.file }),
  ])
  if (!removed.length) {
    refresh()
    // Почему не сняли — по данным на сейчас: пока ждали, бронь могли снять
    // или принять в работу.
    const left = await editableBooking(id, user)
    if ('error' in left) return { error: left.error }
    return {
      error:
        user.role === 'advertiser'
          ? 'По заявке уже есть оплата или факт публикации — обратитесь к менеджеру'
          : left.row.hasFact
            ? 'По брони есть факт публикации — сначала удалите его'
            : left.row.holdsDebt && !can(user, 'clearance.grant')
              ? removalKept('снять бронь')
              : 'Оплата брони изменилась, пока окно было открыто. Проверьте, сколько вернётся в аванс, и подтвердите ещё раз',
    }
  }
  const files = new Map(
    [removed[0].file, ...versions.map((v) => v.file)]
      .filter((f) => f !== null)
      .map((f) => [f.pathname, f]),
  )
  await Promise.all([...files.values()].map(dropFile))
  refresh()
  return {
    ok: true,
    message:
      (user.role === 'advertiser' ? 'Заявка отменена' : 'Бронь снята') +
      returnedNote(returned.amount),
  }
}
