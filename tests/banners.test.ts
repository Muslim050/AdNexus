import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { eq } from 'drizzle-orm'
import { getDb } from '@/db'
import {
  bannerCapacity,
  bannerPoolFormats,
  bannerPools,
  orderServices,
} from '@/db/schema'
import { freeOn } from '@/lib/banners'
import { isRuleBroken } from '@/lib/data/channels'
import {
  bannerIssues,
  keepsCapacity,
  listPools,
  lockPools,
  type PlannedBanner,
} from '@/lib/data/banners'
import {
  as,
  brand,
  during,
  forbidden,
  format,
  person,
  placed,
  service,
  setupStand,
} from './db/stand'

let manager: Awaited<ReturnType<typeof person>>
let item: { id: string; formatId: string }
setupStand(async () => {
  manager = await person('manager')
  const f = await format({ kind: 'service' })
  const plan = await placed(await brand(), manager, [service(f)])
  item = { id: plan.items[0].id, formatId: f.id }
})

const JAN = { startDate: '2027-01-01', endDate: '2027-01-31' }
const FEB = { startDate: '2027-02-01', endDate: '2027-02-28' }

let counter = 0
/** Место с одним продуктом и ёмкостью. */
async function pool(
  capacity: { startDate: string; endDate: string; impressions: number }[],
  values: Partial<typeof bannerPools.$inferInsert> = {},
) {
  const db = getDb()
  const [row] = await db
    .insert(bannerPools)
    .values({
      place: `Место ${++counter}`,
      device: 'mobile',
      updatedBy: 'тест',
      ...values,
    })
    .returning()
  await db
    .insert(bannerPoolFormats)
    .values({ poolId: row.id, formatId: item.formatId })
  if (capacity.length) {
    await db.insert(bannerCapacity).values(
      capacity.map((c) => ({
        ...c,
        poolId: row.id,
        measuredOn: '2026-12-28',
        source: 'тест',
        createdBy: 'тест',
      })),
    )
  }
  return row
}

type Pool = Awaited<ReturnType<typeof pool>>

const planned = (
  p: Pool,
  load: number,
  more: Partial<PlannedBanner> = {},
): PlannedBanner => ({
  key: '0',
  id: crypto.randomUUID(),
  formatId: item.formatId,
  poolId: p.id,
  viewability: p.viewability,
  ...JAN,
  load,
  ...more,
})

const row = (b: PlannedBanner) => ({
  id: b.id,
  orderItemId: item.id,
  formatId: b.formatId,
  name: 'Баннер',
  quantity: 1,
  startDate: b.startDate,
  dueDate: b.endDate,
  poolId: b.poolId,
  poolLoad: b.load,
})
const sell = (b: PlannedBanner) => getDb().insert(orderServices).values(row(b))

/** Как запишет заказ: очередь, услуга, проверка последней. */
const write = (b: PlannedBanner) =>
  getDb().batch([
    lockPools([b.poolId]),
    getDb().insert(orderServices).values(row(b)),
    keepsCapacity([b]),
  ])

const freeOf = async (b: PlannedBanner) =>
  (await bannerIssues([b])).get('0')?.free

describe('ёмкость места', () => {
  it('ровно остаток проходит, на показ больше — нет', async () => {
    const p = await pool([{ ...JAN, impressions: 1_000_000 }])
    await sell(planned(p, 400_000))
    assert.equal((await bannerIssues([planned(p, 600_000)])).size, 0)
    const over = planned(p, 600_001)
    assert.deepEqual(
      await bannerIssues([over]),
      new Map([['0', { gone: false, missing: [], free: 600_000 }]]),
    )
    await assert.rejects(write(over), isRuleBroken)
    await write(planned(p, 600_000))
  })

  it('баннеры одного заказа считаются вместе, записанное — один раз', async () => {
    const p = await pool([{ ...JAN, impressions: 1_000 }])
    const [a, b] = [planned(p, 600), planned(p, 600, { key: '1' })]
    assert.equal((await bannerIssues([a, b])).size, 2)
    assert.equal((await bannerIssues([a])).size, 0)
    await sell(a)
    assert.equal((await bannerIssues([a])).size, 0)
  })

  it('Mobile и Desktop друг друга не занимают', async () => {
    const mobile = await pool([{ ...JAN, impressions: 1_000 }])
    const desktop = await pool([{ ...JAN, impressions: 1_000 }], {
      place: mobile.place,
      device: 'desktop',
    })
    await sell(planned(mobile, 1_000))
    assert.equal(await freeOf(planned(mobile, 1)), 0)
    assert.equal((await bannerIssues([planned(desktop, 1_000)])).size, 0)
  })

  it('дни без ёмкости называет, заменённую ёмкость не считает', async () => {
    const p = await pool([{ ...JAN, impressions: 3_100 }])
    const late = planned(p, 1, {
      startDate: '2027-01-31',
      endDate: '2027-02-02',
    })
    assert.deepEqual((await bannerIssues([late])).get('0')?.missing, [
      { startDate: '2027-02-01', endDate: '2027-02-02' },
    ])
    await assert.rejects(write(late), isRuleBroken)
    await getDb()
      .update(bannerCapacity)
      .set({ voidedAt: new Date(), voidedBy: 'тест' })
      .where(eq(bannerCapacity.poolId, p.id))
    assert.deepEqual((await bannerIssues([planned(p, 1)])).get('0')?.missing, [
      JAN,
    ])
  })

  it('место отключили, изменили или убрали продукт — не продаём', async () => {
    const off = await pool([{ ...JAN, impressions: 10 }], { isActive: false })
    const p = await pool([{ ...JAN, impressions: 10 }], { viewability: 70 })
    const other = await format({ kind: 'service' })
    for (const b of [
      planned(off, 1),
      planned(p, 1, { viewability: 100 }),
      planned(p, 1, { formatId: other.id }),
    ]) {
      assert.equal((await bannerIssues([b])).get('0')?.gone, true)
    }
    assert.equal((await bannerIssues([planned(p, 1)])).size, 0)
  })

  it('остаток в форме и на сервере — одно число', async () => {
    const p = await pool([
      { ...JAN, impressions: 1_000_000 },
      { ...FEB, impressions: 777_777 },
    ])
    for (const [startDate, endDate, load] of [
      ['2027-01-01', '2027-01-31', 333_333],
      ['2027-01-20', '2027-02-05', 100_001],
      ['2027-02-28', '2027-02-28', 7_777],
      ['2027-01-07', '2027-01-13', 70_001],
    ] as const) {
      await sell(planned(p, load, { startDate, endDate }))
    }
    const mine = (await as(manager, listPools)).find((x) => x.id === p.id)!
    for (const [startDate, endDate] of [
      ['2027-01-01', '2027-01-31'],
      ['2027-01-01', '2027-02-28'],
      ['2027-01-14', '2027-01-19'],
      ['2027-01-31', '2027-02-01'],
      ['2027-02-06', '2027-02-28'],
      ['2027-02-28', '2027-02-28'],
    ]) {
      const { free } = freeOn(mine, startDate, endDate)
      const period = { startDate, endDate }
      assert.equal(await freeOf(planned(p, 1e12, period)), free)
      if (free) {
        const all = await bannerIssues([planned(p, free, period)])
        assert.equal(all.size, 0, `${startDate} — ${endDate}: ${free}`)
      }
    }
  })
})

describe('две записи сразу', () => {
  it('последний остаток достаётся одной', async () => {
    const p = await pool([{ ...JAN, impressions: 1_000 }])
    const first = planned(p, 600)
    await during(
      async (tx) => {
        await tx.query(
          `select pg_advisory_xact_lock(hashtextextended('banner:' || $1, 0))`,
          [p.id],
        )
        await tx.query(
          `insert into order_services (id, order_item_id, format_id, name, quantity, start_date, due_date, pool_id, pool_load)
           values ($1, $2, $3, 'Баннер', 1, $4, $5, $6, $7)`,
          [
            first.id,
            item.id,
            item.formatId,
            JAN.startDate,
            JAN.endDate,
            p.id,
            600,
          ],
        )
      },
      () => assert.rejects(write(planned(p, 600)), isRuleBroken),
    )
    const sold = await getDb()
      .select({ id: orderServices.id })
      .from(orderServices)
      .where(eq(orderServices.poolId, p.id))
    assert.deepEqual(sold, [{ id: first.id }])
  })

  it('места запираются по порядку id: ждёт первое — второе не держит', async () => {
    const [first, second] = [await pool([]), await pool([])]
      .map((p) => p.id)
      .sort()
    const key = `hashtextextended('banner:' || $1, 0)`
    await during(
      (tx) => tx.query(`select pg_advisory_xact_lock(${key})`, [first]),
      () => lockPools([second, first]),
      1,
      async (tx) => {
        const { rows } = await tx.query(
          `select pg_try_advisory_xact_lock(${key}) as free`,
          [second],
        )
        assert.equal(rows[0].free, true)
      },
    )
  })
})

it('занятость видят сотрудники, клиент — нет', async () => {
  const client = await brand()
  await as(await person('editor'), listPools)
  await forbidden(await person('advertiser', client.id), listPools)
})
