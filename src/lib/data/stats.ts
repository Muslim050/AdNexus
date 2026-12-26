import 'server-only'
import { desc, inArray, sql } from 'drizzle-orm'
import { getDb } from '@/db'
import { factStats } from '@/db/schema'
import type { StatMark } from '@/lib/stats'

/** Последняя версия показов — для запросов, где есть `bookings`. */
export const statNow = sql<StatMark | null>`(
  select json_build_object(
    'id', t.id, 'version', t.version, 'value', t.value, 'status', t.status)
  from fact_stats t where t.booking_id = bookings.id
  order by t.version desc limit 1)`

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
  /** Путь скриншота. */
  proof: string | null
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
      and (f.impressions is distinct from ${s.value}::bigint
        or last.value is distinct from ${s.value}::bigint
        or last.measured_on is distinct from ${s.measuredOn}::date
        or last.source is distinct from ${s.source}::text
        or last.status = 'returned'
        or f.screenshot->>'pathname' is distinct from ${s.proof}::text)
    returning version`)
