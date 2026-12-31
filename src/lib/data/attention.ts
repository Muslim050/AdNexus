import 'server-only'
import {
  and,
  asc,
  between,
  desc,
  eq,
  isNull,
  ne,
  or,
  sql,
  type SQL,
} from 'drizzle-orm'
import { getDb } from '@/db'
import {
  advertisers,
  bookingEventReads,
  bookingEvents,
  bookingFacts,
  bookings,
  placementFormats,
} from '@/db/schema'
import { requireUser } from '@/lib/auth'
import { clearanceNotes } from '@/lib/clearance'
import { formatDay, formatMoment } from '@/lib/dates'
import { deadlineAt } from '@/lib/deadline'
import { formatSum } from '@/lib/forms'
import { MATERIAL_STATE, type MaterialState } from '@/lib/materials'
import { LEADS, can, isLead, type Right, type SessionUser } from '@/lib/roles'
import type { StatStatus } from '@/lib/stats'
import { AHEAD_DAYS } from '@/lib/today'
import { addDays, todayTashkent } from '@/lib/week'
import { clearanceAt, clearancesOf } from './clearance'
import { ownClient, pricedBookings } from './clientScope'
import { planned } from './facts'
import { charges } from './payments'

/** Сколько строк показываем в каждой группе; остальное — числом. */
export const TASK_ROWS = 5

export interface AttentionTask {
  /** Бронь, договор или, у переноса, сам перенос. */
  id: string
  href: string
  title: string
  note: string
  /** Срок уже прошёл. */
  late: boolean
}

export type TaskKind =
  | 'request'
  | 'clearance'
  | 'material'
  | 'review'
  | 'fact'
  | 'stat'
  | 'statReturned'
  | 'moved'
  | 'overdue'

export interface AttentionItem {
  kind: TaskKind
  label: string
  count: number
  /** Раздел со всеми такими делами; у переносов его нет. */
  href: string | null
  tasks: AttentionTask[]
}

/** Дело приходит тому, кто вправе его сделать. */
const RIGHT: Record<TaskKind, Right> = {
  request: 'bookings.status',
  clearance: 'bookings.status',
  material: 'materials.review',
  review: 'materials.review',
  fact: 'facts.write',
  stat: 'stats.review',
  statReturned: 'facts.write',
  moved: 'bookings.status',
  overdue: 'payments.overdue',
}

/** Кому вообще бывает что-то в колокольчике. */
export const hasAttention = (user: Pick<SessionUser, 'role'>) =>
  Object.values(RIGHT).some((right) => can(user, right))

/**
 * Дела этого человека. Менеджеру — по его клиентам. Директору и admin доступно
 * всё, но чужое им не дело: только то, что ведут сами, и клиенты, за которых
 * сейчас никто не отвечает. Редактор клиентов не ведёт — ему все.
 */
function his(user: SessionUser, right: Right): SQL | undefined {
  const allowed = pricedBookings(user, right)
  if (!isLead(user.role)) return allowed
  // Списком, а не вопросом к каждой брони: иначе ждали бы весь архив.
  const theirs = sql`select a.id from advertisers a
    join users lead on lead.id = a.manager_id
    where lead.is_active and lead.role in ${LEADS} and lead.id <> ${user.id}::uuid`
  return and(
    allowed,
    sql`(${bookings.managerId} is not distinct from ${user.id}::uuid or case
      when ${bookings.contractId} is not null then ${bookings.contractId} not in (
        select k.id from contracts k where k.advertiser_id in (${theirs}))
      else ${bookings.advertiserId} is null
        or ${bookings.advertiserId} not in (${theirs})
      end)`,
  )
}

/** Решение по последней версии материала. */
const materialNow = sql<MaterialState>`coalesce((
  select m.status from booking_materials m
  where m.booking_id = bookings.id order by m.version desc limit 1), 'none')`

/** Показы, которые сейчас стоят в факте: их последняя версия с этим статусом. */
const statIs = (status: StatStatus, author: SQL = sql`true`) =>
  sql`exists (select 1 from fact_stats t where t.booking_id = bookings.id
    and t.status = ${status} and ${author}
    and booking_facts.outcome = 'published'
    and t.value = booking_facts.impressions
    and not exists (select 1 from fact_stats newer
      where newer.booking_id = t.booking_id and newer.version > t.version))`

const total = sql<number>`count(*) over ()`.mapWith(Number)

const rowsOf = (where: SQL | undefined) =>
  getDb()
    .select({
      total,
      id: bookings.id,
      date: bookings.date,
      time: bookings.time,
      brand: advertisers.name,
      format: placementFormats.name,
      campaign: bookings.campaignName,
      material: materialNow,
    })
    .from(bookings)
    .innerJoin(placementFormats, eq(placementFormats.id, bookings.formatId))
    .leftJoin(advertisers, eq(advertisers.id, bookings.advertiserId))
    .leftJoin(bookingFacts, eq(bookingFacts.bookingId, bookings.id))
    .where(where)
    .orderBy(asc(bookings.date), asc(bookings.time), asc(bookings.id))
    .limit(TASK_ROWS)

type Row = Omit<Awaited<ReturnType<typeof rowsOf>>[number], 'material'>

const task = (
  row: Row,
  extra: (string | false | null)[] = [],
  late = false,
): AttentionTask => ({
  id: row.id,
  href: `/calendar?view=day&d=${row.date}`,
  title: [`${formatDay(row.date)}, ${row.time}`, row.brand ?? row.campaign]
    .filter(Boolean)
    .join(' · '),
  note: [...extra, row.format, row.brand && row.campaign]
    .filter(Boolean)
    .join(' · '),
  late,
})

/** Переносы, которые сделал кто-то другой, — последний у каждой публикации. */
const movedRows = (user: SessionUser) =>
  getDb()
    .select({
      total,
      id: bookings.id,
      eventId: bookingEvents.id,
      date: bookings.date,
      time: bookings.time,
      brand: advertisers.name,
      format: placementFormats.name,
      campaign: bookings.campaignName,
      fromDate: bookingEvents.fromDate,
      fromTime: bookingEvents.fromTime,
      by: bookingEvents.createdBy,
      reason: bookingEvents.reason,
    })
    .from(bookingEvents)
    .innerJoin(bookings, eq(bookings.id, bookingEvents.bookingId))
    .innerJoin(placementFormats, eq(placementFormats.id, bookings.formatId))
    .leftJoin(advertisers, eq(advertisers.id, bookings.advertiserId))
    .leftJoin(bookingFacts, eq(bookingFacts.bookingId, bookings.id))
    .leftJoin(
      bookingEventReads,
      and(
        eq(bookingEventReads.eventId, bookingEvents.id),
        eq(bookingEventReads.userId, user.id),
      ),
    )
    .where(
      and(
        his(user, RIGHT.moved),
        eq(bookingEvents.kind, 'moved'),
        // Перенесли ещё раз — прежний перенос уже неважен.
        sql`not exists (select 1 from booking_events later
          where later.booking_id = ${bookings.id} and later.kind = 'moved'
            and (later.created_at, later.id) > (${bookingEvents.createdAt}, ${bookingEvents.id}))`,
        ne(bookingEvents.createdBy, user.name),
        isNull(bookingEventReads.eventId),
        isNull(bookingFacts.bookingId),
        sql`${planned} > now()`,
      ),
    )
    .orderBy(desc(bookingEvents.createdAt), asc(bookingEvents.id))
    .limit(TASK_ROWS)

/** Публикации ближайших дней, которые выпускать нельзя, и почему. */
const blockedRows = async (where: SQL | undefined, today: string) => {
  const rows = await rowsOf(
    and(
      where,
      sql`${bookings.id} in (select x.booking_id from ${clearanceAt(
        sql`b.date between ${today}::date and ${addDays(today, AHEAD_DAYS)}::date`,
        sql`now()`,
      )} x where not x.cleared)`,
    ),
  )
  const why = await clearancesOf(rows.map((r) => r.id))
  return rows.map((r) => {
    const clearance = why.get(r.id)
    return { ...r, reasons: clearance ? clearanceNotes(clearance) : [] }
  })
}

/** Договоры с просрочкой — то же «Просрочено», что в «Финансах». */
const overdueRows = async (user: SessionUser, today: string) => {
  const own = ownClient(sql.raw('k.advertiser_id'), user, RIGHT.overdue)
  const { rows } = await getDb().execute<{
    total: string
    id: string
    number: string
    client: string
    due: string
    days: string
  }>(sql`
    select count(*) over () as total, k.id, k.number, a.name as client,
      sum(c.due) as due, ${today}::date - min(c.pay_by) as days
    from ${charges} c
    join contracts k on k.id = c.contract_id
    join advertisers a on a.id = k.advertiser_id
    where c.owed and c.due > 0 and c.pay_by < ${today}::date
      ${own ? sql`and ${own}` : sql``}
    group by k.id, k.number, a.name
    order by min(c.pay_by), k.number, k.id
    limit ${TASK_ROWS}`)
  return rows
}

/**
 * Личный список дел — колокольчик в шапке. Списка в базе нет: он собирается из
 * того, что есть сейчас. Поэтому дело не приходит дважды, после переноса живёт
 * только новый срок, а сделанное уходит у всех сразу.
 */
export async function attentionItems(): Promise<AttentionItem[]> {
  const user = await requireUser()
  if (!hasAttention(user)) return []
  const today = todayTashkent()
  const now = new Date()
  // Тот же срок, что на «Главной».
  const soon = and(
    between(bookings.date, today, addDays(today, AHEAD_DAYS)),
    sql`${planned} > now()`,
    isNull(bookingFacts.bookingId),
  )
  // Чего человек сделать не вправе, за тем и в базу не ходим.
  const ask = <T>(kind: TaskKind, run: () => Promise<T[]>) =>
    can(user, RIGHT[kind]) ? run() : Promise.resolve<T[]>([])
  const mine = (kind: TaskKind, where: SQL | undefined) =>
    ask(kind, async () => rowsOf(and(his(user, RIGHT[kind]), where)))

  const author = sql`t.created_by_id = ${user.id}::uuid`
  const [
    request,
    clearance,
    material,
    review,
    fact,
    stat,
    statReturned,
    moved,
    overdue,
  ] = await Promise.all([
    mine('request', eq(bookings.status, 'sent')),
    // Разрешает директор, поэтому ему и admin — по всем клиентам, менеджеру —
    // по его.
    ask('clearance', () =>
      blockedRows(and(pricedBookings(user, RIGHT.clearance), soon), today),
    ),
    mine('material', and(soon, sql`${materialNow} in ('none', 'returned')`)),
    mine('review', and(soon, sql`${materialNow} = 'pending'`)),
    mine('fact', and(sql`${planned} <= now()`, isNull(bookingFacts.bookingId))),
    // Менеджер свои показы проверить не вправе, поэтому директору и admin это
    // дело по всем клиентам, а не только по своим.
    ask('stat', async () =>
      rowsOf(
        and(
          pricedBookings(user, RIGHT.stat),
          statIs('pending', sql`(${author}) is not true`),
        ),
      ),
    ),
    // Исправляет тот, кто ведёт клиента, или тот, кто внёс; остальным
    // редакторам и менеджерам данных чужой возврат — не дело.
    ask('statReturned', async () =>
      rowsOf(
        and(
          pricedBookings(user, RIGHT.statReturned),
          or(
            statIs('returned', author),
            isLead(user.role)
              ? and(his(user, RIGHT.statReturned), statIs('returned'))
              : undefined,
          ),
        ),
      ),
    ),
    ask('moved', async () => movedRows(user)),
    ask('overdue', () => overdueRows(user, today)),
  ])

  const group = (
    kind: TaskKind,
    label: string,
    href: string | null,
    rows: { total: number | string }[],
    tasks: AttentionTask[],
  ): AttentionItem => ({
    kind,
    label,
    href,
    count: Number(rows[0]?.total ?? 0),
    tasks,
  })
  return [
    group(
      'request',
      'Новые заявки',
      '/orders?status=sent&month=all',
      request,
      request.map((r) => task(r)),
    ),
    group(
      'clearance',
      'Нет допуска — сегодня и 3 дня вперёд',
      '/today',
      clearance,
      clearance.map(({ reasons, ...r }) => task(r, reasons)),
    ),
    group(
      'material',
      'Нет материала — сегодня и 3 дня вперёд',
      '/today',
      material,
      material.map((r) => {
        const deadline = deadlineAt(r)
        const passed = deadline <= now
        return task(
          r,
          [
            passed ? 'срок прошёл' : `срок ${formatMoment(deadline)}`,
            r.material === 'returned' &&
              MATERIAL_STATE.returned.label.toLowerCase(),
          ],
          passed,
        )
      }),
    ),
    group(
      'review',
      'Материалы ждут согласования',
      '/today',
      review,
      review.map((r) => task(r)),
    ),
    group(
      'fact',
      'Вышли, а факт не внесён',
      '/facts/list?month=all&verdict=waiting',
      fact,
      fact.map((r) => task(r, [], true)),
    ),
    group(
      'stat',
      'Показы ждут проверки',
      '/facts/list?month=all&stat=pending',
      stat,
      stat.map((r) => task(r)),
    ),
    group(
      'statReturned',
      'Показы вернули на исправление',
      '/facts/list?month=all&stat=returned',
      statReturned,
      statReturned.map((r) => task(r)),
    ),
    group(
      'moved',
      'Публикации перенесли',
      null,
      moved,
      moved.map(({ eventId, ...r }) => ({
        ...task(r, [
          r.fromDate && `было ${formatDay(r.fromDate)}, ${r.fromTime}`,
          `перенёс(ла) ${r.by}`,
          r.reason,
        ]),
        id: eventId,
      })),
    ),
    group(
      'overdue',
      'Просрочена оплата',
      '/orders/finance',
      overdue,
      overdue.map((r) => ({
        id: r.id,
        href: `/orders/finance/${r.id}`,
        title: `${r.client} · договор № ${r.number}`,
        note: `${formatSum(r.due)} · просрочка ${r.days} дн.`,
        late: true,
      })),
    ),
  ].filter((item) => can(user, RIGHT[item.kind]))
}
