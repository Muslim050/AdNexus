import 'server-only'
import { and, asc, gte, isNotNull, lte, sql } from 'drizzle-orm'
import { getDb } from '@/db'
import {
  advertisers,
  bookings,
  channelBlocks,
  channelRules,
  placementFormats,
} from '@/db/schema'
import { requireRole } from '@/lib/auth'
import type { ChannelIssue } from '@/lib/channels'
import { hasPgCode } from '@/lib/forms'
import { ROLES, STAFF } from '@/lib/roles'
import { todayTashkent } from '@/lib/week'

/** Публикация, которую ставят или переносят. Канал — из её формата. */
export interface Placed {
  /** По нему нарушение возвращается к своей строке формы. */
  key: string
  id: string
  formatId: string
  date: string
  time: string
  /** Где бронь стояла: что не сдвинули, правилами не проверяется. */
  from?: { channel: string | null; date: string; time: string }
  /** Лимит и интервал превышают осознанно, с причиной. */
  allowed?: boolean
}

/**
 * Нарушения правил каналов. Публикации одного заказа считаются вместе; то, что
 * записано под их id, — нет, поэтому запрос одинаково отвечает до записи и
 * сразу после неё. Занятую минуту не разбираем: на неё ответит уникальный
 * индекс.
 */
const issuesOf = (placed: Placed[]) => sql`
  with placed as materialized (
    select p.*, f.channel, p.date + p.time::time as at,
      (p.from_channel is distinct from f.channel or p.from_date is distinct from p.date) as new_day,
      p.from_time is distinct from p.time as new_time
    from json_to_recordset(${JSON.stringify(
      placed.map((p) => ({
        key: p.key,
        id: p.id,
        format_id: p.formatId,
        date: p.date,
        time: p.time,
        from_channel: p.from?.channel ?? null,
        from_date: p.from?.date ?? null,
        from_time: p.from?.time ?? null,
        allowed: !!p.allowed,
      })),
    )}::json) as p(
      key text, id uuid, format_id uuid, date date, time text,
      from_channel text, from_date date, from_time text, allowed boolean
    )
    join placement_formats f on f.id = p.format_id
    where f.channel is not null
  ), taken as (
    select b.id, b.channel, b.date, b.time, b.date + b.time::time as at
    from bookings b
    where b.channel in (select channel from placed)
      and b.id not in (select id from placed)
      and b.date between (select min(date) from placed) - 1 and (select max(date) from placed) + 1
    union all
    select id, channel, date, time, at from placed
  )
  select p.key, p.channel, p.allowed,
    d.n as day_count, r.daily_limit,
    coalesce(p.new_day and d.n > r.daily_limit, false) as over_limit,
    g.minutes as gap, g.date::text as gap_date, g.time as gap_time, r.min_interval,
    coalesce(g.minutes < r.min_interval, false) as too_close,
    b.start_date::text as block_start, b.end_date::text as block_end, b.reason as block_reason
  from placed p
  left join channel_rules r on r.channel = p.channel
  cross join lateral (
    select count(*)::int as n from taken t where t.channel = p.channel and t.date = p.date
  ) d
  left join lateral (
    select t.date, t.time, (abs(extract(epoch from t.at - p.at)) / 60)::int as minutes
    from taken t where t.channel = p.channel and t.id <> p.id
    order by 3, t.at limit 1
  ) g on true
  left join lateral (
    select c.* from channel_blocks c
    where c.channel = p.channel and p.date between c.start_date and c.end_date
    order by c.start_date limit 1
  ) b on true
  where (p.new_day or p.new_time) and g.minutes is distinct from 0
    and (b.id is not null or (p.new_day and d.n > r.daily_limit) or g.minutes < r.min_interval)`

/** Что нарушат эти публикации — по ключам. */
export async function channelIssues(
  placed: Placed[],
): Promise<Map<string, ChannelIssue>> {
  if (!placed.length) return new Map()
  const { rows } = await getDb().execute<{
    key: string
    channel: string
    day_count: number
    daily_limit: number
    over_limit: boolean
    gap: number
    gap_date: string
    gap_time: string
    min_interval: number
    too_close: boolean
    block_start: string | null
    block_end: string
    block_reason: string
  }>(issuesOf(placed))
  return new Map(
    rows.map((r) => [
      r.key,
      {
        channel: r.channel,
        limit: r.over_limit
          ? { count: Number(r.day_count), max: Number(r.daily_limit) }
          : null,
        gap: r.too_close
          ? {
              minutes: Number(r.gap),
              min: Number(r.min_interval),
              date: r.gap_date,
              time: r.gap_time,
            }
          : null,
        block: r.block_start
          ? {
              startDate: r.block_start,
              endDate: r.block_end,
              reason: r.block_reason,
            }
          : null,
      },
    ]),
  )
}

const lockKey = sql`hashtextextended('channel:' || c.channel, 0)`

/**
 * Очередь на каналы этих форматов до конца транзакции: иначе две брони сразу
 * увидели бы по одному свободному месту. Ставить сразу после `lockFormat`,
 * раньше договора и броней. Каналы — по алфавиту: встречные заказы не запрут
 * друг друга.
 */
export const lockChannels = (formatIds: string[]) =>
  getDb().execute(sql`
    select pg_advisory_xact_lock(${lockKey}) from (
      select distinct f.channel from placement_formats f
      where f.channel is not null and f.id in (${sql.join(
        formatIds.map((id) => sql`${id}::uuid`),
        sql`, `,
      )})
      order by f.channel
    ) c`)

/** Та же очередь — для блокировки дат. */
export const lockChannel = (channel: string) =>
  getDb().execute(
    sql`select pg_advisory_xact_lock(${lockKey}) from (select ${channel}::text as channel) c`,
  )

/**
 * Последний запрос батча: правила могли нарушить, пока мы проверяли. Батч не
 * умеет ветвиться, поэтому нарушение отменяет его делением на ноль — ловит
 * `isRuleBroken`.
 */
export const keepsRules = (placed: Placed[]) =>
  getDb().execute(sql`
    select 1 / (case when exists (
      select 1 from (${issuesOf(placed)}) x
      where x.block_start is not null or not x.allowed
    ) then 0 else 1 end) as ok`)

export const isRuleBroken = (err: unknown) => hasPgCode(err, '22012')

export const RULES_CHANGED =
  'Занятость канала только что изменилась. Отправьте форму ещё раз'

/* ------------------------------- справочник ------------------------------- */

/** Каналы форматов и те, у которых остались правила. */
export async function listChannels() {
  await requireRole(STAFF)
  const db = getDb()
  const today = todayTashkent()
  const [formats, rules, blocks, booked] = await Promise.all([
    db
      .select({
        channel: placementFormats.channel,
        name: placementFormats.name,
      })
      .from(placementFormats)
      .where(isNotNull(placementFormats.channel))
      .orderBy(asc(placementFormats.position)),
    db.select().from(channelRules),
    db
      .select()
      .from(channelBlocks)
      .where(gte(channelBlocks.endDate, today))
      .orderBy(asc(channelBlocks.startDate)),
    // Принятое до блокировки остаётся в силе: показываем, что решить.
    db
      .select({
        blockId: channelBlocks.id,
        id: bookings.id,
        date: bookings.date,
        time: bookings.time,
        advertiserName: advertisers.name,
      })
      .from(channelBlocks)
      .innerJoin(
        bookings,
        and(
          sql`${bookings.channel} = ${channelBlocks.channel}`,
          gte(bookings.date, today),
          gte(bookings.date, channelBlocks.startDate),
          lte(bookings.date, channelBlocks.endDate),
        ),
      )
      .leftJoin(advertisers, sql`${advertisers.id} = ${bookings.advertiserId}`)
      .orderBy(asc(bookings.date), asc(bookings.time)),
  ])
  const names = [
    ...new Set([
      ...formats.map((f) => f.channel!),
      ...rules.map((r) => r.channel),
      ...blocks.map((b) => b.channel),
    ]),
  ]
  return names.map((channel) => {
    const rule = rules.find((r) => r.channel === channel)
    return {
      channel,
      formats: formats
        .filter((f) => f.channel === channel)
        .map(({ name }) => ({ name })),
      dailyLimit: rule?.dailyLimit ?? null,
      minInterval: rule?.minInterval ?? null,
      blocks: blocks
        .filter((b) => b.channel === channel)
        .map(({ id, startDate, endDate, reason, createdBy }) => ({
          id,
          startDate,
          endDate,
          reason,
          createdBy,
          booked: booked
            .filter((b) => b.blockId === id)
            .map((b) => ({
              id: b.id,
              date: b.date,
              time: b.time,
              advertiserName: b.advertiserName,
            })),
        })),
    }
  })
}

export type ChannelRow = Awaited<ReturnType<typeof listChannels>>[number]

/** Что закрыто на днях календаря. Клиенту — без причины. */
export async function blocksBetween(from: string, to: string) {
  const user = await requireRole(ROLES)
  const rows = await getDb()
    .select({
      id: channelBlocks.id,
      channel: channelBlocks.channel,
      startDate: channelBlocks.startDate,
      endDate: channelBlocks.endDate,
      reason: channelBlocks.reason,
    })
    .from(channelBlocks)
    .where(
      and(lte(channelBlocks.startDate, to), gte(channelBlocks.endDate, from)),
    )
    .orderBy(asc(channelBlocks.startDate), asc(channelBlocks.channel))
  return user.role === 'advertiser'
    ? rows.map((r) => ({ ...r, reason: '' }))
    : rows
}

export type CalendarBlock = Awaited<ReturnType<typeof blocksBetween>>[number]
