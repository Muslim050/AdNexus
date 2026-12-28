import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { asc, eq } from 'drizzle-orm'
import { getDb } from '@/db'
import {
  bannerCapacity,
  bannerPoolFormats,
  bannerPools,
  orderServices,
  placementFormats,
  prices,
} from '@/db/schema'
import {
  createPool,
  removeCapacity,
  saveCapacity,
  updatePool,
} from '@/app/actions/banners'
import { createFormat, updateFormat } from '@/app/actions/formats'
import { freeOn, poolTotals } from '@/lib/banners'
import { isRuleBroken } from '@/lib/data/channels'
import { addDays, todayTashkent } from '@/lib/week'
import {
  bannerFormats,
  bannerIssues,
  keepsCapacity,
  listPools,
  lockPools,
  type PlannedBanner,
} from '@/lib/data/banners'
import { revalidated } from './stubs/cache'
import {
  as,
  brand,
  changesNothing,
  during,
  forbidden,
  format,
  formData,
  person,
  placed,
  service,
  setupStand,
  succeeded,
} from './db/stand'

let manager: Awaited<ReturnType<typeof person>>
let director: Awaited<ReturnType<typeof person>>
let item: { id: string; formatId: string }
setupStand(async () => {
  manager = await person('manager')
  director = await person('director')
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

const planned = (
  p: { id: string; viewability: number },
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

/* ------------------------------- справочник ------------------------------ */

const SCREENS = [
  '/directory/banners',
  '/calendar',
  '/orders',
  '/orders/plans',
  '/orders/offers',
  '/orders/plans/[id]',
]
const banner = (banner: 'cpm' | 'vcpm' = 'cpm') =>
  format({ kind: 'service', banner, unit: `1000 ${banner}` })

function poolForm(fields: Record<string, string>, formats: { id: string }[]) {
  const fd = formData({ viewability: '100', device: 'mobile', ...fields })
  for (const f of formats) fd.append('formats', f.id)
  return fd
}
const add = (fd: FormData) => as(director, () => createPool({}, fd))
const edit = (fd: FormData) => as(director, () => updatePool({}, fd))

const poolsAt = async (place: string) =>
  (await as(director, listPools)).filter((p) => p.place === place)
const pooled = async (id: string) =>
  (await as(director, listPools)).find((p) => p.id === id)!

const capacityForm = (p: { id: string }, fields: Record<string, string> = {}) =>
  formData({
    poolId: p.id,
    ...JAN,
    impressions: '3100000',
    measuredOn: todayTashkent(),
    source: 'Счётчик сайта',
    ...fields,
  })
const save = (...args: Parameters<typeof capacityForm>) =>
  as(director, () => saveCapacity({}, capacityForm(...args)))
/** Все записи места, и заменённые. */
const history = (p: { id: string }) =>
  getDb()
    .select()
    .from(bannerCapacity)
    .where(eq(bannerCapacity.poolId, p.id))
    .orderBy(asc(bannerCapacity.createdAt))
const active = async (p: { id: string }) =>
  (await history(p)).filter((c) => !c.voidedAt)

describe('места', () => {
  it('директор заводит место, обновляются все экраны с остатком', async () => {
    const [a, b] = [await banner(), await banner('vcpm')]
    const place = 'Главная,   верх'
    succeeded(await add(poolForm({ place, viewability: '70' }, [a, b])))
    assert.deepEqual([...revalidated].sort(), [...SCREENS].sort())
    const [p] = await poolsAt('Главная, верх')
    assert.equal(p.viewability, 70)
    assert.equal(p.isActive, true)
    assert.deepEqual(p.formatIds.sort(), [a.id, b.id].sort())

    // Другое устройство — другое место, то же — отказ, даже другим регистром.
    succeeded(await add(poolForm({ place, device: 'desktop' }, [a])))
    const again = await changesNothing(() =>
      add(poolForm({ place: 'главная, верх' }, [a])),
    )
    assert.match(again.errors?.place ?? '', /уже есть/)
  })

  it('двойной клик заводит одно место', async () => {
    const fd = () => poolForm({ place: 'Двойной клик' }, [])
    const answers = await Promise.all([add(fd()), add(fd())])
    assert.equal(answers.filter((a) => a.ok).length, 1)
    assert.ok(answers.find((a) => !a.ok)?.errors?.place)
    assert.equal((await poolsAt('Двойной клик')).length, 1)
  })

  it('без места, устройства, доли и с чужим продуктом — ошибки у полей', async () => {
    const plain = await format({ kind: 'service' })
    for (const [fields, formats, field] of [
      [{ place: ' ' }, [], 'place'],
      [{ place: 'А', device: 'tv' }, [], 'device'],
      [{ place: 'А', viewability: '0' }, [], 'viewability'],
      [{ place: 'А', viewability: '101' }, [], 'viewability'],
      [{ place: 'А', viewability: '' }, [], 'viewability'],
      [{ place: 'А' }, [plain], 'formats'],
    ] as const) {
      const state = await changesNothing(() =>
        add(poolForm(fields, [...formats])),
      )
      assert.ok(state.errors?.[field], field)
    }
  })

  it('правка меняет продукты и долю, но не устройство и не проданное', async () => {
    const [a, b] = [await banner(), await banner()]
    succeeded(await add(poolForm({ place: 'Правка' }, [a])))
    const [was] = await poolsAt('Правка')
    succeeded(await save(was))
    await sell({ ...planned(was, 1_000), formatId: a.id })
    succeeded(
      await edit(
        poolForm(
          {
            id: was.id,
            place: 'Правка 2',
            device: 'desktop',
            viewability: '50',
          },
          [b],
        ),
      ),
    )
    const now = await pooled(was.id)
    assert.equal(now.place, 'Правка 2')
    assert.equal(now.device, 'mobile')
    assert.equal(now.viewability, 50)
    // Галочки «Доступно для продажи» в форме не было.
    assert.equal(now.isActive, false)
    assert.deepEqual(now.formatIds, [b.id])
    assert.deepEqual(now.booked, [{ ...JAN, load: 1_000, poolId: was.id }])
    assert.equal(now.capacity.length, 1)
  })

  it('чужое название не занять, несуществующее место не изменить', async () => {
    succeeded(await add(poolForm({ place: 'Занято' }, [])))
    succeeded(await add(poolForm({ place: 'Свободно' }, [])))
    const [p] = await poolsAt('Свободно')
    const taken = await changesNothing(() =>
      edit(poolForm({ id: p.id, place: 'ЗАНЯТО' }, [])),
    )
    assert.ok(taken.errors?.place)
    for (const id of [crypto.randomUUID(), 'мимо']) {
      const gone = await changesNothing(() =>
        edit(poolForm({ id, place: 'Нет' }, [])),
      )
      assert.match(gone.error ?? '', /не найдено/)
    }
  })

  it('правка ждёт заказ, который уже занимает место', async () => {
    const p = await pool([{ ...JAN, impressions: 1_000 }])
    await during(
      (tx) => holdPool(tx, p),
      () => edit(poolForm({ id: p.id, place: p.place }, [])),
    )
    assert.equal((await pooled(p.id)).isActive, false)
  })
})

type Tx = Parameters<Parameters<typeof during>[0]>[0]
const holdPool = (tx: Tx, p: { id: string }) =>
  tx.query(
    `select pg_advisory_xact_lock(hashtextextended('banner:' || $1, 0))`,
    [p.id],
  )
const insertCapacity = (
  tx: Tx,
  p: { id: string },
  { startDate, endDate }: { startDate: string; endDate: string },
  impressions = 1,
) =>
  tx.query(
    `insert into banner_capacity (pool_id, start_date, end_date, impressions, measured_on, source, created_by)
     values ($1, $2, $3, $4, '2026-12-28', 'тест', 'тест')`,
    [p.id, startDate, endDate, impressions],
  )

describe('внести ёмкость', () => {
  it('записывает автора, источник и дату прогноза', async () => {
    const p = await pool([])
    succeeded(await save(p, { impressions: '3 100 000' }))
    assert.deepEqual([...revalidated].sort(), [...SCREENS].sort())
    const [c] = await history(p)
    assert.equal(c.impressions, 3_100_000)
    assert.equal(c.createdBy, director.name)
    assert.equal(c.source, 'Счётчик сайта')
    assert.equal(c.measuredOn, todayTashkent())
    assert.equal(c.voidedAt, null)
  })

  it('ноль принимает, пустое поле — нет; границы дат', async () => {
    const p = await pool([])
    const today = todayTashkent()
    for (const [fields, field] of [
      [{ impressions: '' }, 'impressions'],
      [{ impressions: '1,5' }, 'impressions'],
      [{ startDate: '' }, 'startDate'],
      [{ startDate: '2027-02-31' }, 'startDate'],
      [{ endDate: '2026-12-31' }, 'endDate'],
      [{ endDate: '2028-01-02' }, 'endDate'],
      [{ measuredOn: addDays(today, 1) }, 'measuredOn'],
      [{ source: ' ' }, 'source'],
    ] as const) {
      const state = await changesNothing(() => save(p, fields))
      assert.ok(state.errors?.[field], JSON.stringify(fields))
    }
    succeeded(await save(p, { impressions: '0', endDate: '2028-01-01' }))
    assert.equal((await active(p))[0].impressions, 0)
  })

  it('периоды одного места не пересекаются даже одним днём', async () => {
    const p = await pool([{ ...JAN, impressions: 100 }])
    for (const period of [
      JAN,
      { startDate: '2027-01-31', endDate: '2027-02-10' },
      { startDate: '2026-12-01', endDate: '2027-01-01' },
      { startDate: '2027-01-10', endDate: '2027-01-12' },
      { startDate: '2026-12-01', endDate: '2027-03-01' },
    ]) {
      const state = await changesNothing(() => save(p, period))
      assert.match(
        state.errors?.startDate ?? '',
        /уже внесена: 01\.01\.2027 — 31\.01\.2027/,
      )
    }
    // Соседний месяц и другое место — можно.
    succeeded(await save(p, FEB))
    succeeded(await save(await pool([]), JAN))
  })

  it('двойной клик вносит одну', async () => {
    const p = await pool([])
    const answers = await Promise.all([save(p), save(p)])
    assert.equal(answers.filter((a) => a.ok).length, 1)
    assert.ok(answers.find((a) => !a.ok)?.errors?.startDate)
    assert.equal((await history(p)).length, 1)
  })

  it('пересечение, которое вносят прямо сейчас, замечает', async () => {
    const p = await pool([])
    const state = await during(
      async (tx) => {
        await holdPool(tx, p)
        await insertCapacity(tx, p, JAN)
      },
      () => save(p, { startDate: '2027-01-15', endDate: '2027-02-15' }),
    )
    assert.match(state.errors?.startDate ?? '', /уже внесена/)
    assert.equal((await active(p)).length, 1)
  })

  it('к несуществующему месту не вносит', async () => {
    for (const id of [crypto.randomUUID(), 'мимо']) {
      const state = await changesNothing(() => save({ id }))
      assert.match(state.error ?? '', /Место не найдено/)
    }
  })
})

describe('заменить и убрать ёмкость', () => {
  it('прежняя запись остаётся как была, с отметкой о замене', async () => {
    const p = await pool([{ ...JAN, impressions: 100 }])
    const [was] = await history(p)
    succeeded(await save(p, { id: was.id, impressions: '200' }))
    const all = await history(p)
    const old = all.find((c) => c.id === was.id)!
    assert.ok(old.voidedAt)
    assert.deepEqual(
      { ...old, voidedAt: null, voidedBy: '' },
      { ...was, voidedAt: null, voidedBy: '' },
    )
    assert.equal(old.voidedBy, director.name)
    const [now] = await active(p)
    assert.equal(now.impressions, 200)
    assert.equal(all.length, 2)
  })

  it('период при замене сдвигается, но на соседний не заходит', async () => {
    const p = await pool([
      { ...JAN, impressions: 100 },
      { ...FEB, impressions: 100 },
    ])
    const [{ id }] = (await active(p)).filter(
      (c) => c.startDate === JAN.startDate,
    )
    const crossed = await changesNothing(() =>
      save(p, { id, endDate: '2027-02-01' }),
    )
    assert.match(crossed.errors?.startDate ?? '', /01\.02\.2027 — 28\.02\.2027/)
    succeeded(await save(p, { id, endDate: '2027-01-20' }))
  })

  it('одну запись дважды не заменить: ни двойным кликом, ни на другие дни', async () => {
    const p = await pool([{ ...JAN, impressions: 100 }])
    const [{ id }] = await history(p)
    const answers = await Promise.all([save(p, { id }), save(p, { id })])
    assert.equal(answers.filter((a) => a.ok).length, 1)
    assert.match(answers.find((a) => !a.ok)?.error ?? '', /уже заменили/)
    // Дни свободны, но заменять уже нечего.
    const stale = await changesNothing(() =>
      save(p, { id, startDate: '2027-05-01', endDate: '2027-05-31' }),
    )
    assert.match(stale.error ?? '', /уже заменили/)
    assert.equal((await active(p)).length, 1)
  })

  it('чужую запись через другое место не заменить', async () => {
    const [mine, other] = [
      await pool([{ ...JAN, impressions: 100 }]),
      await pool([]),
    ]
    const [{ id }] = await history(mine)
    const state = await changesNothing(() => save(other, { id }))
    assert.ok(state.error)
  })

  it('меньше проданного — принимаем: продажи остаются, место перепродано', async () => {
    const p = await pool([{ ...JAN, impressions: 3_100 }])
    await sell(planned(p, 3_100))
    const [{ id }] = await history(p)
    succeeded(await save(p, { id, impressions: '1000' }))
    const now = await pooled(p.id)
    const totals = poolTotals(now, JAN.startDate, JAN.endDate)
    assert.equal(totals.sold, 3_100)
    assert.equal(totals.over, 2_100)
    assert.equal(totals.free, 0)
  })

  it('убранная не действует, но остаётся в базе; повтор — тоже успех', async () => {
    const p = await pool([{ ...JAN, impressions: 100 }])
    await sell(planned(p, 50))
    const [{ id }] = await history(p)
    const remove = () => as(director, () => removeCapacity(id))
    succeeded(await remove())
    assert.deepEqual([...revalidated].sort(), [...SCREENS].sort())
    const [gone] = await history(p)
    assert.equal(gone.voidedBy, director.name)
    assert.equal((await pooled(p.id)).booked.length, 1)
    await changesNothing(async () => succeeded(await remove()))
    // На эти дни можно внести заново.
    succeeded(await save(p))
    for (const wrong of [crypto.randomUUID(), 'мимо']) {
      const state = await changesNothing(() =>
        as(director, () => removeCapacity(wrong)),
      )
      assert.ok(state.error)
    }
  })
})

describe('заказ и уменьшение ёмкости сразу', () => {
  it('заказ успел первым: уменьшение ждёт его и показывает перепродажу', async () => {
    const p = await pool([{ ...JAN, impressions: 1_000 }])
    const [{ id }] = await history(p)
    const b = planned(p, 1_000)
    const state = await during(
      async (tx) => {
        await holdPool(tx, p)
        await tx.query(
          `insert into order_services (id, order_item_id, format_id, name, quantity, start_date, due_date, pool_id, pool_load)
           values ($1, $2, $3, 'Баннер', 1, $4, $5, $6, $7)`,
          [b.id, item.id, item.formatId, b.startDate, b.endDate, p.id, b.load],
        )
      },
      () => save(p, { id, impressions: '400' }),
    )
    succeeded(state)
    const totals = poolTotals(await pooled(p.id), JAN.startDate, JAN.endDate)
    assert.equal(totals.over, 600)
  })

  it('уменьшение успело первым: заказ видит новую ёмкость и не пишется', async () => {
    const p = await pool([{ ...JAN, impressions: 1_000 }])
    await during(
      async (tx) => {
        await holdPool(tx, p)
        await tx.query(
          `update banner_capacity set voided_at = now(), voided_by = 'тест' where pool_id = $1`,
          [p.id],
        )
        await insertCapacity(tx, p, JAN, 400)
      },
      () => assert.rejects(write(planned(p, 1_000)), isRuleBroken),
    )
    assert.equal((await pooled(p.id)).booked.length, 0)
  })

  it('убрать ёмкость из-под заказа, который пишут, можно только после него', async () => {
    const p = await pool([{ ...JAN, impressions: 1_000 }])
    const [{ id }] = await history(p)
    succeeded(
      await during(
        (tx) => holdPool(tx, p),
        () => as(director, () => removeCapacity(id)),
      ),
    )
  })
})

it('места и ёмкость меняют только администратор и директор', async () => {
  const p = await pool([{ ...JAN, impressions: 100 }])
  const [{ id }] = await history(p)
  const client = await brand()
  for (const role of [
    'manager',
    'finance',
    'editor',
    'data',
    'viewer',
    'advertiser',
  ] as const) {
    const who = await person(
      role,
      role === 'advertiser' ? client.id : undefined,
    )
    for (const act of [
      () => createPool({}, poolForm({ place: 'Чужое' }, [])),
      () => updatePool({}, poolForm({ id: p.id, place: 'Чужое' }, [])),
      () => saveCapacity({}, capacityForm(p, FEB)),
      () => removeCapacity(id),
    ]) {
      await forbidden(who, act)
    }
  }
  const admin = await person('admin')
  succeeded(await as(admin, () => saveCapacity({}, capacityForm(p, FEB))))
  await forbidden(client.user, bannerFormats)
})

describe('счёт показами в форме услуги', () => {
  const formatForm = (fields: Record<string, string>) =>
    formData({ name: 'Услуга', kind: 'service', color: '#0E7745', ...fields })
  const rowOf = async (id: string) =>
    (
      await getDb()
        .select()
        .from(placementFormats)
        .where(eq(placementFormats.id, id))
    )[0]
  const change = (
    f: { id: string; name: string },
    fields: Record<string, string>,
  ) =>
    as(director, () =>
      updateFormat({}, formatForm({ id: f.id, name: f.name, ...fields })),
    )

  it('баннеру единицу ставит сервер, без ответа услугу не сохраняет', async () => {
    const create = (fields: Record<string, string>) =>
      as(director, () => createFormat({}, formatForm(fields)))
    succeeded(
      await create({ name: 'Новый баннер', banner: 'vcpm', unit: '1 штука' }),
    )
    succeeded(await create({ name: 'Съёмка', banner: 'no', unit: '1 видео' }))
    // У публикации показов нет, что бы ни прислали.
    succeeded(
      await create({
        name: 'Пост',
        kind: 'slot',
        banner: 'cpm',
        unit: '1 пост',
      }),
    )
    const rows = await getDb().select().from(placementFormats)
    const got = (name: string) => {
      const { banner, unit } = rows.find((r) => r.name === name)!
      return { banner, unit }
    }
    assert.deepEqual(got('Новый баннер'), { banner: 'vcpm', unit: '1000 vCPM' })
    assert.deepEqual(got('Съёмка'), { banner: null, unit: '1 видео' })
    assert.deepEqual(got('Пост'), { banner: null, unit: '1 пост' })
    for (const wrong of ['', 'cpc']) {
      const state = await changesNothing(() =>
        create({ name: 'Без ответа', banner: wrong }),
      )
      assert.ok(state.errors?.banner)
    }
  })

  it('пока баннер не продан, счёт меняется', async () => {
    const f = await banner()
    succeeded(await change(f, { banner: 'vcpm' }))
    assert.equal((await rowOf(f.id)).unit, '1000 vCPM')
    succeeded(await change(f, { banner: 'no', unit: '1 штука' }))
    assert.equal((await rowOf(f.id)).banner, null)
  })

  it('проданный: счёт и вид заперты, новая цена вместе с отказом не пишется', async () => {
    const f = await banner()
    const p = await pool([{ ...JAN, impressions: 1_000 }])
    const b = { ...planned(p, 100), formatId: f.id }
    await sell(b)
    const price = { price: '5', validFrom: '2027-01-01' }
    for (const [fields, field] of [
      [{ banner: 'vcpm' }, 'banner'],
      [{ banner: 'no' }, 'banner'],
      [{ kind: 'slot' }, 'kind'],
    ] as const) {
      const state = await changesNothing(() =>
        change(f, { ...price, ...fields }),
      )
      assert.match(state.errors?.[field] ?? '', /уже проданы/)
    }
    // Остальное править можно.
    succeeded(await change(f, { ...price, banner: 'cpm', category: 'Сайт' }))
    const priced = await getDb()
      .select()
      .from(prices)
      .where(eq(prices.formatId, f.id))
    assert.equal(priced.length, 2)
    // Позицию сняли — счёт снова свободен.
    await getDb().delete(orderServices).where(eq(orderServices.id, b.id))
    succeeded(await change(f, { banner: 'vcpm' }))
  })

  it('баннер продали, пока форма была открыта', async () => {
    const f = await banner()
    const p = await pool([{ ...JAN, impressions: 1_000 }])
    const state = await during(
      (tx) =>
        tx.query(
          `insert into order_services (order_item_id, format_id, name, quantity, start_date, due_date, pool_id, pool_load)
           values ($1, $2, 'Баннер', 1, '2027-01-01', '2027-01-31', $3, 100)`,
          [item.id, f.id, p.id],
        ),
      () => change(f, { banner: 'vcpm' }),
    )
    assert.match(state.errors?.banner ?? '', /уже проданы/)
    assert.equal((await rowOf(f.id)).banner, 'cpm')
  })
})
