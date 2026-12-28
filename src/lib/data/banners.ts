import 'server-only'
import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lte,
  sql,
} from 'drizzle-orm'
import { getDb } from '@/db'
import {
  advertisers,
  bannerCapacity,
  bannerFacts,
  bannerPoolFormats,
  bannerPools,
  orderItems,
  orderServices,
  orders,
  placementFormats,
} from '@/db/schema'
import { requireRight } from '@/lib/auth'
import { toPeriods, type BannerIssue, type BannerMeasure } from '@/lib/banners'
import { ownContract, visibleOrders } from './clientScope'

/** Показы баннера, которые ставят на место. */
export interface PlannedBanner {
  /** По нему отказ возвращается к своей строке формы. */
  key: string
  /** Id услуги: записанное под ним дважды не считаем. */
  id: string
  formatId: string
  poolId: string
  startDate: string
  endDate: string
  /** Сколько обычных показов займёт. */
  load: number
  /** Доля видимых, по которой это посчитано. */
  viewability: number
}

/**
 * Каким баннерам не хватает места. Баннеры одного заказа считаются вместе; то,
 * что записано под их id, — нет, поэтому запрос одинаково отвечает до записи и
 * сразу после неё. Показы делим поровну по дням, решает самый занятый день —
 * как `freeOn` в lib/banners.
 */
const issuesOf = (planned: PlannedBanner[]) => sql`
  with planned as materialized (
    select * from json_to_recordset(${JSON.stringify(
      planned.map((p) => ({
        key: p.key,
        id: p.id,
        format_id: p.formatId,
        pool_id: p.poolId,
        start_date: p.startDate,
        due_date: p.endDate,
        pool_load: p.load,
        viewability: p.viewability,
      })),
    )}::json) as p(
      key text, id uuid, format_id uuid, pool_id uuid,
      start_date date, due_date date, pool_load bigint, viewability integer
    )
  ), sold as (
    select s.id, s.pool_id, s.start_date, s.due_date, s.pool_load
    from order_services s
    where s.pool_id in (select pool_id from planned)
      and s.id not in (select id from planned)
    union all
    select id, pool_id, start_date, due_date, pool_load from planned
  )
  select * from (
    select p.key, p.pool_load,
      not exists (
        select 1 from banner_pools b
        join banner_pool_formats f on f.pool_id = b.id and f.format_id = p.format_id
        where b.id = p.pool_id and b.is_active and b.viewability = p.viewability
      ) as gone,
      u.missing,
      greatest(0, floor(u.least * (p.due_date - p.start_date + 1) + 0.001)) as free
    from planned p
    cross join lateral (
      select
        coalesce(json_agg(d.day::date::text order by d.day) filter (where c.per_day is null), '[]') as missing,
        min(c.per_day - s.per_day) as least
      from generate_series(p.start_date, p.due_date, interval '1 day') d(day)
      cross join lateral (
        select sum(c.impressions::numeric / (c.end_date - c.start_date + 1)) as per_day
        from banner_capacity c
        where c.pool_id = p.pool_id and c.voided_at is null
          and d.day::date between c.start_date and c.end_date
      ) c
      cross join lateral (
        select coalesce(sum(s.pool_load::numeric / (s.due_date - s.start_date + 1)), 0) as per_day
        from sold s
        where s.pool_id = p.pool_id and s.id <> p.id
          and d.day::date between s.start_date and s.due_date
      ) s
    ) u
  ) x
  where x.gone or json_array_length(x.missing) > 0 or x.pool_load > x.free`

/** Почему эти баннеры не записать — по ключам. */
export async function bannerIssues(
  planned: PlannedBanner[],
): Promise<Map<string, BannerIssue>> {
  if (!planned.length) return new Map()
  const { rows } = await getDb().execute<{
    key: string
    gone: boolean
    missing: string[]
    free: string | null
  }>(issuesOf(planned))
  return new Map(
    rows.map((r) => [
      r.key,
      {
        gone: r.gone,
        missing: toPeriods(r.missing),
        free: Number(r.free ?? 0),
      },
    ]),
  )
}

/**
 * Очередь на места до конца транзакции: иначе два заказа сразу увидели бы один
 * и тот же остаток. Ставить после `lockChannels`, раньше договора и броней.
 * Места — по id: встречные заказы не запрут друг друга.
 */
export const lockPools = (poolIds: string[]) =>
  getDb().execute(sql`
    select pg_advisory_xact_lock(hashtextextended('banner:' || p.id, 0)) from (
      select distinct x.id from json_array_elements_text(${JSON.stringify(poolIds)}::json) x(id)
      order by x.id
    ) p`)

/**
 * Последний запрос батча: остаток могли занять, пока мы проверяли. Батч не
 * умеет ветвиться, поэтому нехватка отменяет его делением на ноль — ловит
 * `isRuleBroken`.
 */
export const keepsCapacity = (planned: PlannedBanner[]) =>
  getDb().execute(sql`
    select 1 / (case when exists (select 1 from (${issuesOf(planned)}) i) then 0 else 1 end) as ok`)

/** Чем считали показы продукта, когда собирали заказ; null — не баннер. */
export interface Measured {
  id: string
  banner: BannerMeasure | null
}

/**
 * Продукты считаются так же, как при проверке: по старому счёту занятое место
 * посчитано неверно, а `keepsCapacity` этого не видит. Ставить после
 * `lockFormat` всех этих продуктов: дальше счёт не сменят до конца транзакции.
 */
export const keepsMeasures = (formats: Measured[]) =>
  getDb().execute(sql`
    select 1 / (case when exists (
      select 1
      from json_to_recordset(${JSON.stringify(formats)}::json) as p(id uuid, banner text)
      left join placement_formats f on f.id = p.id
      where f.banner is distinct from p.banner
    ) then 0 else 1 end) as ok`)

/** Продукты, которые считают уже иначе, — чтобы назвать причину отказа. */
export async function changedMeasures(formats: Measured[]) {
  if (!formats.length) return new Set<string>()
  const rows = await getDb()
    .select({ id: placementFormats.id, banner: placementFormats.banner })
    .from(placementFormats)
    .where(
      inArray(
        placementFormats.id,
        formats.map((f) => f.id),
      ),
    )
  const now = new Map(rows.map((r) => [r.id, r.banner]))
  return new Set(
    formats.filter((f) => now.get(f.id) !== f.banner).map((f) => f.id),
  )
}

/**
 * Ёмкость `id` ещё действует. Ставить сразу после `lockPools`: иначе две
 * замены одной записи внесли бы две новые.
 */
export const keepsActive = (id: string, poolId: string) =>
  getDb().execute(sql`
    select 1 / (case when exists (
      select 1 from banner_capacity
      where id = ${id}::uuid and pool_id = ${poolId}::uuid and voided_at is null
    ) then 1 else 0 end) as ok`)

/**
 * Последний запрос батча: период записи `id` не задевает другие действующие
 * периоды места. Индекс ловит только точно такой же.
 */
export const keepsPeriods = (id: string) =>
  getDb().execute(sql`
    select 1 / (case when exists (
      select 1 from banner_capacity a
      join banner_capacity b on b.pool_id = a.pool_id and b.id <> a.id
        and b.start_date <= a.end_date and b.end_date >= a.start_date
      where a.id = ${id}::uuid and b.voided_at is null
    ) then 0 else 1 end) as ok`)

/** Продукты, которые считаются показами: их и ставят на места. */
export async function bannerFormats() {
  await requireRight('banners.read')
  return getDb()
    .select({
      id: placementFormats.id,
      name: placementFormats.name,
      isActive: placementFormats.isActive,
      banner: sql<BannerMeasure>`${placementFormats.banner}`,
    })
    .from(placementFormats)
    .where(isNotNull(placementFormats.banner))
    .orderBy(asc(placementFormats.position), asc(placementFormats.name))
}

export type BannerFormat = Awaited<ReturnType<typeof bannerFormats>>[number]

/**
 * Места с продуктами, действующей ёмкостью и проданным: по ним форма считает
 * остаток. Чьи это показы, не говорим.
 */
export async function listPools() {
  await requireRight('banners.read')
  const db = getDb()
  const [pools, formats, capacity, booked] = await Promise.all([
    db
      .select({
        id: bannerPools.id,
        place: bannerPools.place,
        device: bannerPools.device,
        viewability: bannerPools.viewability,
        isActive: bannerPools.isActive,
      })
      .from(bannerPools)
      .orderBy(
        asc(bannerPools.position),
        asc(bannerPools.place),
        sql`${bannerPools.device} = 'desktop'`,
      ),
    db.select().from(bannerPoolFormats),
    db
      .select({
        id: bannerCapacity.id,
        poolId: bannerCapacity.poolId,
        startDate: bannerCapacity.startDate,
        endDate: bannerCapacity.endDate,
        impressions: bannerCapacity.impressions,
        measuredOn: bannerCapacity.measuredOn,
        source: bannerCapacity.source,
        createdBy: bannerCapacity.createdBy,
      })
      .from(bannerCapacity)
      .where(isNull(bannerCapacity.voidedAt))
      .orderBy(asc(bannerCapacity.startDate)),
    db
      .select({
        poolId: sql<string>`${orderServices.poolId}`,
        startDate: sql<string>`${orderServices.startDate}::text`,
        endDate: orderServices.dueDate,
        load: sql<number>`${orderServices.poolLoad}`.mapWith(Number),
      })
      .from(orderServices)
      .where(isNotNull(orderServices.poolId)),
  ])
  const of = <T extends { poolId: string }>(rows: T[], id: string) =>
    rows.filter((r) => r.poolId === id)
  return pools.map((p) => ({
    ...p,
    formatIds: of(formats, p.id).map((f) => f.formatId),
    capacity: of(capacity, p.id),
    booked: of(booked, p.id),
  }))
}

export type PoolRow = Awaited<ReturnType<typeof listPools>>[number]

/* ---------------------------------- факт --------------------------------- */

/**
 * Показы по факту, новые версии сверху: действует первая. Число внутреннее —
 * спрашивать только для сотрудников.
 */
export async function factsOf(serviceIds: string[]) {
  if (!serviceIds.length) return new Map<string, BannerFactRow[]>()
  const rows = await getDb()
    .select({
      id: bannerFacts.id,
      serviceId: bannerFacts.serviceId,
      version: bannerFacts.version,
      impressions: bannerFacts.impressions,
      measuredOn: bannerFacts.measuredOn,
      source: bannerFacts.source,
      createdBy: bannerFacts.createdBy,
      createdAt: bannerFacts.createdAt,
    })
    .from(bannerFacts)
    .where(inArray(bannerFacts.serviceId, serviceIds))
    .orderBy(desc(bannerFacts.version))
  const found = new Map<string, BannerFactRow[]>()
  for (const { serviceId, createdAt, ...fact } of rows) {
    const own = found.get(serviceId) ?? []
    own.push({ ...fact, createdAt: createdAt.toISOString() })
    found.set(serviceId, own)
  }
  return found
}

export interface BannerFactRow {
  id: string
  version: number
  impressions: number
  measuredOn: string
  source: string
  createdBy: string
  createdAt: string
}

/**
 * Занятость мест за период: ёмкость, продажи и факт. Сумм нет ни у кого; заказ
 * называем только тому, кому он доступен.
 */
export async function bannerSales(from: string, to: string) {
  const user = await requireRight('banners.read')
  const db = getDb()
  const [pools, capacity, rows] = await Promise.all([
    db
      .select({
        id: bannerPools.id,
        place: bannerPools.place,
        device: bannerPools.device,
        isActive: bannerPools.isActive,
      })
      .from(bannerPools)
      .orderBy(
        asc(bannerPools.position),
        asc(bannerPools.place),
        sql`${bannerPools.device} = 'desktop'`,
      ),
    db
      .select({
        poolId: bannerCapacity.poolId,
        startDate: bannerCapacity.startDate,
        endDate: bannerCapacity.endDate,
        impressions: bannerCapacity.impressions,
      })
      .from(bannerCapacity)
      .where(
        and(
          isNull(bannerCapacity.voidedAt),
          lte(bannerCapacity.startDate, to),
          gte(bannerCapacity.endDate, from),
        ),
      ),
    db
      .select({
        id: orderServices.id,
        poolId: sql<string>`${orderServices.poolId}`,
        product: orderServices.name,
        measure: sql<BannerMeasure>`${placementFormats.banner}`,
        units: orderServices.quantity,
        startDate: sql<string>`${orderServices.startDate}::text`,
        endDate: orderServices.dueDate,
        load: sql<number>`${orderServices.poolLoad}`.mapWith(Number),
        client: advertisers.name,
        campaign: orders.campaignName,
        orderId: orders.id,
        orderNumber: orders.number,
        opens: sql<boolean>`${visibleOrders(user) ?? sql`true`}`,
        /** Вносит факт: редактор — любой, менеджер — своих клиентов. */
        canFact: sql<boolean>`${ownContract(orders.contractId, user, 'facts.write') ?? sql`true`}`,
      })
      .from(orderServices)
      .innerJoin(orderItems, eq(orderItems.id, orderServices.orderItemId))
      .innerJoin(orders, eq(orders.id, orderItems.orderId))
      .innerJoin(advertisers, eq(advertisers.id, orders.advertiserId))
      .innerJoin(
        placementFormats,
        eq(placementFormats.id, orderServices.formatId),
      )
      .where(
        and(
          isNotNull(orderServices.poolId),
          lte(orderServices.startDate, to),
          gte(orderServices.dueDate, from),
        ),
      )
      .orderBy(
        asc(orderServices.startDate),
        asc(orderServices.dueDate),
        asc(orderServices.id),
      ),
  ])
  const facts = await factsOf(rows.map((r) => r.id))
  const sales = rows.map(({ opens, orderId, orderNumber, ...r }) => ({
    ...r,
    order: opens ? { id: orderId, number: orderNumber } : null,
    facts: facts.get(r.id) ?? [],
  }))
  return (
    pools
      .map((p) => ({
        ...p,
        capacity: capacity.filter((c) => c.poolId === p.id),
        booked: sales.filter((s) => s.poolId === p.id),
      }))
      // Отключённое место показываем, пока на нём есть проданное.
      .filter((p) => p.isActive || p.booked.length > 0)
  )
}

export type BannerPlace = Awaited<ReturnType<typeof bannerSales>>[number]
export type BannerSale = BannerPlace['booked'][number]
