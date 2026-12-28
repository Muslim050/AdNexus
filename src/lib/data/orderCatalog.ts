import 'server-only'
import { requireRight } from '@/lib/auth'
import type { OrderCatalog, OrderFormat } from '@/lib/orders'
import { listPools } from './banners'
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
  banner: f.banner,
  slotsPerUnit: f.slotsPerUnit,
  minQuantity: f.minQuantity,
  packageOnly: f.packageOnly,
  isActive: f.isActive,
  impressions: f.impressions,
  pricePerImpression: f.pricePerImpression,
  prices: f.prices.map(({ price, validFrom }) => ({ price, validFrom })),
})

/**
 * Прайс для заказа: форматы, услуги, пакеты с составом и места баннеров. По
 * нему форма считает сумму и остаток показов, а действие — считает их заново.
 */
export async function orderCatalog(): Promise<OrderCatalog> {
  await requireRight('orders.write')
  const [formats, packages, pools] = await Promise.all([
    listFormats(),
    listPackages(),
    listPools(),
  ])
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
    pools: pools
      .filter((p) => p.isActive)
      .map(
        ({ id, place, device, viewability, formatIds, booked, capacity }) => ({
          id,
          place,
          device,
          viewability,
          formatIds,
          // Источник прогноза и кто его внёс форме не нужны.
          capacity: capacity.map(({ startDate, endDate, impressions }) => ({
            startDate,
            endDate,
            impressions,
          })),
          booked: booked.map(({ startDate, endDate, load }) => ({
            startDate,
            endDate,
            load,
          })),
        }),
      ),
  }
}
