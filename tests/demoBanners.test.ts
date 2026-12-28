import assert from 'node:assert/strict'
import { it } from 'node:test'
import { asc, isNotNull } from 'drizzle-orm'
import { getDb } from '@/db'
import { bannerCapacity, placementFormats } from '@/db/schema'
import { poolTotals } from '@/lib/banners'
import { bannerFormats, listPools } from '@/lib/data/banners'
import { loadCatalog } from '../scripts/catalog-2027'
import { loadDemoBanners } from '../scripts/demo-banners'
import { as, person, setupStand, snapshot } from './db/stand'

let director: Awaited<ReturnType<typeof person>>
setupStand(async () => {
  director = await person('director')
})

it('без прайса места не заводит', async () => {
  const was = await snapshot()
  await assert.rejects(loadDemoBanners(), /нет баннеров D27-004, .*D27-007/)
  assert.deepEqual(await snapshot(), was)
})

it('прайс в новой базе сразу знает свои баннеры', async () => {
  await loadCatalog()
  const rows = await getDb()
    .select({
      sku: placementFormats.sku,
      banner: placementFormats.banner,
      unit: placementFormats.unit,
    })
    .from(placementFormats)
    .where(isNotNull(placementFormats.banner))
    .orderBy(asc(placementFormats.sku))
  assert.deepEqual(rows, [
    { sku: 'D27-004', banner: 'vcpm', unit: '1000 vCPM' },
    { sku: 'D27-005', banner: 'cpm', unit: '1000 CPM' },
    { sku: 'D27-006', banner: 'cpm', unit: '1000 CPM' },
    { sku: 'D27-007', banner: 'cpm', unit: '1000 CPM' },
  ])
})

it('шесть мест с ёмкостью на январь–март; второй запуск ничего не меняет', async () => {
  assert.deepEqual(await loadDemoBanners(), { added: 6, total: 6 })
  const pools = await as(director, listPools)
  const formats = await as(director, bannerFormats)
  assert.equal(pools.length, 6)
  for (const p of pools) {
    assert.ok(p.formatIds.length)
    assert.ok(p.formatIds.every((id) => formats.some((f) => f.id === id)))
    const totals = poolTotals(p, '2027-01-01', '2027-03-31')
    assert.deepEqual(totals.missing, [])
    assert.ok(totals.free > 0)
  }
  const sources = await getDb()
    .selectDistinct({ source: bannerCapacity.source })
    .from(bannerCapacity)
  assert.deepEqual(sources, [{ source: 'ДЕМО: вымышленный прогноз' }])

  const was = await snapshot()
  assert.deepEqual(await loadDemoBanners(), { added: 0, total: 6 })
  assert.deepEqual(await snapshot(), was)
})
