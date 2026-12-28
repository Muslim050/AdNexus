import 'server-only'
import { cache } from 'react'
import { asc, count, eq, isNotNull, sql, type SQL } from 'drizzle-orm'
import { getDb } from '@/db'
import { bookings, placementFormats, prices } from '@/db/schema'
import { requireRight } from '@/lib/auth'
import { can } from '@/lib/roles'

export type PlacementFormat = typeof placementFormats.$inferSelect

/**
 * Первый запрос батча: держит строку формата до конца транзакции, как
 * `lockBooking`. Бронь берёт `share` — брони друг друга не ждут, а смена
 * канала (`update`) и бронь идут по очереди.
 */
export const lockFormat = (id: string, strength: 'share' | 'update') =>
  getDb()
    .select({ id: placementFormats.id })
    .from(placementFormats)
    .where(eq(placementFormats.id, id))
    .for(strength)

/** Баннеры этого формата стоят на местах: их показы уже посчитаны. */
export const bannerSold = (formatId: SQL) =>
  sql<boolean>`exists (select 1 from order_services s where s.format_id = ${formatId} and s.pool_id is not null)`

/** Цены одного формата в порядке внесения — его ждёт `priceOn`. */
export async function formatPrices(formatId: string) {
  await requireRight('money.read')
  return getDb()
    .select({ price: prices.price, validFrom: prices.validFrom })
    .from(prices)
    .where(eq(prices.formatId, formatId))
    .orderBy(asc(prices.validFrom), asc(prices.seq))
}

type FormatPrice = Pick<
  typeof prices.$inferSelect,
  'price' | 'validFrom' | 'createdBy'
>

/** Весь прайс форматов сразу, по форматам. */
const priceList = cache(async () => {
  await requireRight('money.read')
  const rows = await getDb()
    .select({
      formatId: prices.formatId,
      price: prices.price,
      validFrom: prices.validFrom,
      createdBy: prices.createdBy,
    })
    .from(prices)
    // Цены пакетов — в data/packages: их видят только сотрудники.
    .where(isNotNull(prices.formatId))
    .orderBy(asc(prices.validFrom), asc(prices.seq))
  const byFormat = new Map<string, FormatPrice[]>()
  for (const { formatId, ...row } of rows) {
    if (!formatId) continue
    byFormat.set(formatId, [...(byFormat.get(formatId) ?? []), row])
  }
  return byFormat
})

/** Форматы со счётчиком броней — для справочника. Один запрос на рендер. */
export const listFormats = cache(async () => {
  await requireRight('catalog.read')
  const [rows, priced] = await Promise.all([
    getDb()
      .select({
        format: placementFormats,
        bookings: count(bookings.id),
        bannerSold: bannerSold(sql`placement_formats.id`),
      })
      .from(placementFormats)
      .leftJoin(bookings, eq(bookings.formatId, placementFormats.id))
      .groupBy(placementFormats.id)
      .orderBy(asc(placementFormats.position), asc(placementFormats.name)),
    priceList(),
  ])
  return rows.map((r) => ({
    ...r.format,
    bookingsCount: r.bookings,
    bannerSold: r.bannerSold,
    prices: priced.get(r.format.id) ?? [],
  }))
})

export type FormatRow = Awaited<ReturnType<typeof listFormats>>[number]

/** Форматы для календаря и формы брони. Услуг здесь нет: у них нет слота. */
export async function formatOptions() {
  const user = await requireRight('bookings.read')
  // Редактору цены не нужны и не отдаются.
  const pricing = can(user, 'money.read')
  const [rows, priced] = await Promise.all([
    getDb()
      .select({
        id: placementFormats.id,
        name: placementFormats.name,
        category: placementFormats.category,
        channel: placementFormats.channel,
        kind: placementFormats.kind,
        slotsPerUnit: placementFormats.slotsPerUnit,
        packageOnly: placementFormats.packageOnly,
        color: placementFormats.color,
        isActive: placementFormats.isActive,
        impressions: placementFormats.impressions,
        pricePerImpression: placementFormats.pricePerImpression,
      })
      .from(placementFormats)
      .where(eq(placementFormats.kind, 'slot'))
      .orderBy(asc(placementFormats.position), asc(placementFormats.name)),
    pricing ? priceList() : new Map<string, FormatPrice[]>(),
  ])
  // Кто внёс цену — внутреннее, рекламодателю не отдаём.
  return rows.map((f) => ({
    ...f,
    pricePerImpression: pricing ? f.pricePerImpression : '0',
    prices: (priced.get(f.id) ?? []).map(({ price, validFrom }) => ({
      price,
      validFrom,
    })),
  }))
}

export type FormatOption = Awaited<ReturnType<typeof formatOptions>>[number]
