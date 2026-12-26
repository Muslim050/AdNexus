import 'server-only'
import { and, desc, eq, gte, inArray, isNull, lt, max, sql } from 'drizzle-orm'
import type { BatchItem, BatchResponse } from 'drizzle-orm/batch'
import { getDb } from '@/db'
import {
  advertisers,
  auditLog,
  bookings,
  contracts,
  offers,
  orderItems,
  orders,
  packages,
  payments,
  placementFormats,
  prices,
  users,
} from '@/db/schema'
import {
  AUDIT_FIELDS,
  AUDIT_SECTIONS,
  NO_ACTOR,
  auditEvents,
  bookingName,
  type AuditEntity,
  type AuditFilters,
  type AuditNames,
  type AuditRow,
  type AuditValues,
} from '@/lib/audit'
import { requireRight } from '@/lib/auth'
import { formatSum } from '@/lib/forms'
import { isUuid } from '@/lib/packages'
import type { SessionUser } from '@/lib/roles'
import { addDays } from '@/lib/week'

type Actor = Pick<SessionUser, 'id' | 'name'>

/** Автор до конца транзакции (true): в соединении из пула он не останется. */
export const setActor = (user: Actor) =>
  sql`select set_config('app.actor_id', ${user.id}, true), set_config('app.actor', ${user.name}, true)`

/**
 * Записать одной транзакцией от имени пользователя: его имя триггеры базы
 * поставят в журнал изменений. Действия пишут в журналируемые таблицы только
 * так, даже одним запросом, иначе у правки не будет автора.
 */
export async function writeAs<
  U extends BatchItem<'pg'>,
  T extends Readonly<[U, ...U[]]>,
>(user: Actor, queries: T): Promise<BatchResponse<T>> {
  const db = getDb()
  const [, ...results] = await db.batch([
    db.execute(setActor(user)),
    ...queries,
  ])
  // Без первого запроса порядок ответов — как у queries; вывести это тип
  // `BatchResponse` не умеет.
  return results as BatchResponse<T>
}

/* ---------------------------------- чтение --------------------------------- */

export const AUDIT_PAGE_SIZE = 30

const isId = (value: unknown): value is string =>
  typeof value === 'string' && isUuid(value)

/** Все uuid из строк: на какие записи они ссылаются. */
function idsIn(rows: AuditRow[]) {
  const ids = new Set<string>()
  for (const { rowId, context, before, after } of rows) {
    ids.add(rowId)
    for (const values of [context, before, after]) {
      for (const value of Object.values(values)) {
        if (isId(value)) ids.add(value)
      }
    }
  }
  return ids
}

/**
 * Опознавательные поля записей, которые могли удалить: из журнала, а живые — из
 * самой таблицы (их могли завести до журнала).
 */
async function contexts(
  entity: 'orders' | 'order_items' | 'bookings' | 'payments',
  ids: Set<string>,
  live: (ids: string[]) => Promise<(AuditValues & { id: string })[]>,
) {
  const list = [...ids]
  if (!list.length) return new Map<string, AuditValues>()
  const [gone, here] = await Promise.all([
    getDb()
      .selectDistinctOn([auditLog.rowId], {
        id: auditLog.rowId,
        context: auditLog.context,
      })
      .from(auditLog)
      .where(and(eq(auditLog.entity, entity), inArray(auditLog.rowId, list)))
      .orderBy(auditLog.rowId, desc(auditLog.id)),
    live(list),
  ])
  return new Map<string, AuditValues>([
    ...gone.map((r) => [r.id, r.context] as const),
    ...here.map((r) => [r.id, r] as const),
  ])
}

/** Названия всего, на что ссылаются строки. */
async function namesFor(rows: AuditRow[]): Promise<AuditNames> {
  const db = getDb()
  const ids = idsIn(rows)
  const add = (found: Map<string, AuditValues>, ...keys: string[]) => {
    for (const values of found.values()) {
      for (const key of keys) {
        const value = values[key]
        if (isId(value)) ids.add(value)
      }
    }
  }
  // Бронь → позиция → заказ: каждый шаг открывает id для следующего.
  const slots = await contexts('bookings', ids, (list) =>
    db
      .select({
        id: bookings.id,
        date: bookings.date,
        time: bookings.time,
        format_id: bookings.formatId,
        order_item_id: bookings.orderItemId,
      })
      .from(bookings)
      .where(inArray(bookings.id, list)),
  )
  add(slots, 'format_id', 'order_item_id')
  const items = await contexts('order_items', ids, (list) =>
    db
      .select({
        id: orderItems.id,
        order_id: orderItems.orderId,
        name: orderItems.name,
      })
      .from(orderItems)
      .where(inArray(orderItems.id, list)),
  )
  add(items, 'order_id')

  const list = [...ids]
  const [plans, money, ...named] = await Promise.all([
    contexts('orders', ids, (list) =>
      db
        .select({ id: orders.id, number: orders.number })
        .from(orders)
        .where(inArray(orders.id, list)),
    ),
    contexts('payments', ids, (list) =>
      db
        .select({ id: payments.id, amount: payments.amount })
        .from(payments)
        .where(inArray(payments.id, list)),
    ),
    // Эти записи из кабинета не удаляют.
    db
      .select({ id: contracts.id, name: contracts.number })
      .from(contracts)
      .where(inArray(contracts.id, list)),
    db
      .select({ id: advertisers.id, name: advertisers.name })
      .from(advertisers)
      .where(inArray(advertisers.id, list)),
    db
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(inArray(users.id, list)),
    db
      .select({ id: placementFormats.id, name: placementFormats.name })
      .from(placementFormats)
      .where(inArray(placementFormats.id, list)),
    db
      .select({ id: packages.id, name: packages.name })
      .from(packages)
      .where(inArray(packages.id, list)),
    db
      .select({
        id: offers.id,
        name: sql<string>`'№ ' || ${offers.number}`,
      })
      .from(offers)
      .where(inArray(offers.id, list)),
  ])

  const names = new Map(named.flat().map((r) => [r.id, r.name]))
  const orderOf = new Map<string, string>()
  for (const [id, { number }] of plans) names.set(id, `Заказ № ${number}`)
  for (const [id, { amount }] of money) names.set(id, formatSum(Number(amount)))
  for (const [id, { name, order_id }] of items) {
    names.set(id, `«${name}»`)
    const order = names.get(String(order_id))
    if (order) orderOf.set(id, order)
  }
  for (const [id, { date, time, format_id }] of slots) {
    names.set(id, bookingName(date, time, names.get(String(format_id))))
  }
  return { names, orderOf }
}

/** Прежняя цена у новых строк прайса: действовала бы в тот же день. */
async function withOldPrices(rows: AuditRow[]): Promise<AuditRow[]> {
  const added = rows.filter(
    (r) => r.entity === 'prices' && r.action === 'insert',
  )
  if (!added.length) return rows
  const old = await getDb().execute<{ id: string; price: string | null }>(sql`
    select p.id, (
      select q.price from ${prices} q
      where q.format_id is not distinct from p.format_id
        and q.package_id is not distinct from p.package_id
        and q.seq < p.seq and q.valid_from <= p.valid_from
      order by q.valid_from desc, q.seq desc limit 1
    ) as price
    from ${prices} p
    where ${inArray(
      sql`p.id`,
      added.map((r) => r.rowId),
    )}
  `)
  const was = new Map(old.rows.map((r) => [r.id, r.price]))
  return rows.map((r) => {
    const isNew = r.entity === 'prices' && r.action === 'insert'
    const price = isNew ? was.get(r.rowId) : null
    return price ? { ...r, before: { ...r.before, price } } : r
  })
}

/** Договор или заказ по номеру — и всё, что к ним относится, живое и снятое. */
const aboutNumber = (q: string) => {
  // «№ Д-12» — так номер написан в кабинете: ищем «Д-12» с начала номера.
  const number = q.replace(/^№\s*/, '') || q
  const like = `${number === q ? '%' : ''}${number.replace(/[\\%_]/g, '\\$&')}%`
  return sql`${auditLog.id} in (
    with c as (
      select id from ${contracts} where number ilike ${like}
    ), o as (
      select id from ${orders}
      where number::text = ${number} or contract_id in (select id from c)
      union
      select row_id from ${auditLog}
      where entity = 'orders' and (
        context ->> 'number' = ${number}
        or (context ->> 'contract_id')::uuid in (select id from c)
      )
    ), i as (
      select id from ${orderItems} where order_id in (select id from o)
      union
      select row_id from ${auditLog}
      where entity = 'order_items'
        and (context ->> 'order_id')::uuid in (select id from o)
    ), b as (
      select id from ${bookings}
      where order_item_id in (select id from i) or contract_id in (select id from c)
      union
      select row_id from ${auditLog}
      where entity = 'bookings' and (
        (context ->> 'order_item_id')::uuid in (select id from i)
        or (context ->> 'contract_id')::uuid in (select id from c)
      )
    ), p as (
      select id from ${payments} where contract_id in (select id from c)
      union
      select row_id from ${auditLog}
      where entity = 'payments'
        and (context ->> 'contract_id')::uuid in (select id from c)
    ), found as (
      select id from c union select id from o union select id from i
      union select id from b union select id from p
    )
    -- Услуги, зачёты и причины переносов в found не входят: их — по ссылке.
    select id from ${auditLog}
    where row_id in (select id from found)
      or (context ->> 'order_item_id')::uuid in (select id from found)
      or (context ->> 'booking_id')::uuid in (select id from found)
      -- Зачёт брони, которую потом перевели на другой договор.
      or (context ->> 'payment_id')::uuid in (select id from found)
  )`
}

/** Таблицы, которые этот код умеет назвать: база бывает новее кода. */
const KNOWN = Object.keys(AUDIT_FIELDS) as AuditEntity[]

export type AuditQuery = Partial<AuditFilters> & { page: number }

/**
 * Страница журнала, новое сверху. Считаем действия, а не строки: отмена заказа
 * на десять публикаций — одно событие. Подошла одна строка — показываем всё
 * действие. Страницы уже нет — отдаём последнюю.
 */
export async function listAudit({
  section,
  actor,
  from,
  to,
  q,
  page: asked,
}: AuditQuery) {
  await requireRight('journal.read')
  const db = getDb()
  const where = and(
    inArray(
      auditLog.entity,
      section ? [...AUDIT_SECTIONS[section].entities] : KNOWN,
    ),
    actor === NO_ACTOR
      ? isNull(auditLog.actorId)
      : actor
        ? eq(auditLog.actorId, actor)
        : undefined,
    // Дни — по Ташкенту.
    from ? gte(auditLog.at, new Date(`${from}T00:00:00+05:00`)) : undefined,
    to
      ? lt(auditLog.at, new Date(`${addDays(to, 1)}T00:00:00+05:00`))
      : undefined,
    q ? aboutNumber(q) : undefined,
  )

  const [[{ total }], people] = await Promise.all([
    db
      .select({
        total: sql<number>`count(distinct (${auditLog.at}, ${auditLog.tx}))::int`,
      })
      .from(auditLog)
      .where(where),
    db
      .selectDistinctOn([auditLog.actorId], {
        id: auditLog.actorId,
        name: auditLog.actor,
      })
      .from(auditLog)
      .orderBy(auditLog.actorId, desc(auditLog.id)),
  ])
  const page = Math.min(asked, Math.max(1, Math.ceil(total / AUDIT_PAGE_SIZE)))

  const shown = db
    .select({ at: auditLog.at, tx: auditLog.tx })
    .from(auditLog)
    .where(where)
    .groupBy(auditLog.at, auditLog.tx)
    // По id, а не по времени: `at` — начало транзакции, и правка, ждавшая
    // чужую, встала бы раньше неё.
    .orderBy(desc(max(auditLog.id)))
    .limit(AUDIT_PAGE_SIZE)
    .offset((page - 1) * AUDIT_PAGE_SIZE)
  const rows = await db
    .select()
    .from(auditLog)
    .where(
      and(
        sql`(${auditLog.at}, ${auditLog.tx}) in ${shown}`,
        inArray(auditLog.entity, KNOWN),
      ),
    )
    .orderBy(desc(auditLog.id))

  const priced = await withOldPrices(rows)
  return {
    events: auditEvents(priced, await namesFor(priced)),
    total,
    page,
    people: people
      .map(({ id, name }) => ({
        id: id ?? NO_ACTOR,
        name: id ? name : 'Вне кабинета',
      }))
      .sort((a, b) => a.name.localeCompare(b.name, 'ru')),
  }
}
