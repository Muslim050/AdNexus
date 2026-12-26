import 'server-only'
import { desc, eq, inArray, sql, type SQL } from 'drizzle-orm'
import { getDb } from '@/db'
import { contracts, publicationPermits } from '@/db/schema'
import { clearanceOf, type Clearance } from '@/lib/clearance'
import { hasPgCode } from '@/lib/forms'
import { todayTashkent } from '@/lib/week'
import { charges, chargesAt, creditedSql } from './payments'

/**
 * Просроченные строки `which` (условие на `c`) на момент `at` — как «Просрочено» в
 * «Финансах».
 */
const lateRows = (which: SQL, at?: SQL) => sql`(
  select c.due from ${at ? chargesAt(at) : charges} c
  where ${which} and c.owed and c.due > 0
    and c.pay_by < (${at ?? sql`now()`} at time zone 'Asia/Tashkent')::date)`
const lateCharges = (contractId: SQL, at: SQL) =>
  lateRows(sql`c.contract_id = ${contractId}`, at)

/** Есть ли по договору просрочка прямо сейчас. */
export const hasOverdue = (contractId: SQL) =>
  sql`exists (select 1 from ${lateCharges(contractId, sql`now()`)} l)`

/** Просрочена ли сама публикация. */
export const isLate = (bookingId: string) =>
  sql<boolean>`exists (select 1 from ${lateRows(sql`c.booking_id = ${bookingId}::uuid`)} l)`

/**
 * Снимать нельзя: бронь просрочена сама или на ней есть деньги, а по договору —
 * долг. Снятие вернуло бы их в аванс, и ими закрыли бы просрочку.
 */
export const holdsDebt = (bookingId: string) =>
  sql<boolean>`(${isLate(bookingId)} or (
    exists (select 1 from payment_allocations a where a.booking_id = ${bookingId}::uuid)
    and ${hasOverdue(sql`(select z.contract_id from bookings z where z.id = ${bookingId}::uuid)`)}))`

/**
 * Запрос батча после блокировок: если среди строк `which` (условие на `c`) есть
 * просроченная или выполнено `also`, отменяет всё делением на ноль — ловит `isLateKept`. Для действий,
 * где условием в самой записи не обойтись.
 */
export const keepsLate = (which: SQL, also: SQL = sql`false`) =>
  getDb().execute(
    sql`select 1 / (case when exists (select 1 from ${lateRows(which)} l) or ${also} then 0 else 1 end) as ok`,
  )

export const isLateKept = (err: unknown) => hasPgCode(err, '22012')

/**
 * Допуск публикаций `which` (условие на `b`) на момент `at`: просрочка по
 * договору, предоплата и разрешение, действовавшие тогда. Один запрос для
 * экранов и для записи факта. Броней без договора в ответе нет.
 */
export const clearanceAt = (which: SQL, at: SQL) => sql`(
  with asked as materialized (
    select b.id, b.contract_id, b.date, b.order_item_id, k.prepay_percent, ${at} as at
    from bookings b
    join contracts k on k.id = b.contract_id
    where ${which}
  ), debts as (
    -- У публикаций впереди момент один на всех: долг договора считаем раз.
    select q.contract_id, q.at,
      coalesce((select sum(l.due) from ${lateCharges(sql`q.contract_id`, sql`q.at`)} l), 0) as late
    from (select distinct contract_id, at from asked) q
  ), checked as (
    select b.id as booking_id, d.late,
      coalesce(round(m.amount * b.prepay_percent / 100, 2), 0) as need,
      coalesce(m.paid, 0) as prepaid,
      (select max(r.until_date) from publication_permits r
        where r.contract_id = b.contract_id and r.until_date >= b.date
          -- Время выхода вносят до минуты, поэтому и выдачу сравниваем так же.
          and date_trunc('minute', r.created_at) <= b.at and (r.revoked_at is null or r.revoked_at > b.at)) as until
    from asked b
    join debts d on d.contract_id = b.contract_id and d.at = b.at
    left join order_items i on i.id = b.order_item_id
    -- В пакете доли бывают нулевыми, поэтому его предоплата — общая.
    cross join lateral (
      select sum(s.amount) as amount, sum(${creditedSql(sql`a.booking_id = s.id`, sql`b.at`)}) as paid
      from bookings s
      where b.prepay_percent > 0
        and (s.id = b.id or (i.package_id is not null and s.order_item_id = i.id))
    ) m
  )
  select c.*, (c.late = 0 or c.until is not null) and c.prepaid >= c.need as cleared
  from checked c
)`

/** Был ли допуск у публикации в момент выхода. Без договора проверять нечего. */
export const clearedAt = (bookingId: string, at: Date) =>
  sql<boolean>`coalesce((select x.cleared from ${clearanceAt(
    sql`b.id = ${bookingId}::uuid`,
    sql`${at.toISOString()}::timestamptz`,
  )} x), true)`

/**
 * Допуск публикаций, у которых ещё нет факта: сейчас, а если время выхода
 * прошло — на это время. С фактом ответ уже записан в нём самом.
 */
export async function clearancesOf(
  bookingIds: string[],
): Promise<Map<string, Clearance>> {
  if (!bookingIds.length) return new Map()
  const { rows } = await getDb().execute<{
    booking_id: string
    late: string
    need: string
    prepaid: string
    until: string | null
  }>(sql`
    select x.booking_id, x.late, x.need, x.prepaid, x.until::text as until
    from ${clearanceAt(
      sql`${inArray(sql`b.id`, bookingIds)}
        and not exists (select 1 from booking_facts f where f.booking_id = b.id)`,
      sql`least(now(), (b.date + b.time::time) at time zone 'Asia/Tashkent')`,
    )} x`)
  return new Map(
    rows.map((r) => [
      r.booking_id,
      clearanceOf({
        late: Number(r.late),
        need: Number(r.need),
        prepaid: Number(r.prepaid),
        until: r.until,
      }),
    ]),
  )
}

/**
 * Просрочка договора, предоплата и все разрешения, новые сверху. Доступ
 * проверяет `contractFinance`: клиенту этого не отдаём.
 */
export async function contractClearance(contractId: string) {
  const today = todayTashkent()
  const [{ rows }, unpaid, [terms], permits] = await Promise.all([
    getDb().execute<{ late: string }>(
      sql`select coalesce(sum(l.due), 0) as late from ${lateCharges(sql`${contractId}::uuid`, sql`now()`)} l`,
    ),
    getDb().execute<{ count: string }>(
      sql`select count(*) as count from ${clearanceAt(
        sql`b.contract_id = ${contractId}::uuid and b.date >= ${today}::date
          and not exists (select 1 from booking_facts f where f.booking_id = b.id)`,
        sql`now()`,
      )} x where x.prepaid < x.need`,
    ),
    getDb()
      .select({ prepayPercent: contracts.prepayPercent })
      .from(contracts)
      .where(eq(contracts.id, contractId)),
    getDb()
      .select()
      .from(publicationPermits)
      .where(eq(publicationPermits.contractId, contractId))
      .orderBy(desc(publicationPermits.createdAt), desc(publicationPermits.id)),
  ])
  return {
    late: Number(rows[0].late),
    /** Публикаций впереди, за которые предоплата не зачтена. */
    unpaid: Number(unpaid.rows[0].count),
    prepayPercent: terms?.prepayPercent ?? '0',
    permits: permits.map((p) => ({
      id: p.id,
      untilDate: p.untilDate,
      reason: p.reason,
      createdBy: p.createdBy,
      createdAt: p.createdAt.toISOString(),
      revokedBy: p.revokedBy,
      revokedAt: p.revokedAt?.toISOString() ?? null,
      /** Отозвано не само по себе, а новым разрешением — в одной транзакции. */
      replaced: permits.some(
        (next) => next.createdAt.getTime() === p.revokedAt?.getTime(),
      ),
      active: !p.revokedAt && p.untilDate >= today,
    })),
  }
}

export type ContractClearance = Awaited<ReturnType<typeof contractClearance>>
export type Permit = ContractClearance['permits'][number]
