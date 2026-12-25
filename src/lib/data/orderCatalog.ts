import 'server-only'
import { requireRole } from '@/lib/auth'
import type { OrderFormat, OrderPackage } from '@/lib/orders'
import { EDITORS } from '@/lib/roles'
import { listFormats, type FormatRow } from './formats'
import { listPackages } from './packages'

/** Только то, что нужно заказу: превью и описания в форму не везём. */
const slim = (f: FormatRow): OrderFormat => ({
  id: f.id,
  name: f.name,
  category: f.category,
  unit: f.unit,
  color: f.color,
  channel: f.channel,
  kind: f.kind,
  slotsPerUnit: f.slotsPerUnit,
  minQuantity: f.minQuantity,
  packageOnly: f.packageOnly,
  isActive: f.isActive,
  impressions: f.impressions,
  pricePerImpression: f.pricePerImpression,
  prices: f.prices.map(({ price, validFrom }) => ({ price, validFrom })),
})

/**
 * Прайс для заказа: форматы, услуги и пакеты с составом. По нему форма
 * считает сумму, а действие — пересчитывает её заново.
 */
export async function orderCatalog(): Promise<{
  formats: OrderFormat[]
  packages: OrderPackage[]
}> {
  await requireRole(EDITORS)
  const [formats, packages] = await Promise.all([listFormats(), listPackages()])
  return {
    formats: formats.map(slim),
    packages: packages.map((p) => ({
      id: p.id,
      name: p.name,
      isActive: p.isActive,
      prices: p.prices,
      items: p.items.map((i) => ({
        format: slim(i.format),
        quantity: i.quantity,
        note: i.note,
      })),
    })),
  }
}

export type OrderCatalog = Awaited<ReturnType<typeof orderCatalog>>
