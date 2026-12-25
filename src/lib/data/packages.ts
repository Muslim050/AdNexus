import 'server-only'
import { cache } from 'react'
import { asc, eq, isNotNull } from 'drizzle-orm'
import { getDb } from '@/db'
import { packageItems, packages, prices } from '@/db/schema'
import { requireRole } from '@/lib/auth'
import { STAFF } from '@/lib/roles'
import { listFormats } from './formats'

/** Цены одного пакета в порядке внесения — его ждёт `priceOn`. */
export async function packagePrices(packageId: string) {
  await requireRole(STAFF)
  return getDb()
    .select({ price: prices.price, validFrom: prices.validFrom })
    .from(prices)
    .where(eq(prices.packageId, packageId))
    .orderBy(asc(prices.validFrom), asc(prices.seq))
}

/** Пакеты с составом и ценами — для справочника. Один запрос на рендер. */
export const listPackages = cache(async () => {
  await requireRole(STAFF)
  const db = getDb()
  const [rows, items, priced, formats] = await Promise.all([
    db
      .select()
      .from(packages)
      .orderBy(asc(packages.position), asc(packages.name)),
    db
      .select()
      .from(packageItems)
      .orderBy(asc(packageItems.position), asc(packageItems.id)),
    db
      .select({
        packageId: prices.packageId,
        price: prices.price,
        validFrom: prices.validFrom,
      })
      .from(prices)
      .where(isNotNull(prices.packageId))
      .orderBy(asc(prices.validFrom), asc(prices.seq)),
    listFormats(),
  ])
  const formatById = new Map(formats.map((f) => [f.id, f]))
  return rows.map((pkg) => ({
    ...pkg,
    prices: priced
      .filter((p) => p.packageId === pkg.id)
      .map(({ price, validFrom }) => ({ price, validFrom })),
    items: items.flatMap((i) => {
      const format = i.packageId === pkg.id && formatById.get(i.formatId)
      return format
        ? [{ id: i.id, quantity: i.quantity, note: i.note, format }]
        : []
    }),
  }))
})

export type PackageRow = Awaited<ReturnType<typeof listPackages>>[number]
