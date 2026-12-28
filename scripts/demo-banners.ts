/**
 * Вымышленные места баннеров с ёмкостью на январь–март 2027 — для показа.
 * Настоящих мест и прогнозов заказчик не давал: источник помечен «ДЕМО».
 *
 *   npm run db:demo-banners   добавить места, которых ещё нет
 *
 * Место узнаём по названию и устройству. Уже заведённое не трогаем вовсе — ни
 * продуктов, ни ёмкости: повторный запуск не плодит дублей и не затирает
 * правки в «Справочнике».
 */
import { fileURLToPath } from 'node:url'
import { and, inArray, isNotNull } from 'drizzle-orm'
import { getDb } from '../src/db'
import {
  BANNER_POOL_INDEX,
  bannerCapacity,
  bannerPoolFormats,
  bannerPools,
  placementFormats,
} from '../src/db/schema'
import { daysIn, poolName, type BannerDevice } from '../src/lib/banners'
import { isUniqueViolation } from '../src/lib/forms'
import { todayTashkent } from '../src/lib/week'

const SOURCE = 'ДЕМО: вымышленный прогноз'
const AUTHOR = 'ДЕМО'

const MONTHS = [
  { startDate: '2027-01-01', endDate: '2027-01-31' },
  { startDate: '2027-02-01', endDate: '2027-02-28' },
  { startDate: '2027-03-01', endDate: '2027-03-31' },
]

interface Place {
  place: string
  /** Коды продуктов прайса. */
  skus: string[]
  /** Доля видимых и показов в день. */
  devices: Record<BannerDevice, { viewability: number; perDay: number }>
}

const PLACES: Place[] = [
  {
    place: 'Главная, верх',
    skus: ['D27-004', 'D27-005'],
    devices: {
      mobile: { viewability: 70, perDay: 100_000 },
      desktop: { viewability: 80, perDay: 30_000 },
    },
  },
  {
    place: 'Статья, середина',
    skus: ['D27-004', 'D27-005', 'D27-006'],
    devices: {
      mobile: { viewability: 60, perDay: 150_000 },
      desktop: { viewability: 65, perDay: 40_000 },
    },
  },
  {
    place: 'Полный экран',
    skus: ['D27-007'],
    devices: {
      mobile: { viewability: 100, perDay: 50_000 },
      desktop: { viewability: 100, perDay: 15_000 },
    },
  },
]

export async function loadDemoBanners() {
  const db = getDb()
  const skus = [...new Set(PLACES.flatMap((p) => p.skus))]
  const [formats, existing] = await Promise.all([
    db
      .select({ id: placementFormats.id, sku: placementFormats.sku })
      .from(placementFormats)
      .where(
        and(
          inArray(placementFormats.sku, skus),
          isNotNull(placementFormats.banner),
        ),
      ),
    db
      .select({ place: bannerPools.place, device: bannerPools.device })
      .from(bannerPools),
  ])
  const formatId = new Map(formats.map((f) => [f.sku, f.id]))
  const absent = skus.filter((sku) => !formatId.has(sku))
  if (absent.length) {
    throw new Error(
      `В справочнике нет баннеров ${absent.join(', ')} — сначала npm run db:catalog`,
    )
  }

  const known = new Set(existing.map(poolName))
  const pools = PLACES.flatMap(({ place, skus, devices }) =>
    (['mobile', 'desktop'] as const).map((device) => ({
      place,
      device,
      skus,
      ...devices[device],
    })),
  )
  let added = 0
  for (const [i, { skus, perDay, ...pool }] of pools.entries()) {
    if (known.has(poolName(pool))) continue
    const id = crypto.randomUUID()
    try {
      // Вместе: место без ёмкости при повторном запуске осталось бы без неё.
      await db.batch([
        db
          .insert(bannerPools)
          .values({ ...pool, id, position: i + 1, updatedBy: AUTHOR }),
        db
          .insert(bannerPoolFormats)
          .values(
            skus.map((sku) => ({ poolId: id, formatId: formatId.get(sku)! })),
          ),
        db.insert(bannerCapacity).values(
          MONTHS.map((month) => ({
            ...month,
            poolId: id,
            impressions: perDay * daysIn(month.startDate, month.endDate),
            measuredOn: todayTashkent(),
            source: SOURCE,
            createdBy: AUTHOR,
          })),
        ),
      ])
      added++
    } catch (err) {
      // Завели, пока шёл запуск.
      if (!isUniqueViolation(err, BANNER_POOL_INDEX)) throw err
    }
  }
  return { added, total: pools.length }
}

// Тест берёт отсюда функцию, а не запускает скрипт.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  loadDemoBanners().then(
    ({ added, total }) => {
      console.log(
        `Места баннеров — добавлено: ${added}, уже было: ${total - added}`,
      )
      process.exit()
    },
    (e) => {
      console.error(e)
      process.exit(1)
    },
  )
}
