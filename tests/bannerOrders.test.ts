import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { asc, eq } from 'drizzle-orm'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement } from 'react'
import { createReport } from '@/app/actions/clientReports'
import { issueDocument } from '@/app/actions/documents'
import { updateFormat } from '@/app/actions/formats'
import { acceptOffer, createOffer } from '@/app/actions/offers'
import {
  addOrderItem,
  cancelOrder,
  createOrder,
  removeOrderItem,
} from '@/app/actions/orders'
import {
  bannerStock,
  offerPositions,
  positionQuote,
  toRequest,
} from '@/components/orders/orderForm'
import { ClientReport } from '@/components/reports/ClientReport'
import { getDb } from '@/db'
import {
  bannerCapacity,
  bannerPoolFormats,
  bannerPools,
  channelRules,
  clientReports,
  documents,
  orderItems,
  orderServices,
  orders,
  packageItems,
  packages,
  placementFormats,
  prices,
  seller,
} from '@/db/schema'
import { listOffers } from '@/lib/data/offers'
import { orderCatalog } from '@/lib/data/orderCatalog'
import { orderPlan } from '@/lib/data/plans'
import { orderTotal } from '@/lib/orders'
import { addDays, todayTashkent } from '@/lib/week'
import {
  as,
  brand,
  changesNothing,
  day,
  during,
  forbidden,
  format,
  formData,
  itemForm,
  orderForm,
  orderRows,
  pack,
  person,
  placed,
  service,
  setupStand,
  slot,
  snapshot,
  succeeded,
  type Position,
} from './db/stand'
import { revalidated } from './stubs/cache'

/* Баннер в заказе: место, период и остаток — через настоящие действия. */

let manager: Awaited<ReturnType<typeof person>>
let director: typeof manager
let client: Awaited<ReturnType<typeof brand>>
setupStand(async () => {
  manager = await person('manager')
  director = await person('director')
  client = await brand()
  await getDb()
    .insert(seller)
    .values({ legalName: 'ООО', requisites: 'ИНН', updatedBy: 'тест' })
})

const JAN = { startDate: '2027-01-01', endDate: '2027-01-31' }
type Format = Awaited<ReturnType<typeof format>>
type Pool = Awaited<ReturnType<typeof pool>>

const product = (banner: 'cpm' | 'vcpm' = 'cpm') =>
  format({ kind: 'service', banner, unit: `1000 ${banner}` })

let counter = 0
/** Место, где продают `formats`, с ёмкостью на январь. */
async function pool(
  formats: Format[],
  impressions = 1_000_000,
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
    .values(formats.map((f) => ({ poolId: row.id, formatId: f.id })))
  await db.insert(bannerCapacity).values({
    ...JAN,
    poolId: row.id,
    impressions,
    measuredOn: '2026-12-28',
    source: 'тест',
    createdBy: 'тест',
  })
  return row
}

const shown = (
  f: Format,
  p: { id: string },
  period = JAN,
): NonNullable<Position['services']>[number] => ({
  formatId: f.id,
  banner: f.banner ?? undefined,
  poolId: p.id,
  start: period.startDate,
  due: period.endDate,
})
/** `quantity` тысяч показов на весь январь. */
const banner = (
  f: Format,
  p: { id: string },
  quantity: number,
  period = JAN,
): Position => ({
  id: f.id,
  quantity,
  services: [shown(f, p, period)],
  amount: 200_000,
})

const create = (fd: FormData, who = manager) =>
  as(who, () => createOrder({}, fd))
const add = (fd: FormData, who = manager) => as(who, () => addOrderItem({}, fd))
const form = (positions: Position[], more?: Record<string, string>) =>
  orderForm(client, manager, positions, more)
const soldOn = (p: { id: string }) =>
  getDb()
    .select()
    .from(orderServices)
    .where(eq(orderServices.poolId, p.id))
    .orderBy(asc(orderServices.poolLoad))
const rowsBy = async (fd: FormData) => {
  const [order] = await getDb()
    .select()
    .from(orders)
    .where(eq(orders.requestKey, String(fd.get('requestKey'))))
  return orderRows(order.id)
}
const POOL = 'services.0.pool'

describe('запись', () => {
  it('место, период, показы и название места — в услуге; цена на первый день', async () => {
    const f = await product('vcpm')
    await getDb().insert(prices).values({
      formatId: f.id,
      price: '9000000',
      validFrom: '2027-01-20',
      createdBy: 'прайс',
    })
    const p = await pool([f], 1_000_000, { viewability: 70 })
    const period = { startDate: '2027-01-19', endDate: '2027-01-31' }
    const fd = form([banner(f, p, 100, period)])
    // Сумму не вписываем: 100 × 1 000 000 − 10 % по договору.
    const [position] = JSON.parse(String(fd.get('positions')))
    fd.set('positions', JSON.stringify([{ ...position, amount: '' }]))
    fd.set('total', '90000000.00')
    succeeded(await create(fd))

    const { services, items } = await rowsBy(fd)
    assert.equal(items[0].amount, '90000000.00')
    const [s] = services
    assert.deepEqual(
      [s.poolId, s.startDate, s.dueDate, s.poolLoad, s.note],
      [p.id, period.startDate, period.endDate, 142_858, `${p.place} · Mobile`],
    )
    assert.ok(revalidated.has('/directory/banners'))
  })

  it('ровно остаток проходит, на тысячу больше — отказ, и не записано ничего', async () => {
    const f = await product()
    const p = await pool([f], 600_000)
    succeeded(await create(form([banner(f, p, 400)])))
    revalidated.clear()
    const state = await changesNothing(() => create(form([banner(f, p, 201)])))
    assert.deepEqual(Object.keys(state.errors ?? {}), [POOL])
    assert.match(
      state.errors?.[POOL] ?? '',
      /Свободно 200.000 показов, а нужно 201.000/,
    )
    // Форма возьмёт свежий остаток.
    assert.ok(revalidated.has('/orders/plans'))
    succeeded(await create(form([banner(f, p, 200)])))
    const none = await changesNothing(() => create(form([banner(f, p, 1)])))
    assert.match(none.errors?.[POOL] ?? '', /Свободно 0 показов/)
  })

  it('vCPM занимает больше на долю невидимых', async () => {
    const f = await product('vcpm')
    const tight = await pool([f], 428_571, { viewability: 70 })
    const enough = await pool([f], 428_572, { viewability: 70 })
    const state = await changesNothing(() =>
      create(form([banner(f, tight, 300)])),
    )
    assert.match(state.errors?.[POOL] ?? '', /видимых показов/)
    succeeded(await create(form([banner(f, enough, 300)])))
    assert.equal((await soldOn(enough))[0].poolLoad, 428_572)
  })

  it('дни без ёмкости названы датами', async () => {
    const f = await product()
    const p = await pool([f])
    const state = await changesNothing(() =>
      create(
        form([
          banner(f, p, 1, { startDate: '2027-01-30', endDate: '2027-02-02' }),
        ]),
      ),
    )
    assert.match(
      state.errors?.[POOL] ?? '',
      /не внесена: 01.02.2027 — 02.02.2027/,
    )
  })

  it('две позиции одного заказа делят остаток', async () => {
    const [a, b] = [await product(), await product()]
    const p = await pool([a, b])
    const state = await changesNothing(() =>
      create(form([banner(a, p, 600), banner(b, p, 401)])),
    )
    assert.deepEqual(Object.keys(state.errors ?? {}), [POOL, 'services.1.pool'])
    succeeded(await create(form([banner(a, p, 600), banner(b, p, 400)])))
    assert.equal((await soldOn(p)).length, 2)
  })

  it('рядом с баннером не занят слот — от заказа не остаётся ничего', async () => {
    const f = await product()
    const p = await pool([f], 1_000)
    const post = await format()
    const state = await changesNothing(() =>
      create(form([slot(post, day(0)), banner(f, p, 2)])),
    )
    assert.deepEqual(Object.keys(state.errors ?? {}), ['services.1.pool'])
  })

  it('место отключено или продаёт другое — отказ у поля', async () => {
    const f = await product()
    for (const p of [
      await pool([f], 1_000_000, { isActive: false }),
      await pool([await product()]),
      { id: crypto.randomUUID() },
    ]) {
      const state = await changesNothing(() => create(form([banner(f, p, 1)])))
      assert.match(state.errors?.[POOL] ?? '', /выберите его заново/)
    }
  })

  it('форме отдаём только включённые места, без источника и авторов', async () => {
    const f = await product()
    const p = await pool([f])
    const off = await pool([f], 1, { isActive: false })
    succeeded(await create(form([banner(f, p, 1)])))
    const { pools, formats } = await as(manager, orderCatalog)
    assert.ok(!pools.some((x) => x.id === off.id))
    assert.deepEqual(
      pools.find((x) => x.id === p.id),
      {
        id: p.id,
        place: p.place,
        device: 'mobile',
        viewability: 100,
        formatIds: [f.id],
        capacity: [{ ...JAN, impressions: 1_000_000 }],
        booked: [{ ...JAN, load: 1_000 }],
      },
    )
    assert.equal(formats.find((x) => x.id === f.id)?.banner, 'cpm')
  })
})

/** Пакет: баннер на Mobile и на Desktop, как BOOST в прайсе. */
async function boost(f: Format) {
  const db = getDb()
  const [row] = await db
    .insert(packages)
    .values({ name: `BOOST ${++counter}` })
    .returning()
  await db.insert(packageItems).values(
    ['Mobile', 'Desktop'].map((note, position) => ({
      packageId: row.id,
      formatId: f.id,
      quantity: 100,
      note,
      position,
    })),
  )
  await db.insert(prices).values({
    packageId: row.id,
    price: '3000000',
    validFrom: '2020-01-01',
    createdBy: 'прайс',
  })
  return row
}

describe('пакет', () => {
  it('Mobile и Desktop: каждая строка — на своё устройство', async () => {
    const f = await product()
    const mobile = await pool([f])
    const desktop = await pool([f], 1_000_000, {
      place: mobile.place,
      device: 'desktop',
    })
    const bundle = await boost(f)
    const position = (first: Pool, second: Pool): Position => ({
      id: bundle.id,
      kind: 'package',
      quantity: 2,
      services: [shown(f, first), shown(f, second)],
      amount: 100,
    })
    const state = await changesNothing(() =>
      create(form([position(desktop, mobile)])),
    )
    assert.deepEqual(Object.keys(state.errors ?? {}), [POOL, 'services.1.pool'])
    const fd = form([position(mobile, desktop)])
    succeeded(await create(fd))
    assert.deepEqual(
      (await rowsBy(fd)).services.map((s) => [s.poolId, s.poolLoad, s.note]),
      [
        [mobile.id, 200_000, `${mobile.place} · Mobile`],
        [desktop.id, 200_000, `${mobile.place} · Desktop`],
      ],
    )
  })

  it('пометка пакета не про устройство в услуге остаётся', async () => {
    const f = await product()
    const p = await pool([f])
    const bundle = await pack([f])
    await getDb()
      .update(packageItems)
      .set({ note: 'главная страница' })
      .where(eq(packageItems.packageId, bundle.id))
    const fd = form([
      {
        id: bundle.id,
        kind: 'package',
        services: [shown(f, p)],
        amount: 100,
      },
    ])
    succeeded(await create(fd))
    assert.equal(
      (await rowsBy(fd)).services[0].note,
      `${p.place} · Mobile, главная страница`,
    )
  })
})

describe('готовый заказ', () => {
  const deal = async (positions: Position[]) =>
    placed(client, manager, positions)

  it('новая позиция проверяет тот же остаток, повтор второй не создаёт', async () => {
    const f = await product()
    const p = await pool([f])
    const plan = await deal([banner(f, p, 600)])
    const state = await changesNothing(() =>
      add(itemForm(plan.id, banner(f, p, 401))),
    )
    assert.match(state.errors?.[POOL] ?? '', /Свободно 400.000/)
    const fd = itemForm(plan.id, banner(f, p, 400))
    succeeded(await add(fd))
    // Места больше нет: его заняла сама эта форма.
    const again = await changesNothing(() => add(fd))
    assert.match(succeeded(again).message ?? '', /уже добавлена/)
  })

  it('снятая позиция и отменённый заказ возвращают показы', async () => {
    const f = await product()
    const p = await pool([f])
    const plan = await deal([banner(f, p, 600), banner(f, p, 400)])
    await changesNothing(() => create(form([banner(f, p, 1)])))
    revalidated.clear()
    succeeded(
      await as(manager, () =>
        removeOrderItem(plan.id, plan.items[0].id, plan.seen),
      ),
    )
    assert.ok(revalidated.has('/directory/banners'))
    const next = await deal([banner(f, p, 600)])
    await changesNothing(() => create(form([banner(f, p, 1)])))
    succeeded(await as(manager, () => cancelOrder(next.id, next.seen)))
    succeeded(await create(form([banner(f, p, 600)])))
  })
})

describe('в момент записи', () => {
  const lock = (p: { id: string }) =>
    [
      `select pg_advisory_xact_lock(hashtextextended('banner:' || $1, 0))`,
      [p.id],
    ] as [string, string[]]

  it('последний остаток из двух заказов достаётся одному', async () => {
    const f = await product()
    const p = await pool([f])
    const was = await snapshot()
    // Оба уже убедились, что места хватает, и ждут записи.
    const answers = await during(
      (tx) => tx.query(...lock(p)),
      () =>
        Promise.all([
          create(form([banner(f, p, 600)])),
          create(form([banner(f, p, 600)])),
        ]),
      2,
    )
    const [refused] = answers.filter((a) => !a.ok)
    assert.equal(answers.filter((a) => a.ok).length, 1)
    assert.match(refused.errors?.[POOL] ?? '', /Свободно 400.000 показов/)
    const now = await snapshot()
    assert.equal(now.orders.length, was.orders.length + 1)
    assert.equal(now.order_items.length, was.order_items.length + 1)
    assert.equal((await soldOn(p)).length, 1)
  })

  it('двойной клик на весь остаток — один заказ, обе отвечают успехом', async () => {
    const f = await product()
    const p = await pool([f])
    const fd = form([banner(f, p, 1_000)])
    const answers = await during(
      (tx) => tx.query('lock table orders in share mode'),
      () => Promise.all([create(fd), create(fd)]),
      2,
    )
    answers.forEach(succeeded)
    assert.equal((await soldOn(p)).length, 1)
    const again = await changesNothing(() => create(fd))
    assert.match(succeeded(again).message ?? '', /уже сохранён/)
  })

  it('ёмкость уменьшили — отказ с новым остатком', async () => {
    const f = await product()
    const p = await pool([f])
    const was = await snapshot()
    const state = await during(
      async (tx) => {
        await tx.query(...lock(p))
        await tx.query(
          'update banner_capacity set impressions = 100000 where pool_id = $1',
          [p.id],
        )
      },
      () => create(form([banner(f, p, 600)])),
    )
    assert.match(state.errors?.[POOL] ?? '', /Свободно 100.000 показов/)
    assert.deepEqual((await snapshot()).orders, was.orders)
  })

  it('место отключили — просим выбрать заново', async () => {
    const f = await product()
    const p = await pool([f])
    const state = await during(
      async (tx) => {
        await tx.query(...lock(p))
        await tx.query(
          'update banner_pools set is_active = false where id = $1',
          [p.id],
        )
      },
      () => create(form([banner(f, p, 600)])),
    )
    assert.match(state.errors?.[POOL] ?? '', /выберите его заново/)
    assert.equal((await soldOn(p)).length, 0)
  })

  const measured =
    (f: Format, to: string | null) =>
    (tx: { query: (text: string, values: unknown[]) => Promise<unknown> }) =>
      tx.query('update placement_formats set banner = $2 where id = $1', [
        f.id,
        to,
      ])
  const TARGET = 'positions.0.target'

  it('способ счёта сменили — по старому не записываем', async () => {
    const f = await product()
    // Место без доли невидимых: одна ёмкость этого не заметит.
    const p = await pool([f])
    const state = await during(measured(f, 'vcpm'), () =>
      create(form([banner(f, p, 600)])),
    )
    assert.deepEqual(Object.keys(state.errors ?? {}), [TARGET])
    assert.match(state.errors?.[TARGET] ?? '', /считать иначе/)
    assert.equal((await soldOn(p)).length, 0)
  })

  it('обычную услугу стали считать показами — без места не продаём', async () => {
    const plan = await placed(client, manager, [slot(await format(), day(5))])
    const f = await format({ kind: 'service' })
    const state = await during(measured(f, 'cpm'), () =>
      add(itemForm(plan.id, service(f))),
    )
    assert.match(state.errors?.[TARGET] ?? '', /считать иначе/)
    assert.equal((await orderRows(plan.id)).items.length, 1)
  })

  it('пока заказ пишут, счёт не сменить', async () => {
    const f = await product()
    const p = await pool([f])
    // Заказ запер продукт и ждёт места; правка счёта встаёт за ним.
    const [order, changed] = await during(
      (tx) => tx.query(...lock(p)),
      () => {
        const order = create(form([banner(f, p, 1)]))
        const later = new Promise((done) => setTimeout(done, 300)).then(() =>
          as(director, () =>
            updateFormat(
              {},
              formData({
                id: f.id,
                name: f.name,
                kind: 'service',
                banner: 'vcpm',
                minQuantity: '1',
                slotsPerUnit: '1',
                color: f.color,
                isActive: 'on',
              }),
            ),
          ),
        )
        return Promise.all([order, later])
      },
      2,
    )
    succeeded(order)
    assert.match(changed.errors?.banner ?? '', /уже проданы/)
  })

  it('отменила занятость канала, а не показы, — так и говорим', async () => {
    const f = await product()
    const p = await pool([f])
    const channel = 'Канал с лимитом'
    const [post, promo] = [await format({ channel }), await format({ channel })]
    await getDb()
      .insert(channelRules)
      .values({ channel, dailyLimit: 1, updatedBy: 'тест' })
    const state = await during(
      async (tx) => {
        await tx.query(
          `insert into bookings (date, time, format_id, channel, created_by)
           values ($1, '18:00', $2, $3, 'соседняя вкладка')`,
          [day(7), promo.id, channel],
        )
        await tx.query(...lock(p))
      },
      () => create(form([slot(post, day(7)), banner(f, p, 1)])),
    )
    assert.match(state.error ?? '', /Занятость канала/)
    assert.equal((await soldOn(p)).length, 0)
  })
})

describe('форма открыта, а прайс уже другой', () => {
  it('счёт сменили — отказ, пока сотрудник не увидит новый', async () => {
    const f = await product()
    const p = await pool([f])
    await getDb()
      .update(placementFormats)
      .set({ banner: 'vcpm' })
      .where(eq(placementFormats.id, f.id))
    const state = await changesNothing(() => create(form([banner(f, p, 1)])))
    assert.match(state.errors?.['positions.0.target'] ?? '', /считать иначе/)
    assert.ok(revalidated.has('/orders/plans'))
    succeeded(await create(form([banner({ ...f, banner: 'vcpm' }, p, 1)])))
  })

  it('форма обещает ровно то, что примет сервер', async () => {
    const f = await product('vcpm')
    const p = await pool([f], 777_777, { viewability: 63 })
    const period = { startDate: '2027-01-05', endDate: '2027-01-17' }
    succeeded(await create(form([banner(f, p, 111)])))
    const catalog = await as(manager, orderCatalog)
    const fits = (quantity: number) =>
      bannerStock(
        0,
        [
          {
            row: 0,
            target: `format:${f.id}`,
            quantity: String(quantity),
            amount: '',
            slots: [],
            services: [
              {
                key: 0,
                ...shown(f, p, period),
                start: period.startDate,
                poolId: p.id,
              },
            ],
          },
        ],
        catalog,
      )?.short === false
    let most = 0
    while (fits(most + 1)) most++
    assert.ok(most > 0)
    const state = await changesNothing(() =>
      create(form([banner(f, p, most + 1, period)])),
    )
    assert.ok(state.errors?.[POOL])
    succeeded(await create(form([banner(f, p, most, period)])))
  })
})

it('чужой клиент и роли без права продавать — отказ', async () => {
  const f = await product()
  const p = await pool([f])
  const plan = await placed(client, manager, [banner(f, p, 1)])
  const other = await person('manager')
  const foreign = [
    () => create(form([banner(f, p, 1)]), other),
    () => add(itemForm(plan.id, banner(f, p, 1)), other),
  ]
  for (const act of foreign) {
    const state = await changesNothing(act)
    assert.ok(!state.ok, JSON.stringify(state))
  }
  for (const role of ['editor', 'finance', 'viewer', 'data'] as const) {
    await forbidden(await person(role), () =>
      createOrder({}, form([banner(f, p, 1)])),
    )
  }
  await forbidden(client.user, () =>
    addOrderItem({}, itemForm(plan.id, banner(f, p, 1))),
  )
})

/** Принятое КП на 300 тысяч показов и форма заказа из него. */
async function offered(f: Format) {
  const fields = {
    requestKey: crypto.randomUUID(),
    replaces: '',
    advertiserId: client.id,
    clientName: '',
    campaignName: 'Весна',
    start: '2027-01-01',
    validUntil: addDays(todayTashkent(), 14),
    discount: '0',
    note: '',
    total: '300000000.00',
    positions: JSON.stringify([
      { row: 0, kind: 'format', id: f.id, quantity: '300', amount: '' },
    ]),
  }
  succeeded(await as(manager, () => createOffer({}, formData(fields))))
  const [offer] = await as(manager, listOffers)
  succeeded(
    await as(manager, () =>
      acceptOffer({}, formData({ id: offer.id, acceptedNote: 'письмо' })),
    ),
  )
  const catalog = await as(manager, orderCatalog)
  const [row] = offerPositions(offer.rows, catalog).positions
  const filled = (poolId: string) => {
    const position = {
      ...row,
      services: row.services.map((s) => ({
        ...s,
        poolId,
        start: JAN.startDate,
        due: JAN.endDate,
      })),
    }
    return form([], {
      offerId: offer.id,
      positions: JSON.stringify([toRequest(position, catalog)]),
      total: orderTotal([positionQuote(position, catalog, 0)]),
    })
  }
  return { offer, filled, key: row.services[0].key }
}

describe('заказ из КП', () => {
  it('количество и сумма из него, место и период — в форме', async () => {
    const f = await product()
    const p = await pool([f])
    const { offer, filled, key } = await offered(f)
    const empty = await changesNothing(() => create(filled('')))
    assert.match(empty.errors?.[`services.${key}.pool`] ?? '', /Выберите место/)
    const fd = filled(p.id)
    succeeded(await create(fd))
    const { order, services } = await rowsBy(fd)
    assert.equal(order.offerId, offer.id)
    assert.deepEqual(
      services.map((s) => [s.poolId, s.poolLoad, s.quantity]),
      [[p.id, 300_000, 300]],
    )
  })

  it('КП аннулировали в момент записи — причина названа, показы свободны', async () => {
    const f = await product()
    const p = await pool([f])
    const { offer, filled } = await offered(f)
    const state = await during(
      async (tx) => {
        await tx.query(`select pg_advisory_xact_lock(hashtext('offers'))`)
        await tx.query(
          `update offers set voided_at = now(), voided_by = 'тест' where id = $1`,
          [offer.id],
        )
      },
      () => create(filled(p.id)),
    )
    assert.match(state.error ?? '', /Клиент не принял эту версию КП/)
    assert.equal((await soldOn(p)).length, 0)
  })
})

it('период показа — в карточке, спецификации и отчёте; у услуги — срок', async () => {
  const f = await product()
  const p = await pool([f])
  const plan = await placed(client, manager, [
    banner(f, p, 5),
    service(await format({ kind: 'service' }), '2027-01-15'),
  ])
  const card = await as(client.user, () => orderPlan(plan.id))
  assert.deepEqual(
    card?.items.flatMap((i) => i.services.map((s) => [s.startDate, s.dueDate])),
    [
      ['2027-01-01', '2027-01-31'],
      [null, '2027-01-15'],
    ],
  )

  succeeded(
    await as(manager, () =>
      issueDocument(
        {},
        formData({
          requestKey: crypto.randomUUID(),
          orderId: plan.id,
          kind: 'spec',
          replaces: '',
          toPay: '',
          until: '',
          note: '',
        }),
      ),
    ),
  )
  const [spec] = await getDb()
    .select()
    .from(documents)
    .where(eq(documents.orderId, plan.id))
  assert.match(
    spec.data.rows[0].about[0],
    /^показ 01.01.2027 — 31.01.2027 — .*· Mobile$/,
  )
  assert.match(spec.data.rows[1].about[0], /^до 15.01.2027/)

  succeeded(
    await as(manager, () =>
      createReport(
        {},
        formData({
          requestKey: crypto.randomUUID(),
          days: '90',
          note: '',
          orderId: plan.id,
        }),
      ),
    ),
  )
  const [report] = await getDb()
    .select()
    .from(clientReports)
    .where(eq(clientReports.orderId, plan.id))
  const page = (data: typeof report.data) =>
    renderToStaticMarkup(
      createElement(ClientReport, { data, version: 1, filesHref: '' }),
    )
  assert.match(page(report.data), /показ 01.01.2027 — 31.01.2027/)
  assert.match(page(report.data), /срок 15.01.2027/)
  // Прежний снимок: поля нет, страница открывается со сроком.
  const old = {
    ...report.data,
    services: report.data.services.map((s) => ({ ...s, startDate: undefined })),
  }
  assert.match(page(old), /срок 31.01.2027/)
})

it('обычные услуги мест не занимают', async () => {
  const plan = await placed(client, manager, [
    service(await format({ kind: 'service' })),
  ])
  const [s] = plan.services
  assert.deepEqual([s.poolId, s.startDate, s.poolLoad], [null, null, null])
  assert.equal(
    (
      await getDb()
        .select()
        .from(orderItems)
        .where(eq(orderItems.orderId, plan.id))
    ).length,
    1,
  )
})
