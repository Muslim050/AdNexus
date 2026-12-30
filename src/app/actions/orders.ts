'use server'

import { revalidatePath } from 'next/cache'
import {
  and,
  asc,
  count,
  eq,
  inArray,
  isNotNull,
  isNull,
  notExists,
  notInArray,
  sql,
} from 'drizzle-orm'
import type { BatchItem } from 'drizzle-orm/batch'
import { getDb } from '@/db'
import {
  ORDER_OFFER_INDEX,
  bannerFacts,
  bookingEvents,
  bookingFacts,
  bookingMaterials,
  bookings,
  orderItems,
  orderServices,
  orders,
  placementFormats,
} from '@/db/schema'
import { requireRight } from '@/lib/auth'
import { writeAs } from '@/lib/data/audit'
import { dropFile } from '@/lib/blob'
import { DUE_KEPT, removalKept } from '@/lib/clearance'
import {
  blockText,
  isOver,
  overRefusal,
  overText,
  type ChannelIssue,
} from '@/lib/channels'
import { deviceOf, issueText, poolName } from '@/lib/banners'
import {
  bannerIssues,
  changedMeasures,
  keepsCapacity,
  keepsMeasures,
  lockPools,
  type Measured,
  type PlannedBanner,
} from '@/lib/data/banners'
import {
  RULES_CHANGED,
  channelIssues,
  isRuleBroken,
  keepsRules,
  lockChannels,
  type Placed,
} from '@/lib/data/channels'
import { hasOverdue, isLateKept, keepsLate } from '@/lib/data/clearance'
import { lockFormat } from '@/lib/data/formats'
import { usedMaterials } from '@/lib/data/materials'
import { keepsOffer, lockOffers, offerRefusal } from '@/lib/data/offers'
import { orderCatalog } from '@/lib/data/orderCatalog'
import { visibleOrders } from '@/lib/data/clientScope'
import { notYourClient } from '@/lib/data/ownership'
import { checkParties } from '@/lib/data/parties'
import { costsOn } from '@/lib/data/costs'
import { lockContract, lockOrder, noUnseenMoney } from '@/lib/data/payments'
import { formatDay } from '@/lib/dates'
import { LEAD_MINUTES, bookingRule } from '@/lib/deadline'
import { parseAttachedFile, type AttachedFile } from '@/lib/files'
import {
  formatSum,
  isUniqueViolation,
  returnedNote,
  text,
  type FormState,
} from '@/lib/forms'
import {
  MEASURE_CHANGED,
  amountErrors,
  bannersOf,
  fileErrors,
  pricedOn,
  publicationsOf,
  quote,
  readPositions,
  repeatedSlots,
  resolveTargets,
  servicesOf,
  totalRefusal,
  type OrderBanner,
  type OrderFormat,
  type OrderPosition,
  type Quote,
  type Target,
} from '@/lib/orders'
import { isUuid, uuids } from '@/lib/packages'
import { can, type SessionUser } from '@/lib/roles'
import { isIsoDate } from '@/lib/week'

type Errors = Record<string, string>

function refresh() {
  revalidatePath('/orders/offers')
  revalidatePath('/today')
  revalidatePath('/calendar')
  revalidatePath('/orders')
  revalidatePath('/orders/plans')
  revalidatePath('/orders/plans/[id]', 'page')
  revalidatePath('/orders/finance')
  revalidatePath('/orders/finance/[contractId]', 'page')
  revalidatePath('/directory')
  revalidatePath('/directory/channels')
  revalidatePath('/directory/banners')
  revalidatePath('/facts')
  revalidatePath('/reports')
}

/** Заказ, который уже записан этой формой, — для ответа и для повтора. */
async function savedOrder(requestKey: string, user: SessionUser) {
  const rows = await getDb()
    .select({
      number: orders.number,
      amount: orderItems.amount,
      publications: count(bookings.id),
    })
    .from(orders)
    .innerJoin(orderItems, eq(orderItems.orderId, orders.id))
    .leftJoin(bookings, eq(bookings.orderItemId, orderItems.id))
    .where(and(eq(orders.requestKey, requestKey), visibleOrders(user)))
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
  const user = await requireRight('orders.write')
  const requestKey = text(fd, 'requestKey', 36)
  if (!isUuid(requestKey)) {
    return { error: 'Форма устарела — закройте её и откройте заново' }
  }

  const repeated = async (): Promise<FormState | null> => {
    const saved = await savedOrder(requestKey, user)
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
  const saved = await savedOrder(requestKey, user)
  return {
    ok: true,
    message: saved ? `${saved.title} оформлен: ${saved.about}` : undefined,
  }
}

/** Публикация заказа: к чему относится, где стоит и сколько стоит. */
interface Placement {
  id: string
  key: number
  itemId: string
  format: OrderFormat
  date: string
  time: string
  amount: number | null
  file: AttachedFile | null
  late: boolean
  /** Чем публикация нарушает правила канала — с причиной или до неё. */
  over?: ChannelIssue
}

const toPlaced = (p: Placement): Placed => ({
  key: String(p.key),
  id: p.id,
  formatId: p.format.id,
  date: p.date,
  time: p.time,
  allowed: !!p.over,
})

/** Позиция, готовая к записи. */
interface NewItem {
  id: string
  position: OrderPosition
  target: Target
  quote: Quote
}

/** Баннер, готовый к записи: `id` — его услуги. */
type NewBanner = OrderBanner & { id: string }

const toPlanned = (b: NewBanner): PlannedBanner => ({
  key: String(b.key),
  id: b.id,
  formatId: b.formatId,
  poolId: b.pool.id,
  startDate: b.startDate,
  endDate: b.endDate,
  load: b.load,
  viewability: b.pool.viewability,
})

/** Что записываем: позиции с публикациями и баннерами. */
interface Contents {
  items: NewItem[]
  placements: Placement[]
  banners: NewBanner[]
}

/** Услуги заказа с тем, как считали их показы. */
const measuresOf = (items: NewItem[]): Measured[] => [
  ...new Map(
    items
      .flatMap(({ target, position }) => servicesOf(target, position.quantity))
      .map(({ format: { id, banner } }) => [id, { id, banner }]),
  ).values(),
]

/** Клиент заказа: одинаков у всех его публикаций. */
interface OrderValues {
  advertiserId: string
  contractId: string
  managerId: string
  campaignName: string
  comment: string
}

/** Срок оплаты: дата, null — не задан, false — такой даты нет. */
const dueField = (value: string) =>
  !value ? null : isIsoDate(value) ? value : false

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
  const errors: Errors = {}
  if (!isUuid(values.advertiserId)) {
    errors.advertiserId = 'Выберите рекламодателя'
  }
  if (!isUuid(values.contractId)) errors.contractId = 'Выберите договор'
  if (!isUuid(values.managerId)) errors.managerId = 'Выберите менеджера'
  if (!values.campaignName) errors.campaignName = 'Укажите рекламную кампанию'

  const paymentDue = dueField(text(fd, 'paymentDue', 10))
  if (paymentDue === false) errors.paymentDue = 'Неверная дата'

  const checked = await checkPositions(user, fd, values, errors)
  if ('state' in checked) return checked.state
  const { reason, overReason } = checked
  const offerId = text(fd, 'offerId', 36) || null
  const refusal = offerId && (await offerRefusal(offerId, values, user))
  if (refusal) return { error: refusal }

  const db = getDb()
  const orderId = crypto.randomUUID()
  const saved = await save(checked, () => {
    // Вторая отправка той же формы ждёт на самом заказе.
    const order = db.insert(orders).values({
      ...values,
      paymentDue: paymentDue || null,
      offerId,
      id: orderId,
      requestKey,
      createdBy: user.name,
    })
    const rows = positionRows({
      orderId,
      values,
      reason,
      user,
      contents: checked,
      overReason,
    })
    // Замок — раньше заказа: иначе КП успеют заменить или аннулировать.
    return writeAs(
      user,
      offerId
        ? [lockOffers(), keepsOffer(offerId), order, ...rows]
        : [order, ...rows],
    )
  })
  // Батч отменило КП, а не занятость — называем причину.
  const changed =
    offerId &&
    (saved?.error === RULES_CHANGED || saved?.error === SHOWS_CHANGED) &&
    (await offerRefusal(offerId, values, user))
  return changed ? { error: changed } : saved
}

/**
 * Позиции из формы: прайс, состав, суммы, дедлайн, ролики и занятые слоты.
 * `errors` — уже найденные ошибки полей заказа.
 */
async function checkPositions(
  user: SessionUser,
  fd: FormData,
  values: OrderValues,
  errors: Errors,
  /** Позиция к готовому заказу: её id и прежний менеджер заказа. */
  added?: { itemId: string; managerId: string },
): Promise<
  (Contents & { reason: string; overReason: string }) | { state: FormState }
> {
  const reason = text(fd, 'reason', 500)
  const read = readPositions(String(fd.get('positions') ?? ''))
  if (!read.ok) Object.assign(errors, read.errors)
  if (!read.ok || Object.keys(errors).length) return { state: { errors } }
  if (added && read.positions.length > 1) {
    return { state: { error: 'Добавляйте позиции по одной' } }
  }

  const [parties, catalog] = await Promise.all([
    // Отключённому бренду новых публикаций не продаём и в старый заказ.
    checkParties(
      values,
      added && {
        managerId: added.managerId,
        advertiserId: null,
        contractId: null,
      },
      user,
      'orders.write',
    ),
    orderCatalog(),
  ])
  const found = resolveTargets(
    read.positions,
    catalog,
    // В форме новой позиции одна строка, и убрать её нельзя.
    added && 'закройте форму и откройте её снова',
  )
  if (!found.ok || !parties.ok) {
    // Прайс изменился под открытой формой — пусть она возьмёт свежий.
    refresh()
    // В форме новой позиции полей заказа нет — причину называем целиком.
    if (added && !parties.ok) {
      return { state: { error: Object.values(parties.errors).join('. ') } }
    }
    return {
      state: {
        errors: {
          ...(parties.ok ? {} : parties.errors),
          ...(found.ok ? {} : found.errors),
        },
      },
    }
  }

  // Цены из формы не читаем: считаем заново по прайсу и договору.
  const now = new Date()
  const items = found.positions.map(({ position, target }) => ({
    id: added?.itemId ?? crypto.randomUUID(),
    position,
    target,
    quote: quote(
      target,
      position.quantity,
      position.slots.map((s) => s.date),
      position.services.map(pricedOn),
      Number(parties.contract.discount),
      position.amount,
    ),
  }))
  const planned: Placement[] = items.flatMap(
    ({ id, position, target, quote }) =>
      publicationsOf(target, position.quantity).map(({ format }, i) => {
        const { key, date, time } = position.slots[i]
        return {
          id: crypto.randomUUID(),
          key,
          itemId: id,
          format,
          date,
          time,
          amount: quote.shares[i] ?? null,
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

  const banners: NewBanner[] = items.flatMap(({ position, target }) =>
    bannersOf(target, position.quantity, position.services, catalog.pools).map(
      (b) => ({ ...b, id: crypto.randomUUID() }),
    ),
  )

  Object.assign(
    errors,
    amountErrors(items),
    fileErrors(planned, parties.creativeRequired),
  )
  const [taken, issues, short] = await Promise.all([
    takenErrors(planned),
    channelIssues(planned.map(toPlaced)),
    shortErrors(banners),
  ])
  Object.assign(errors, taken, short)
  // Остаток заняли под открытой формой — пусть она возьмёт свежий.
  if (Object.keys(short).length) refresh()
  const placements = planned.map((p) => ({
    ...p,
    over: issues.get(String(p.key)),
  }))
  for (const { key, over } of placements) {
    if (over?.block) {
      errors[`slots.${key}.date`] = blockText(over.channel, over.block)
    }
  }
  // Своя причина: у поздней публикации и у лимита основания разные.
  const overReason = text(fd, 'overReason', 500)
  const over = [...issues.values()].filter(isOver)
  if (over.length && !overReason) errors.overReason = overRefusal(over)
  if (placements.some((p) => p.late) && !reason) {
    errors.reason =
      'В заказе есть публикации после дедлайна или задним числом — напишите почему'
  }
  if (Object.keys(errors).length) return { state: { errors } }

  const stale = totalRefusal(
    text(fd, 'total', 32),
    items.map((i) => i.quote),
    added && 'позиция',
  )
  if (stale) {
    refresh()
    return { state: { error: stale } }
  }
  return { items, placements, banners, reason, overReason }
}

/** Каким баннерам не хватает показов — у поля «Место» каждого. */
async function shortErrors(banners: NewBanner[]): Promise<Errors> {
  const issues = await bannerIssues(banners.map(toPlanned))
  return Object.fromEntries(
    banners.flatMap((b) => {
      const issue = issues.get(String(b.key))
      return issue
        ? [
            [
              `services.${b.key}.pool`,
              issueText(issue, {
                units: b.units,
                measure: b.measure,
                viewability: b.pool.viewability,
              }),
            ],
          ]
        : []
    }),
  )
}

/** Позиции, услуги которых стали считать иначе, пока мы проверяли. */
async function measureErrors(items: NewItem[]): Promise<Errors> {
  const changed = await changedMeasures(measuresOf(items))
  return Object.fromEntries(
    items
      .filter((i) => measuresOf([i]).some((f) => changed.has(f.id)))
      .map((i) => [`positions.${i.position.row}.target`, MEASURE_CHANGED]),
  )
}

const SHOWS_CHANGED =
  'Остаток показов только что изменился. Отправьте форму ещё раз'

/** Запись одной транзакцией. null — записано, иначе — кто занял место. */
async function save(
  { items, placements, banners }: Contents,
  write: () => Promise<unknown>,
): Promise<FormState | null> {
  try {
    await write()
  } catch (err) {
    if (isRuleBroken(err)) {
      // Код у всех проверок один: спрашиваем заново, какая не прошла.
      const errors = {
        ...(await measureErrors(items)),
        ...(await shortErrors(banners)),
      }
      refresh()
      return Object.keys(errors).length
        ? { errors }
        : { error: placements.length ? RULES_CHANGED : SHOWS_CHANGED }
    }
    if (isUniqueViolation(err, ORDER_OFFER_INDEX)) {
      return { error: 'По этому КП заказ уже оформлен' }
    }
    if (!isUniqueViolation(err)) throw err
    // Слот или файл заняли, пока мы проверяли. Не записано ничего.
    const taken = await takenErrors(placements)
    return Object.keys(taken).length
      ? { errors: taken }
      : { error: 'Слоты заказа только что менялись. Отправьте его ещё раз' }
  }
  return null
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

/** Без суммы позиция сюда не доходит; 0 вместо неё не пишем. */
function sumOf({ amount }: { amount: number | null }) {
  if (amount === null) throw new Error('Позиция заказа без суммы')
  return amount.toFixed(2)
}

/**
 * Запросы, которыми в заказ ложатся позиции: сами они, услуги, публикации и
 * материалы. Выполняются одной транзакцией: занятый слот отменяет всё.
 */
function positionRows({
  orderId,
  values,
  reason,
  overReason,
  user,
  contents: { items, placements, banners },
}: {
  orderId: string
  values: OrderValues
  reason: string
  overReason: string
  user: SessionUser
  contents: Contents
}): BatchItem<'pg'>[] {
  const db = getDb()
  const createdBy = user.name

  const services = items.flatMap(({ id, position, target }) =>
    servicesOf(target, position.quantity).map(
      ({ format, quantity, note }, i) => {
        const { key, due } = position.services[i]
        const banner = banners.find((b) => b.key === key)
        // Без места сюда не доходит: иначе показы продали бы мимо ёмкости.
        if (format.banner && !banner) throw new Error('Баннер без места')
        return {
          id: banner?.id ?? crypto.randomUUID(),
          orderItemId: id,
          formatId: format.id,
          name: format.name,
          unit: format.unit,
          quantity,
          // Место — словами: его могут переименовать, а заказ не изменится.
          note: banner
            ? [poolName(banner.pool), deviceOf(note) ? '' : note]
                .filter(Boolean)
                .join(', ')
            : note,
          dueDate: due,
          startDate: banner?.startDate,
          poolId: banner?.pool.id,
          poolLoad: banner?.load,
          position: i,
        }
      },
    ),
  )
  // Один порядок у всех заказов: два встречных не запрут слоты друг друга.
  const order = (p: Placement) =>
    `${p.date} ${p.time} ${p.format.channel ?? ''} ${p.format.id}`
  const slots = placements.toSorted((a, b) => (order(a) < order(b) ? -1 : 1))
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
  const overs = slots.flatMap((p) =>
    p.over
      ? [
          {
            bookingId: p.id,
            kind: 'over' as const,
            toDate: p.date,
            toTime: p.time,
            leadMinutes: LEAD_MINUTES,
            reason: overReason,
            note: overText(p.over),
            createdBy,
          },
        ]
      : [],
  )
  const formatIds = [...new Set(slots.map((p) => p.format.id))].sort()
  // Услуги — тоже: счёт их показов не должны сменить до конца записи.
  const measures = measuresOf(items)
  const locked = [
    ...new Set([...formatIds, ...measures.map((f) => f.id)]),
  ].sort()

  return [
    ...locked.map((id) => lockFormat(id, 'share')),
    ...(measures.length ? [keepsMeasures(measures)] : []),
    ...(formatIds.length ? [lockChannels(formatIds)] : []),
    ...(banners.length ? [lockPools(banners.map((b) => b.pool.id))] : []),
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
        amount: sumOf(quote),
        // Новая позиция встаёт в заказ последней.
        position: sql`(select coalesce(max(i.position), -1) + 1 from ${orderItems} i where i.order_id = ${orderId}::uuid) + ${i}::int`,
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
              amount: sumOf(p),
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
    ...(overs.length ? [db.insert(bookingEvents).values(overs)] : []),
    ...(slots.length ? [keepsRules(slots.map(toPlaced))] : []),
    ...(banners.length ? [keepsCapacity(banners.map(toPlanned))] : []),
  ]
}

/* ------------------------------ готовый заказ ------------------------------ */

const ORDER_GONE = 'Заказ не найден — возможно, его уже отменили'

/** Позиция, которую уже записала эта форма, — для ответа и для повтора. */
async function savedItem(orderId: string, itemId: string) {
  const [row] = await getDb()
    .select({
      name: orderItems.name,
      amount: orderItems.amount,
      number: orders.number,
      publications: count(bookings.id),
    })
    .from(orderItems)
    .innerJoin(orders, eq(orders.id, orderItems.orderId))
    .leftJoin(bookings, eq(bookings.orderItemId, orderItems.id))
    .where(and(eq(orderItems.id, itemId), eq(orderItems.orderId, orderId)))
    .groupBy(orderItems.id, orders.id)
  return row
    ? {
        name: row.name,
        number: row.number,
        about: `публикаций — ${row.publications}, ${formatSum(row.amount)}`,
      }
    : null
}

/**
 * Новая позиция готового заказа: расчёт и проверки — как у нового. Ключ формы
 * становится id позиции, поэтому повтор отправки вторую не создаёт.
 */
export async function addOrderItem(
  _prev: FormState,
  fd: FormData,
): Promise<FormState> {
  const user = await requireRight('orders.write')
  const orderId = text(fd, 'orderId', 36)
  const itemId = text(fd, 'requestKey', 36)
  if (!isUuid(orderId) || !isUuid(itemId)) {
    return { error: 'Форма устарела — закройте её и откройте заново' }
  }
  const foreign = await notYourClient('orders.write', 'order', orderId, user)
  if (foreign) return foreign

  const repeated = async (): Promise<FormState | null> => {
    const saved = await savedItem(orderId, itemId)
    if (!saved) return null
    refresh()
    return {
      ok: true,
      message: `Позиция «${saved.name}» уже добавлена в заказ № ${saved.number} прошлой отправкой: ${saved.about}. Правки, внесённые после неё, не вошли`,
    }
  }

  const before = await repeated()
  if (before) return before
  const failure = await placeItem(user, orderId, itemId, fd)
  if (failure) return (await repeated()) ?? failure

  refresh()
  const saved = await savedItem(orderId, itemId)
  return {
    ok: true,
    message: saved
      ? `Позиция «${saved.name}» добавлена в заказ № ${saved.number}: ${saved.about}`
      : undefined,
  }
}

/** Проверяет и записывает позицию. null — записана, иначе ответ с ошибками. */
async function placeItem(
  user: SessionUser,
  orderId: string,
  itemId: string,
  fd: FormData,
): Promise<FormState | null> {
  const db = getDb()
  // Клиент, договор и кампания — из заказа, а не из формы.
  const readOrder = async () => {
    const [row] = await db
      .select({
        advertiserId: orders.advertiserId,
        contractId: orders.contractId,
        managerId: orders.managerId,
        campaignName: orders.campaignName,
        comment: orders.comment,
      })
      .from(orders)
      .where(eq(orders.id, orderId))
    return row
  }
  const values = await readOrder()
  if (!values) return { error: ORDER_GONE }

  const checked = await checkPositions(
    user,
    fd,
    values,
    {},
    { itemId, managerId: values.managerId },
  )
  if ('state' in checked) return checked.state
  const { reason, overReason } = checked

  try {
    return await save(checked, () =>
      writeAs(user, [
        lockOrder(orderId),
        ...positionRows({
          orderId,
          values,
          reason,
          user,
          contents: checked,
          overReason,
        }),
      ]),
    )
  } catch (err) {
    // Заказ отменили, пока мы проверяли: позицию писать некуда.
    if (await readOrder()) throw err
    refresh()
    return { error: ORDER_GONE }
  }
}

/** Что видел сотрудник, когда подтверждал: id позиций, выполненных услуг и зачётов. */
interface Seen {
  items: string[]
  done: string[]
  paid: string[]
}

/**
 * Снять позицию вместе с её публикациями и услугами. Последнюю — вместе с
 * заказом. Оплата возвращается в аванс договора. Состав заказа или его оплата уже
 * не те, что в `seen`, или выполнили ещё одну услугу — ничего не снимаем и просим
 * подтвердить заново.
 */
export async function removeOrderItem(
  orderId: string,
  itemId: string,
  seen: Seen,
): Promise<FormState> {
  const user = await requireRight('orders.write')
  if (!isUuid(itemId)) return { error: 'Позиция не найдена' }
  const foreign = await notYourClient('orders.write', 'order', orderId, user)
  if (foreign) return foreign
  return removeItems(orderId, itemId, seen, user)
}

/** Отменить заказ целиком. */
export async function cancelOrder(
  orderId: string,
  seen: Seen,
): Promise<FormState> {
  const user = await requireRight('orders.write')
  const foreign = await notYourClient('orders.write', 'order', orderId, user)
  if (foreign) return foreign
  return removeItems(orderId, null, seen, user)
}

/** itemId — одна позиция заказа, null — все. */
async function removeItems(
  orderId: string,
  itemId: string | null,
  raw: Seen,
  user: SessionUser,
): Promise<FormState> {
  if (!isUuid(orderId)) return { error: ORDER_GONE }
  const seen: Seen = {
    items: uuids(raw?.items),
    done: uuids(raw?.done),
    paid: uuids(raw?.paid),
  }
  const db = getDb()
  const scope = db
    .select({ id: orderItems.id })
    .from(orderItems)
    .where(
      and(
        eq(orderItems.orderId, orderId),
        itemId ? eq(orderItems.id, itemId) : undefined,
      ),
    )
  const theirs = inArray(bookings.orderItemId, scope)
  const unseenDone = db
    .select({ id: orderServices.id })
    .from(orderServices)
    .where(
      and(
        inArray(orderServices.orderItemId, scope),
        isNotNull(orderServices.doneAt),
        notInArray(orderServices.id, seen.done),
      ),
    )
  const sameItems = db
    .select({
      same: sql`count(*) = ${seen.items.length}::int and bool_and(${inArray(orderItems.id, seen.items)})`,
    })
    .from(orderItems)
    .where(eq(orderItems.orderId, orderId))
  const theirMoney = sql`a.order_item_id in (${scope}) or a.booking_id in (select b.id from ${bookings} b where b.order_item_id in (${scope}))`
  const asSeen = and(
    notExists(unseenDone),
    sql`(${sameItems})`,
    // Показы баннера — тоже: внешний ключ оборвал бы запись ошибкой.
    sql`not exists (select 1 from ${bannerFacts} f join ${orderServices} s on s.id = f.service_id where s.order_item_id in (${scope}))`,
    // Понесённые расходы не стираем: сначала их удаляют сами.
    sql`not exists (${costsOn(orderId, scope)})`,
  )

  // Сначала запираем строки: выплата, факт, материал и отметка услуги, которые
  // пишут прямо сейчас, лягут раньше и попадут в условия ниже — или позже и уже
  // не найдут брони. Условие общее на все позиции: снимаем всё или ничего.
  const remove = () =>
    writeAs(user, [
      lockContract(
        sql`(select o.contract_id from ${orders} o where o.id = ${orderId}::uuid)`,
      ),
      lockOrder(orderId),
      db
        .select({ id: bookings.id })
        .from(bookings)
        .where(theirs)
        .orderBy(asc(bookings.id))
        .for('update'),
      db
        .select({ id: orderItems.id })
        .from(orderItems)
        .where(inArray(orderItems.id, scope))
        .orderBy(asc(orderItems.id))
        .for('update'),
      db
        .select({ id: orderServices.id })
        .from(orderServices)
        .where(inArray(orderServices.orderItemId, scope))
        .orderBy(asc(orderServices.id))
        .for('update'),
      // Снятая позиция унесла бы просроченный долг или вернула бы в аванс деньги,
      // которыми его закроют.
      keepsLate(
        can(user, 'clearance.grant')
          ? sql`false`
          : sql`(c.order_item_id in (${scope}) or c.booking_id in (select b.id from ${bookings} b where b.order_item_id in (${scope})))`,
        can(user, 'clearance.grant')
          ? undefined
          : sql`(exists (select 1 from payment_allocations a where ${theirMoney}) and ${hasOverdue(sql`(select o.contract_id from orders o where o.id = ${orderId}::uuid)`)})`,
      ),
      db
        .select({ file: bookingMaterials.file })
        .from(bookingMaterials)
        .innerJoin(bookings, eq(bookings.id, bookingMaterials.bookingId))
        .where(theirs),
      db
        .select({ amount: sql<string>`coalesce(sum(a.amount), 0)` })
        .from(sql`payment_allocations a`)
        .where(theirMoney),
      db
        .delete(bookings)
        .where(
          and(
            theirs,
            noUnseenMoney(theirMoney, seen.paid),
            sql`not exists (select 1 from ${bookingFacts} f join ${bookings} b on b.id = f.booking_id where b.order_item_id in (${scope}))`,
            asSeen,
          ),
        )
        .returning({ file: bookings.file }),
      // Публикации остались — остаются и позиции. Услуги уходят вместе с ними.
      db
        .delete(orderItems)
        .where(
          and(
            inArray(orderItems.id, scope),
            sql`not exists (select 1 from ${bookings} b where b.order_item_id in (${scope}))`,
            noUnseenMoney(theirMoney, seen.paid),
            asSeen,
          ),
        )
        .returning({ name: orderItems.name }),
      db
        .delete(orders)
        .where(
          and(
            eq(orders.id, orderId),
            sql`not exists (select 1 from ${orderItems} i where i.order_id = ${orderId}::uuid)`,
          ),
        )
        .returning({ number: orders.number }),
    ])
  let done: Awaited<ReturnType<typeof remove>>
  try {
    done = await remove()
  } catch (err) {
    if (!isLateKept(err)) throw err
    refresh()
    return { error: removalKept(itemId ? 'снять позицию' : 'отменить заказ') }
  }
  const [, , , , , , materials, [returned], removed, items, [cancelled]] = done
  if (!items.length) {
    refresh()
    return { error: await removalRefusal(orderId, itemId, seen, user) }
  }

  const files = new Map(
    [...removed, ...materials].flatMap(({ file }) =>
      file ? [[file.pathname, file] as const] : [],
    ),
  )
  await Promise.all([...files.values()].map(dropFile))
  refresh()
  return {
    ok: true,
    message:
      (cancelled
        ? `Заказ № ${cancelled.number} отменён`
        : `Позиция «${items[0].name}» снята`) + returnedNote(returned.amount),
  }
}

/** Почему ничего не снято — по данным на сейчас. */
async function removalRefusal(
  orderId: string,
  itemId: string | null,
  seen: Seen,
  user: SessionUser,
): Promise<string> {
  const db = getDb()
  const scope = db
    .select({ id: orderItems.id })
    .from(orderItems)
    .where(
      and(
        eq(orderItems.orderId, orderId),
        itemId ? eq(orderItems.id, itemId) : undefined,
      ),
    )
  const [items, done, facts, shows, costs] = await Promise.all([
    db
      .select({ id: orderItems.id })
      .from(orderItems)
      .where(eq(orderItems.orderId, orderId)),
    db
      .select({ id: orderServices.id, name: orderServices.name })
      .from(orderServices)
      .innerJoin(orderItems, eq(orderItems.id, orderServices.orderItemId))
      .where(
        and(
          eq(orderItems.orderId, orderId),
          itemId ? eq(orderItems.id, itemId) : undefined,
          isNotNull(orderServices.doneAt),
        ),
      ),
    db
      .select({ id: bookingFacts.bookingId })
      .from(bookingFacts)
      .innerJoin(bookings, eq(bookings.id, bookingFacts.bookingId))
      .innerJoin(orderItems, eq(orderItems.id, bookings.orderItemId))
      .where(
        and(
          eq(orderItems.orderId, orderId),
          itemId ? eq(orderItems.id, itemId) : undefined,
        ),
      ),
    db
      .select({ name: orderServices.name })
      .from(orderServices)
      .where(
        and(
          inArray(orderServices.orderItemId, scope),
          sql`exists (select 1 from ${bannerFacts} f where f.service_id = ${orderServices.id})`,
        ),
      ),
    db.execute(costsOn(orderId, scope)),
  ])
  if (itemId ? !items.some((i) => i.id === itemId) : !items.length) {
    return itemId ? 'Позиция не найдена — возможно, её уже сняли' : ORDER_GONE
  }
  if (
    items.length !== seen.items.length ||
    items.some((i) => !seen.items.includes(i.id))
  ) {
    return 'Состав заказа изменился, пока окно было открыто. Проверьте, что удалится, и подтвердите ещё раз'
  }
  if (done.some((s) => !seen.done.includes(s.id))) {
    return `Уже выполнены услуги: ${done.map((s) => `«${s.name}»`).join(', ')}. Проверьте заказ и подтвердите ещё раз`
  }
  if (facts.length) return 'Есть факт выхода — сначала удалите его'
  if (shows.length) {
    return `Внесены показы баннера: ${shows.map((s) => `«${s.name}»`).join(', ')} — сначала удалите факт`
  }
  // Кому затраты не видны, о них не говорим.
  if (costs.rows.length) {
    const what = itemId ? 'снять позицию' : 'отменить заказ'
    return can(user, 'costs.read')
      ? `Внесены затраты, ${what} нельзя — сначала удалите их`
      : `Есть финансовые записи, ${what} нельзя. Обратитесь к директору`
  }
  return 'Оплата изменилась, пока окно было открыто. Проверьте, сколько вернётся в аванс, и подтвердите ещё раз'
}

/**
 * «Оплатить до» заказа; пустая строка убирает срок. Пока по договору есть
 * просрочка, срок меняют только директор и admin: иначе перенос вернул бы
 * допуск к публикации без оплаты.
 */
export async function setPaymentDue(
  orderId: string,
  value: string,
): Promise<FormState> {
  const user = await requireRight('orders.write')
  const foreign = await notYourClient('orders.write', 'order', orderId, user)
  if (foreign) return foreign
  const paymentDue = dueField(value)
  if (paymentDue === false) return { error: 'Неверная дата' }
  if (!isUuid(orderId)) return { error: ORDER_GONE }
  const db = getDb()
  const contractId = sql`(select o.contract_id from orders o where o.id = ${orderId}::uuid)`
  const [, updated, found] = await writeAs(user, [
    lockContract(contractId),
    db
      .update(orders)
      .set({ paymentDue, updatedAt: new Date() })
      .where(
        and(
          eq(orders.id, orderId),
          can(user, 'clearance.grant')
            ? undefined
            : sql`(orders.payment_due is not distinct from ${paymentDue}::date
                or not ${hasOverdue(contractId)})`,
        ),
      )
      .returning({ id: orders.id }),
    db.select({ id: orders.id }).from(orders).where(eq(orders.id, orderId)),
  ])
  refresh()
  if (!updated.length) return { error: found.length ? DUE_KEPT : ORDER_GONE }
  return {
    ok: true,
    message: paymentDue
      ? `Оплатить до ${formatDay(paymentDue)}`
      : 'Срок оплаты убран',
  }
}

/** Отметить услугу выполненной или снять отметку. */
export async function setServiceDone(
  id: string,
  done: boolean,
): Promise<FormState> {
  const user = await requireRight('services.write')
  if (!isUuid(id)) return { error: 'Услуга не найдена' }
  const foreign = await notYourClient('services.write', 'service', id, user)
  if (foreign) return foreign
  const db = getDb()
  const [updated] = await writeAs(user, [
    db
      .update(orderServices)
      .set(
        done
          ? { doneAt: new Date(), doneBy: user.name }
          : { doneAt: null, doneBy: '' },
      )
      .where(
        and(
          eq(orderServices.id, id),
          // Уже отмечена — кто и когда отметил первым, не переписываем.
          done ? isNull(orderServices.doneAt) : undefined,
        ),
      )
      .returning({ id: orderServices.id }),
  ])
  refresh()
  if (!updated.length) {
    const [there] = await db
      .select({ id: orderServices.id })
      .from(orderServices)
      .where(eq(orderServices.id, id))
    if (!there) return { error: 'Услуга не найдена — возможно, её уже сняли' }
  }
  return {
    ok: true,
    message: done ? 'Услуга выполнена' : 'Отметка о выполнении снята',
  }
}
