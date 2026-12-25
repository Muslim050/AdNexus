'use server'

import { revalidatePath } from 'next/cache'
import { and, count, eq, inArray, sql } from 'drizzle-orm'
import { getDb } from '@/db'
import {
  bookingEvents,
  bookingMaterials,
  bookings,
  orderItems,
  orderServices,
  orders,
  placementFormats,
} from '@/db/schema'
import { requireRole } from '@/lib/auth'
import { lockFormat } from '@/lib/data/formats'
import { usedMaterials } from '@/lib/data/materials'
import { orderCatalog, type OrderCatalog } from '@/lib/data/orderCatalog'
import { checkParties } from '@/lib/data/parties'
import { formatDay } from '@/lib/dates'
import { LEAD_MINUTES, bookingRule } from '@/lib/deadline'
import { parseAttachedFile, type AttachedFile } from '@/lib/files'
import { formatSum, isUniqueViolation, text, type FormState } from '@/lib/forms'
import {
  MAX_AMOUNT,
  MAX_PUBLICATIONS,
  orderRefusal,
  publicationsOf,
  quote,
  readPositions,
  repeatedSlots,
  servicesOf,
  type OrderFormat,
  type OrderPosition,
  type Quote,
  type Target,
} from '@/lib/orders'
import { isUuid } from '@/lib/packages'
import { EDITORS, type SessionUser } from '@/lib/roles'

type Errors = Record<string, string>

function refresh() {
  revalidatePath('/today')
  revalidatePath('/calendar')
  revalidatePath('/orders')
  revalidatePath('/directory')
  revalidatePath('/facts')
}

/** Заказ, который уже записан этой формой, — для ответа и для повтора. */
async function savedOrder(requestKey: string) {
  const rows = await getDb()
    .select({
      number: orders.number,
      amount: orderItems.amount,
      publications: count(bookings.id),
    })
    .from(orders)
    .innerJoin(orderItems, eq(orderItems.orderId, orders.id))
    .leftJoin(bookings, eq(bookings.orderItemId, orderItems.id))
    .where(eq(orders.requestKey, requestKey))
    .groupBy(orders.id, orderItems.id)
  if (!rows.length) return null
  const amount = rows.reduce((sum, r) => sum + Number(r.amount), 0)
  const publications = rows.reduce((sum, r) => sum + r.publications, 0)
  return {
    title: `Заказ № ${rows[0].number}`,
    about: `публикаций — ${publications}, ${formatSum(amount)}`,
  }
}

/**
 * Заказ из нескольких позиций: публикации, пакеты и услуги. Записывается
 * целиком или не записывается вовсе. Повтор той же формы (двойной клик,
 * потерянный ответ) находит уже записанный заказ и второго не создаёт.
 */
export async function createOrder(
  _prev: FormState,
  fd: FormData,
): Promise<FormState> {
  const user = await requireRole(EDITORS)
  const requestKey = text(fd, 'requestKey', 36)
  if (!isUuid(requestKey)) {
    return { error: 'Форма устарела — закройте её и откройте заново' }
  }

  const repeated = async (): Promise<FormState | null> => {
    const saved = await savedOrder(requestKey)
    if (!saved) return null
    refresh()
    return {
      ok: true,
      message: `${saved.title} уже сохранён прошлой отправкой: ${saved.about}. Правки, внесённые после неё, в заказ не вошли`,
    }
  }

  const before = await repeated()
  if (before) return before
  const failure = await placeOrder(user, requestKey, fd)
  // Пока проверяли, заказ могла записать первая из двух отправок — тогда
  // «занятые» слоты заняты им самим.
  if (failure) return (await repeated()) ?? failure

  refresh()
  const saved = await savedOrder(requestKey)
  return {
    ok: true,
    message: saved ? `${saved.title} оформлен: ${saved.about}` : undefined,
  }
}

/** Публикация заказа: к чему относится, где стоит и сколько стоит. */
interface Placement {
  key: number
  itemId: string
  format: OrderFormat
  date: string
  time: string
  amount: number
  file: AttachedFile | null
  late: boolean
}

/** Проверяет и записывает заказ. null — записан, иначе ответ с ошибками. */
async function placeOrder(
  user: SessionUser,
  requestKey: string,
  fd: FormData,
): Promise<FormState | null> {
  const values = {
    advertiserId: text(fd, 'advertiserId', 36),
    contractId: text(fd, 'contractId', 36),
    managerId: text(fd, 'managerId', 36),
    campaignName: text(fd, 'campaignName', 300),
    comment: text(fd, 'comment', 1000),
  }
  const reason = text(fd, 'reason', 500)
  const read = readPositions(String(fd.get('positions') ?? ''))

  const errors: Errors = read.ok ? {} : { ...read.errors }
  if (!isUuid(values.advertiserId)) {
    errors.advertiserId = 'Выберите рекламодателя'
  }
  if (!isUuid(values.contractId)) errors.contractId = 'Выберите договор'
  if (!isUuid(values.managerId)) errors.managerId = 'Выберите менеджера'
  if (!values.campaignName) errors.campaignName = 'Укажите рекламную кампанию'
  if (!read.ok || Object.keys(errors).length) return { errors }

  const [parties, catalog] = await Promise.all([
    checkParties(values),
    orderCatalog(),
  ])
  const found = resolveTargets(read.positions, catalog)
  if (!found.ok || !parties.ok) {
    // Прайс изменился под открытой формой — пусть она возьмёт свежий.
    refresh()
    return {
      errors: {
        ...(parties.ok ? {} : parties.errors),
        ...(found.ok ? {} : found.errors),
      },
    }
  }

  // Цены из формы не читаем: считаем заново по прайсу и договору.
  const now = new Date()
  const items = found.positions.map(({ position, target }) => ({
    id: crypto.randomUUID(),
    position,
    target,
    quote: quote(
      target,
      position.quantity,
      position.slots.map((s) => s.date),
      position.services.map((s) => s.due),
      Number(parties.contract.discount),
      position.amount,
    ),
  }))
  const placements = items.flatMap(({ id, position, target, quote }) =>
    publicationsOf(target, position.quantity).map(({ format }, i) => {
      const { key, date, time } = position.slots[i]
      return {
        key,
        itemId: id,
        format,
        date,
        time,
        amount: quote.shares[i] ?? 0,
        file: parseAttachedFile(fd.get(`file-${key}`), 'bookings'),
        // Дедлайн — по часам сервера: время на устройстве могут сдвинуть.
        late: bookingRule({
          slot: { date, time },
          previous: null,
          staff: true,
          now,
        }).needsReason,
      }
    }),
  )

  Object.assign(
    errors,
    amountErrors(items),
    fileErrors(placements, parties.creativeRequired),
    await takenErrors(placements),
  )
  if (placements.some((p) => p.late) && !reason) {
    errors.reason =
      'В заказе есть публикации после дедлайна или задним числом — напишите почему'
  }
  if (Object.keys(errors).length) return { errors }

  try {
    await writeOrder({ ...values, requestKey, reason, user, items, placements })
  } catch (err) {
    if (!isUniqueViolation(err)) throw err
    // Слот или файл заняли, пока мы проверяли. Не записано ничего.
    const taken = await takenErrors(placements)
    return Object.keys(taken).length
      ? { errors: taken }
      : { error: 'Слоты заказа только что менялись. Отправьте его ещё раз' }
  }
  return null
}

/** Находит позиции в прайсе и сверяет, что форма знала их состав. */
function resolveTargets(positions: OrderPosition[], catalog: OrderCatalog) {
  const errors: Errors = {}
  const resolved = positions.flatMap((position) => {
    const { row, kind, id, quantity } = position
    const format = catalog.formats.find((f) => f.id === id)
    const pkg = catalog.packages.find((p) => p.id === id)
    const target: Target | undefined =
      kind === 'package'
        ? pkg && { kind, pkg }
        : format && { kind: 'format', format }
    const refusal = orderRefusal(target, quantity)
    if (!target || refusal) {
      errors[`positions.${row}.${refusal?.field ?? 'target'}`] =
        refusal?.message ?? 'Позиция не найдена'
      return []
    }
    // Даты приходят по порядку состава: сменился состав — встали бы не туда.
    const same = (a: { formatId: string }[], b: { format: OrderFormat }[]) =>
      a.length === b.length && a.every((x, i) => x.formatId === b[i].format.id)
    if (
      !same(position.slots, publicationsOf(target, quantity)) ||
      !same(position.services, servicesOf(target, quantity))
    ) {
      errors[`positions.${row}.target`] =
        'Состав изменили, пока форма была открыта — уберите позицию и добавьте её заново'
      return []
    }
    return [{ position, target }]
  })
  const total = positions.reduce((n, p) => n + p.slots.length, 0)
  if (total > MAX_PUBLICATIONS) {
    errors.positions = `Выходов в заказе — ${total}, а можно не больше ${MAX_PUBLICATIONS}`
  }
  return Object.keys(errors).length
    ? { ok: false as const, errors }
    : { ok: true as const, positions: resolved }
}

function amountErrors(items: { position: OrderPosition; quote: Quote }[]) {
  const errors: Errors = {}
  for (const { position, quote } of items) {
    if (quote.amount === null) {
      errors[`positions.${position.row}.amount`] =
        `Цена на ${formatDay(quote.date)} не задана — впишите сумму`
    } else if (Math.max(quote.amount, quote.price ?? 0) > MAX_AMOUNT) {
      errors[`positions.${position.row}.quantity`] = 'Слишком большая сумма'
    }
  }
  return errors
}

function fileErrors(placements: Placement[], required: boolean) {
  const errors: Errors = {}
  const seen = new Set<string>()
  for (const { key, file } of placements) {
    if (!file) {
      if (required) {
        errors[`slots.${key}.file`] = 'Для этого рекламодателя ролик обязателен'
      }
      continue
    }
    if (seen.has(file.pathname)) {
      errors[`slots.${key}.file`] =
        'Этот файл уже приложен к другой публикации — загрузите его отдельно'
    }
    seen.add(file.pathname)
  }
  return errors
}

/** Занятые слоты и файлы — у каждой публикации отдельно, все сразу. */
async function takenErrors(placements: Placement[]): Promise<Errors> {
  if (!placements.length) return {}
  const unique = (list: string[]) => [...new Set(list)]
  const [busy, used] = await Promise.all([
    getDb()
      .select({
        formatId: bookings.formatId,
        channel: bookings.channel,
        date: bookings.date,
        time: bookings.time,
      })
      .from(bookings)
      .where(
        and(
          inArray(bookings.date, unique(placements.map((p) => p.date))),
          inArray(bookings.time, unique(placements.map((p) => p.time))),
        ),
      ),
    usedMaterials(placements.flatMap((p) => p.file?.pathname ?? [])),
  ])
  const errors: Errors = {}
  for (const { key, format, date, time, file } of placements) {
    const there = busy.filter((b) => b.date === date && b.time === time)
    if (there.some((b) => b.formatId === format.id)) {
      errors[`slots.${key}.time`] =
        `Слот занят: ${format.name} на ${formatDay(date)} в ${time} уже забронирован`
    } else if (
      format.channel &&
      there.some((b) => b.channel === format.channel)
    ) {
      errors[`slots.${key}.time`] =
        `Канал занят: «${format.channel}» на ${formatDay(date)} в ${time} уже отдан другой публикации`
    }
    if (file && used.has(file.pathname)) {
      errors[`slots.${key}.file`] =
        'Этот файл уже приложен к другой брони — загрузите его заново'
    }
  }
  for (const [key, message] of repeatedSlots(placements)) {
    errors[`slots.${key}.time`] ??= message
  }
  return errors
}

/** Одна транзакция: занятый слот отменяет весь заказ. */
async function writeOrder({
  user,
  requestKey,
  reason,
  items,
  placements,
  ...values
}: {
  user: SessionUser
  requestKey: string
  reason: string
  advertiserId: string
  contractId: string
  managerId: string
  campaignName: string
  comment: string
  items: {
    id: string
    position: OrderPosition
    target: Target
    quote: Quote
  }[]
  placements: Placement[]
}) {
  const db = getDb()
  const orderId = crypto.randomUUID()
  const createdBy = user.name

  const services = items.flatMap(({ id, position, target }) =>
    servicesOf(target, position.quantity).map(
      ({ format, quantity, note }, i) => ({
        orderItemId: id,
        formatId: format.id,
        name: format.name,
        unit: format.unit,
        quantity,
        note,
        dueDate: position.services[i].due,
        position: i,
      }),
    ),
  )
  // Один порядок у всех заказов: два встречных не запрут слоты друг друга.
  const order = (p: Placement) =>
    `${p.date} ${p.time} ${p.format.channel ?? ''} ${p.format.id}`
  const slots = placements
    .map((p) => ({ ...p, id: crypto.randomUUID() }))
    .sort((a, b) => (order(a) < order(b) ? -1 : 1))
  const materials = slots.flatMap((p) =>
    p.file ? [{ bookingId: p.id, version: 1, file: p.file, createdBy }] : [],
  )
  const events = slots
    .filter((p) => p.late)
    .map((p) => ({
      bookingId: p.id,
      kind: 'late' as const,
      toDate: p.date,
      toTime: p.time,
      late: true,
      leadMinutes: LEAD_MINUTES,
      reason,
      createdBy,
    }))
  const formatIds = [...new Set(slots.map((p) => p.format.id))].sort()

  await db.batch([
    // Первым — сам заказ: вторая отправка той же формы ждёт здесь.
    db.insert(orders).values({ ...values, id: orderId, requestKey, createdBy }),
    ...formatIds.map((id) => lockFormat(id, 'share')),
    db.insert(orderItems).values(
      items.map(({ id, position, target, quote }, i) => ({
        id,
        orderId,
        ...(target.kind === 'package'
          ? { packageId: target.pkg.id, name: target.pkg.name }
          : {
              formatId: target.format.id,
              name: target.format.name,
              unit: target.format.unit,
            }),
        quantity: position.quantity,
        price: quote.price?.toFixed(2),
        discount: quote.discount.toFixed(2),
        amount: (quote.amount ?? 0).toFixed(2),
        position: i,
      })),
    ),
    ...(services.length ? [db.insert(orderServices).values(services)] : []),
    ...(slots.length
      ? [
          db.insert(bookings).values(
            slots.map((p) => ({
              id: p.id,
              orderItemId: p.itemId,
              date: p.date,
              time: p.time,
              formatId: p.format.id,
              // Канал — из формата в момент записи, а не из прочитанного.
              channel: sql<string>`(select f.channel from ${placementFormats} f where f.id = ${p.format.id}::uuid)`,
              // «Отправлен» — заявка, которую ждёт площадка и может править
              // рекламодатель. Заказ оформил сотрудник: он уже принят.
              status: 'received' as const,
              amount: p.amount.toFixed(2),
              advertiserId: values.advertiserId,
              contractId: values.contractId,
              managerId: values.managerId,
              campaignName: values.campaignName,
              comment: values.comment,
              file: p.file,
              createdBy,
            })),
          ),
        ]
      : []),
    ...(materials.length
      ? [db.insert(bookingMaterials).values(materials)]
      : []),
    ...(events.length ? [db.insert(bookingEvents).values(events)] : []),
  ])
}
