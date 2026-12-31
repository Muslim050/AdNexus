import 'server-only'
import { desc, inArray, sql, type SQL } from 'drizzle-orm'
import { getDb } from '@/db'
import { factStats } from '@/db/schema'
import type { StatMark } from '@/lib/stats'

/** Последняя версия показов — для запросов, где есть `bookings`. */
export const statNow = sql<StatMark | null>`(
  select json_build_object(
    'id', t.id, 'version', t.version, 'value', t.value, 'status', t.status)
  from fact_stats t where t.booking_id = bookings.id
  order by t.version desc limit 1)`

/**
 * Скриншот факта можно показать клиенту: показов нет или они проверены. То же
 * для прочитанной строки — `clientFact` в lib/stats.ts.
 */
export const proofOpen = sql`(booking_facts.impressions is null
  or exists (select 1 from fact_stats t
    where t.booking_id = booking_facts.booking_id and t.status = 'approved'
      and t.value = booking_facts.impressions
      and not exists (select 1 from fact_stats newer
        where newer.booking_id = t.booking_id and newer.version > t.version)))`

export const statsOf = (bookingIds: string[]) =>
  getDb()
    .select()
    .from(factStats)
    .where(inArray(factStats.bookingId, bookingIds))
    .orderBy(desc(factStats.version))

/**
 * Новая версия показов, если есть что проверять заново: другие число, дата
 * замера, источник или скриншот, прежнюю версию вернули или факт вносят
 * впервые. Стоит под замком брони и до записи факта: сравнивает с прежним.
 */
export const addStat = (s: {
  bookingId: string
  /** null — показы не внесены, версии нет. */
  value: number | null
  measuredOn: string | null
  source: string
  /** Путь скриншота; у прежнего факта — его же выражение. */
  proof: string | null | SQL
  /** Только к вышедшей публикации: факт могли убрать, пока форма открыта. */
  onlyPublished?: boolean
  user: { id: string; name: string }
}) =>
  getDb().execute<{ version: number }>(sql`
    insert into fact_stats
      (booking_id, version, value, measured_on, source, created_by, created_by_id)
    select b.id, coalesce(last.version, 0) + 1, ${s.value}::bigint,
      ${s.measuredOn}::date, ${s.source}, ${s.user.name}, ${s.user.id}::uuid
    from bookings b
    left join booking_facts f on f.booking_id = b.id
    left join lateral (
      select * from fact_stats t where t.booking_id = b.id
      order by t.version desc limit 1) last on true
    where b.id = ${s.bookingId}::uuid
      and ${s.value}::bigint is not null
      ${s.onlyPublished ? sql`and f.outcome = 'published'` : sql``}
      and (f.impressions is distinct from ${s.value}::bigint
        or last.value is distinct from ${s.value}::bigint
        or last.measured_on is distinct from ${s.measuredOn}::date
        or last.source is distinct from ${s.source}::text
        or last.status = 'returned'
        or f.screenshot->>'pathname' is distinct from (${s.proof})::text)
    returning version`)

/**
 * Показы те же, а скриншот у факта другой — проверяют заново. Для правки факта
 * без полей показов; стоит, как `addStat`, под замком и до записи факта.
 */
export const reproofStat = (s: {
  bookingId: string
  proof: string | null
  user: { id: string; name: string }
}) =>
  getDb().execute<{ version: number }>(sql`
    insert into fact_stats
      (booking_id, version, value, measured_on, source, created_by, created_by_id)
    select f.booking_id, last.version + 1, f.impressions, last.measured_on,
      last.source, ${s.user.name}, ${s.user.id}::uuid
    from booking_facts f
    join lateral (
      select * from fact_stats t where t.booking_id = f.booking_id
      order by t.version desc limit 1) last on true
    where f.booking_id = ${s.bookingId}::uuid and f.outcome = 'published'
      and f.impressions is not null
      and f.screenshot->>'pathname' is distinct from ${s.proof}::text
    returning version`)

/** Те же показы и скриншот, а у их версии нет ни даты замера, ни источника. */
export async function unsourced(
  bookingId: string,
  value: number,
  proof: string | null,
) {
  const { rows } = await getDb().execute(sql`
    select 1 from fact_stats t
    join booking_facts f on f.booking_id = t.booking_id
    where t.booking_id = ${bookingId}::uuid and t.value = ${value}::bigint
      and t.measured_on is null and t.source = '' and t.status <> 'returned'
      and f.impressions = t.value
      and f.screenshot->>'pathname' is not distinct from ${proof}::text
      and not exists (select 1 from fact_stats newer
        where newer.booking_id = t.booking_id and newer.version > t.version)`)
  return rows.length > 0
}
