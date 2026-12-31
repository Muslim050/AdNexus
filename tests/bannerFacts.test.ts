import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { asc, eq } from 'drizzle-orm'
import { SearchParamsContext } from 'next/dist/shared/lib/hooks-client-context.shared-runtime'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { deleteBannerFact, saveBannerFact } from '@/app/actions/bannerFacts'
import { createReport } from '@/app/actions/clientReports'
import { cancelOrder, createOrder, removeOrderItem } from '@/app/actions/orders'
import { BannerCalendar } from '@/components/calendar/BannerCalendar'
import { getDb } from '@/db'
import {
  auditLog,
  bannerCapacity,
  bannerFacts,
  bannerPoolFormats,
  bannerPools,
  clientReports,
  orderServices,
  orders,
} from '@/db/schema'
import { bannerSales } from '@/lib/data/banners'
import { orderPlan } from '@/lib/data/plans'
import { addDays, monthWeeks, todayTashkent } from '@/lib/week'
import {
  as,
  brand,
  changesNothing,
  day,
  during,
  forbidden,
  format,
  formData,
  orderForm,
  orderRows,
  person,
  service,
  setupStand,
  slot,
  succeeded,
} from './db/stand'
import { revalidated } from './stubs/cache'

/* Факт баннера, снятие позиции с ним и календарь «Баннеры». */

let manager: Awaited<ReturnType<typeof person>>
let stranger: typeof manager
let editor: typeof manager
let client: Awaited<ReturnType<typeof brand>>
let product: Awaited<ReturnType<typeof format>>
setupStand(async () => {
  manager = await person('manager')
  stranger = await person('manager')
  editor = await person('editor')
  client = await brand()
  product = await format({ kind: 'service', banner: 'cpm', unit: '1000 CPM' })
})

const today = todayTashkent()
const [START, END] = [addDays(today, -9), addDays(today, 10)]

let counter = 0
async function pool(impressions: number | null = 20_000_000) {
  const db = getDb()
  const [row] = await db
    .insert(bannerPools)
    .values({
      place: `Верх ${++counter}`,
      device: 'mobile',
      updatedBy: 'тест',
    })
    .returning()
  await db
    .insert(bannerPoolFormats)
    .values({ poolId: row.id, formatId: product.id })
  if (impressions !== null) {
    await db.insert(bannerCapacity).values({
      poolId: row.id,
      startDate: addDays(today, -200),
      endDate: addDays(today, 165),
      impressions,
      measuredOn: today,
      source: 'тест',
      createdBy: 'тест',
    })
  }
  return row
}

/** Проданный баннер: 100 000 показов, период идёт. */
async function sold({
  start = START,
  end = END,
  extra = false,
  post = false,
}: {
  start?: string
  end?: string
  /** Ещё позиция: обычная услуга, публикация. */
  extra?: boolean
  post?: boolean
} = {}) {
  const place = await pool()
  const fd = orderForm(client, manager, [
    {
      id: product.id,
      quantity: 100,
      services: [
        {
          formatId: product.id,
          banner: 'cpm',
          poolId: place.id,
          start,
          due: end,
        },
      ],
      amount: 271_828,
    },
    ...(extra ? [service(await format({ kind: 'service' }))] : []),
    ...(post ? [slot(await format(), day(0))] : []),
  ])
  succeeded(await as(manager, () => createOrder({}, fd)))
  const [order] = await getDb()
    .select()
    .from(orders)
    .where(eq(orders.requestKey, String(fd.get('requestKey'))))
  const plan = await orderRows(order.id)
  return { place, plan, id: plan.services.find((s) => s.poolId)!.id }
}

const form = (serviceId: string, more: Record<string, string> = {}) =>
  formData({
    serviceId,
    requestKey: crypto.randomUUID(),
    impressions: '40 000',
    measuredOn: today,
    source: 'рекламный сервер',
    ...more,
  })
const save = (fd: FormData, who = manager) =>
  as(who, () => saveBannerFact({}, fd))
const versions = (serviceId: string) =>
  getDb()
    .select()
    .from(bannerFacts)
    .where(eq(bannerFacts.serviceId, serviceId))
    .orderBy(asc(bannerFacts.version))
const lock = (id: string) =>
  `select 1 from order_services where id = '${id}' for update`
const insertFact = (id: string, version: number, impressions: number) =>
  `insert into banner_facts (service_id, version, impressions, measured_on, source, request_key, created_by)
   values ('${id}', ${version}, ${impressions}, '${today}', 'чужое', gen_random_uuid(), 'чужой')`

describe('внести факт', () => {
  it('новое число — новая версия, прежняя остаётся; обновляются все экраны', async () => {
    const { id } = await sold()
    revalidated.clear()
    succeeded(await save(form(id)))
    assert.deepEqual([...revalidated].sort(), [
      '/calendar',
      '/facts',
      '/orders/plans/[id]',
    ])
    succeeded(await save(form(id, { impressions: '35000' }), editor))
    const rows = await versions(id)
    assert.deepEqual(
      rows.map((r) => [r.version, r.impressions]),
      [
        [1, 40_000],
        [2, 35_000],
      ],
    )
  })

  it('повтор формы второй версии не создаёт — ни после ответа, ни разом', async () => {
    const { id } = await sold()
    const fd = form(id)
    succeeded(await save(fd))
    const again = await changesNothing(() => save(fd))
    succeeded(again)
    assert.match(again.message ?? '', /уже внесены прошлой отправкой/)

    const twice = form(id, { impressions: '50000' })
    const both = await during(
      (tx) => tx.query(lock(id)),
      () => Promise.all([save(twice), save(twice)]),
      2,
    )
    both.forEach(succeeded)
    assert.equal((await versions(id)).length, 2)
  })

  it('два числа сразу — две версии по очереди', async () => {
    const { id } = await sold()
    const both = await during(
      (tx) => tx.query(lock(id)),
      () =>
        Promise.all([
          save(form(id, { impressions: '100' })),
          save(form(id, { impressions: '200' }), editor),
        ]),
      2,
    )
    both.forEach(succeeded)
    const rows = await versions(id)
    assert.deepEqual(
      rows.map((r) => r.version),
      [1, 2],
    )
    assert.deepEqual(rows.map((r) => r.impressions).sort(), [100, 200])
  })

  it('ключ чужой формы не выдаёт её число и ничего не пишет', async () => {
    const [a, b] = [await sold(), await sold()]
    const fd = form(a.id, { impressions: '31415' })
    succeeded(await save(fd))
    const state = await changesNothing(() =>
      save(form(b.id, { requestKey: String(fd.get('requestKey')) })),
    )
    assert.match(state.error ?? '', /Форма устарела/)
    assert.doesNotMatch(JSON.stringify(state), /31.?415/)
  })

  it('неверные поля и границы дат: отказ у поля, ничего не записано', async () => {
    const { id } = await sold()
    const cases: [Record<string, string>, string, RegExp][] = [
      [{ impressions: '' }, 'impressions', /Целое число/],
      [{ impressions: '1,5' }, 'impressions', /Целое число/],
      [{ impressions: '-1' }, 'impressions', /Целое число/],
      [{ measuredOn: '' }, 'measuredOn', /на какую дату/],
      [{ measuredOn: '2027-02-31' }, 'measuredOn', /на какую дату/],
      [{ measuredOn: addDays(today, 1) }, 'measuredOn', /не наступил/],
      [{ measuredOn: addDays(START, -1) }, 'measuredOn', /Показ начинается/],
      [{ source: ' ' }, 'source', /откуда/],
    ]
    for (const [more, field, text] of cases) {
      const { errors } = await changesNothing(() => save(form(id, more)))
      assert.deepEqual(Object.keys(errors ?? {}), [field], JSON.stringify(more))
      assert.match(errors![field], text)
    }
    // Ноль — тоже число, первый день — уже показ.
    succeeded(await save(form(id, { impressions: '0', measuredOn: START })))
  })

  it('у обычной услуги показов нет, у будущего баннера — ещё нет', async () => {
    const { plan } = await sold({ extra: true })
    const usual = plan.services.find((s) => !s.poolId)!
    const refused = await changesNothing(() => save(form(usual.id)))
    assert.match(refused.error ?? '', /Баннер не найден/)
    const next = await sold({ start: day(0), end: day(5) })
    const { errors } = await changesNothing(() => save(form(next.id)))
    assert.match(errors?.measuredOn ?? '', /Показ начинается/)
  })

  it('права: редактор и данные — любой, менеджер — свой, остальные — никак', async () => {
    const { id } = await sold()
    for (const role of ['admin', 'director', 'editor', 'data'] as const) {
      succeeded(await save(form(id), await person(role)))
    }
    const [last] = (await versions(id)).toReversed()
    for (const who of [
      await person('finance'),
      await person('viewer'),
      client.user,
    ]) {
      await forbidden(who, () => saveBannerFact({}, form(id)))
      await forbidden(who, () => deleteBannerFact(id, last.id))
    }
    const foreign = await changesNothing(() => save(form(id), stranger))
    assert.match(foreign.error ?? '', /клиент/)
  })

  it('в журнал не пишется: историю хранят версии', async () => {
    const { id } = await sold()
    const count = () => getDb().$count(auditLog)
    const was = await count()
    succeeded(await save(form(id)))
    assert.equal(await count(), was)
  })
})

describe('удалить факт', () => {
  it('уходят все версии, повтор отвечает, что факта уже нет', async () => {
    const { id } = await sold()
    succeeded(await save(form(id)))
    succeeded(await save(form(id)))
    const [, last] = await versions(id)
    revalidated.clear()
    succeeded(await as(manager, () => deleteBannerFact(id, last.id)))
    assert.ok(revalidated.has('/calendar'))
    assert.ok(revalidated.has('/orders/plans/[id]'))
    assert.deepEqual(await versions(id), [])
    const again = await changesNothing(() =>
      as(manager, () => deleteBannerFact(id, last.id)),
    )
    assert.equal(again.error, 'Факт уже удалён')
  })

  it('число внесли, пока удаляли, — не стираем', async () => {
    const { id } = await sold()
    succeeded(await save(form(id)))
    const [first] = await versions(id)
    const state = await during(
      async (tx) => {
        await tx.query(lock(id))
        await tx.query(insertFact(id, 2, 77))
      },
      () => as(manager, () => deleteBannerFact(id, first.id)),
    )
    assert.match(state.error ?? '', /только что изменили/)
    assert.equal((await versions(id)).length, 2)
  })
})

describe('снять позицию с фактом', () => {
  const REFUSED = /Внесены показы баннера: «.+» — сначала удалите факт/

  it('ни позицию, ни заказ; без факта — можно', async () => {
    const { id, plan } = await sold({ extra: true })
    const item = plan.items.find((i) =>
      plan.services.some((s) => s.id === id && s.orderItemId === i.id),
    )!
    succeeded(await save(form(id)))
    for (const act of [
      () => removeOrderItem(plan.id, item.id, plan.seen),
      () => cancelOrder(plan.id, plan.seen),
    ]) {
      const state = await changesNothing(() => as(manager, act))
      assert.match(state.error ?? '', REFUSED)
    }
    // Соседней позиции факт не мешает.
    const other = plan.items.find((i) => i.id !== item.id)!
    succeeded(
      await as(manager, () => removeOrderItem(plan.id, other.id, plan.seen)),
    )
    const [fact] = await versions(id)
    succeeded(await as(manager, () => deleteBannerFact(id, fact.id)))
    const { seen } = await orderRows(plan.id)
    succeeded(await as(manager, () => cancelOrder(plan.id, seen)))
  })

  it('рядом публикация — остаётся и она', async () => {
    const { id, plan } = await sold({ post: true })
    assert.equal(plan.slots.length, 1)
    succeeded(await save(form(id)))
    const state = await changesNothing(() =>
      as(manager, () => cancelOrder(plan.id, plan.seen)),
    )
    assert.match(state.error ?? '', REFUSED)
  })

  it('факт внесли в момент снятия — отказ словами, а не сбой', async () => {
    const { id, plan } = await sold()
    const state = await during(
      async (tx) => {
        await tx.query(lock(id))
        await tx.query(insertFact(id, 1, 77))
      },
      () => as(manager, () => cancelOrder(plan.id, plan.seen)),
    )
    assert.match(state.error ?? '', REFUSED)
    assert.equal((await orderRows(plan.id)).services.length, 1)
  })

  it('позицию сняли, пока вносили факт, — баннер не найден', async () => {
    const { id, plan } = await sold()
    const state = await during(
      (tx) => tx.query(`delete from order_items where order_id = '${plan.id}'`),
      () => save(form(id)),
    )
    assert.match(state.error ?? '', /Баннер не найден/)
    assert.deepEqual(await versions(id), [])
  })
})

describe('кто видит факт', () => {
  it('сотрудник — в карточке заказа, клиент — нигде', async () => {
    const { id, plan } = await sold()
    succeeded(await save(form(id, { impressions: '31415' })))
    const read = (who: typeof manager) => as(who, () => orderPlan(plan.id))
    const staff = await read(manager)
    assert.equal(staff!.items[0].services[0].facts![0].impressions, 31_415)
    const own = await read(client.user)
    assert.equal(own!.items[0].services[0].facts, null)
    assert.doesNotMatch(JSON.stringify(own), /31.?415|рекламный сервер/)

    const fd = formData({
      requestKey: crypto.randomUUID(),
      orderId: plan.id,
      days: '90',
      note: '',
    })
    succeeded(await as(manager, () => createReport({}, fd)))
    const [report] = await getDb()
      .select()
      .from(clientReports)
      .where(eq(clientReports.orderId, plan.id))
    assert.doesNotMatch(JSON.stringify(report), /31.?415|рекламный сервер/)
  })

  it('закончившийся показ у заказа не просрочка', async () => {
    const { plan } = await sold({ end: addDays(today, -1) })
    const card = await as(client.user, () => orderPlan(plan.id))
    const { overdue, nextDate, ended } = card!.summary
    assert.deepEqual([overdue, nextDate, ended], [false, null, 1])
  })
})

describe('календарь «Баннеры»', () => {
  const read = (who: typeof manager, from = START, to = END) =>
    as(who, () => bannerSales(from, to))
  const saleOf = async (who: typeof manager, id: string) =>
    (await read(who)).flatMap((p) => p.booked).find((s) => s.id === id)!

  it('рекламодателю закрыт', async () => {
    await forbidden(client.user, () => bannerSales(START, END))
  })

  it('все сотрудники видят продажу без сумм; заказ и факт — по правам', async () => {
    const { id, plan } = await sold()
    const cases = [
      ['admin', true, true],
      ['director', true, true],
      ['finance', true, false],
      ['viewer', true, false],
      ['editor', false, true],
      ['data', false, true],
    ] as const
    const check = async (
      who: typeof manager,
      order: boolean,
      fact: boolean,
      name: string,
    ) => {
      const sale = await saleOf(who, id)
      assert.equal(sale.client, client.name, name)
      assert.equal(sale.load, 100_000, name)
      assert.deepEqual(
        sale.order,
        order ? { id: plan.id, number: plan.order.number } : null,
        name,
      )
      assert.equal(sale.canFact, fact, name)
      const all = JSON.stringify(await read(who))
      assert.doesNotMatch(all, /271.?828|amount|price|paid/, name)
      if (!order) assert.ok(!all.includes(plan.id), name)
    }
    for (const [role, order, fact] of cases) {
      await check(await person(role), order, fact, role)
    }
    await check(manager, true, true, 'свой менеджер')
    await check(stranger, false, false, 'чужой менеджер')
  })

  it('период: крайние дни входят, соседние — нет', async () => {
    const { id } = await sold()
    const has = async (from: string, to: string) =>
      (await read(manager, from, to))
        .flatMap((p) => p.booked)
        .some((s) => s.id === id)
    assert.equal(await has(END, addDays(END, 5)), true)
    assert.equal(await has(addDays(END, 1), addDays(END, 5)), false)
    assert.equal(await has(addDays(START, -5), START), true)
    assert.equal(await has(addDays(START, -5), addDays(START, -1)), false)
  })

  it('отключённое место видно, только пока на нём есть проданное', async () => {
    const [{ place }, empty] = [await sold(), await pool()]
    await getDb().update(bannerPools).set({ isActive: false })
    const ids = (await read(manager)).map((p) => p.id)
    await getDb().update(bannerPools).set({ isActive: true })
    assert.ok(ids.includes(place.id))
    assert.ok(!ids.includes(empty.id))
  })

  it('заменённая ёмкость в расчёт не идёт', async () => {
    const place = await pool(5000)
    await getDb()
      .update(bannerCapacity)
      .set({ voidedAt: new Date(), voidedBy: 'тест' })
      .where(eq(bannerCapacity.poolId, place.id))
    const found = (await read(manager)).find((p) => p.id === place.id)!
    assert.deepEqual(found.capacity, [])
  })

  const days = monthWeeks(today)
    .flat()
    .filter((d) => d.slice(0, 7) === today.slice(0, 7))
  const html = (places: Awaited<ReturnType<typeof read>>, canSetUp = false) =>
    renderToStaticMarkup(
      createElement(
        SearchParamsContext.Provider,
        { value: new URLSearchParams({ format: 'площадка' }) },
        createElement(BannerCalendar, {
          anchor: today,
          today,
          days,
          places,
          canSetUp,
        }),
      ),
    ).replace(/\u00a0|\u202f/g, ' ')

  it('площадка «Слотов» остаётся в ссылках экрана', () => {
    const links = [...html([]).matchAll(/href="(\/calendar[^"]*)"/g)]
    assert.equal(links.length, 4)
    for (const [, href] of links) {
      const { searchParams } = new URL(
        href.replaceAll('&amp;', '&'),
        'http://x',
      )
      assert.equal(searchParams.get('format'), 'площадка')
    }
  })

  it('экран: пустые состояния — словами, перепродажа видна', async () => {
    assert.match(html([]), /Действующих мест для баннеров нет/)
    assert.doesNotMatch(html([]), /directory\/banners/)
    assert.match(html([], true), /directory\/banners/)

    const bare = await pool(null)
    const { place } = await sold()
    // Ёмкость уменьшили ниже проданного.
    await getDb()
      .update(bannerCapacity)
      .set({ impressions: 1 })
      .where(eq(bannerCapacity.poolId, place.id))
    const all = await read(manager, days[0], days[days.length - 1])
    const only = (placeId: string) => html(all.filter((p) => p.id === placeId))
    assert.match(only(bare.id), /Ёмкость на этот месяц не внесена/)
    assert.match(only(bare.id), /В этом месяце показов нет/)
    assert.match(only(place.id), /Перепродано на/)
    assert.match(only(place.id), /Показы ещё не внесены/)
  })
})

it('у позиции с баннером снимок услуг не тронут', async () => {
  // Факт пишется в свою таблицу: строка услуги, а с ней ёмкость, прежние.
  const { id } = await sold()
  const row = () =>
    getDb().select().from(orderServices).where(eq(orderServices.id, id))
  const was = await row()
  succeeded(await save(form(id)))
  assert.deepEqual(await row(), was)
})
