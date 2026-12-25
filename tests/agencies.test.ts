import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { eq } from 'drizzle-orm'
import { getDb } from '@/db'
import {
  advertisers,
  agencyBrands,
  bookingFacts,
  bookings,
  contracts,
  orders,
  paymentAllocations,
  payments,
} from '@/db/schema'
import { createAdvertiser, updateAdvertiser } from '@/app/actions/advertisers'
import { closeLink, linkBrand } from '@/app/actions/agencies'
import {
  createBooking,
  deleteBooking,
  updateBooking,
} from '@/app/actions/bookings'
import { uploadMaterial } from '@/app/actions/materials'
import { addOrderItem, createOrder } from '@/app/actions/orders'
import { GET } from '@/app/api/files/route'
import { POST } from '@/app/api/files/upload/route'
import {
  bookingsBetween,
  feedBookings,
  listedBookings,
} from '@/lib/data/bookings'
import { advertiserOptions, listAdvertisers } from '@/lib/data/advertisers'
import { contractOptions } from '@/lib/data/contracts'
import { listFacts } from '@/lib/data/facts'
import { contractFinance, financeRows } from '@/lib/data/finance'
import { listOrders } from '@/lib/data/orders'
import { listPayments } from '@/lib/data/payments'
import { listPlans, orderPlan } from '@/lib/data/plans'
import { addDays, todayTashkent } from '@/lib/week'
import {
  agency,
  as,
  bookingForm,
  bookingRow,
  brand,
  changesNothing,
  day,
  during,
  file,
  forbidden,
  format,
  formData,
  itemForm,
  orderForm,
  payIn,
  person,
  placed,
  setupStand,
  single,
  slot,
  succeeded,
} from './db/stand'

type Client = Awaited<ReturnType<typeof brand>>

let manager: Awaited<ReturnType<typeof person>>
setupStand(async () => {
  manager = await person('manager')
})

const today = todayTashkent()

const linkForm = (a: Client, b: Client, more: Record<string, string> = {}) =>
  formData({ agencyId: a.id, brandId: b.id, startDate: today, ...more })
const link = (fd: FormData) => as(manager, () => linkBrand({}, fd))
const close = (id: string, endDate: string) =>
  as(manager, () => closeLink({}, formData({ id, endDate })))

/** Бренд и агентство, которое ведёт его в этот период. */
async function linked(
  startDate = addDays(today, -10),
  endDate: string | null = null,
) {
  const [media, client] = [await agency(), await brand()]
  const [row] = await getDb()
    .insert(agencyBrands)
    .values({
      agencyId: media.id,
      brandId: client.id,
      startDate,
      endDate,
      createdBy: 'тест',
    })
    .returning()
  /** Бренд, который размещают по договору агентства. */
  const buyer = { id: client.id, contract: media.contract }
  return { media, client, link: row, buyer }
}

const order = async (buyer: { id: string; contract: { id: string } }) => {
  const fd = orderForm(buyer, manager, [slot(await format(), day(0))])
  return () => as(manager, () => createOrder({}, fd))
}

const VIA_AGENCY = /через агентство/
const READS_ONLY = /только смотрит/
const NOT_LED = /сейчас не ведёт этот бренд/

describe('заказ через агентство', () => {
  it('бренд размещается по договору агентства', async () => {
    const { client, media, buyer } = await linked()
    const plan = await placed(buyer, manager, [slot(await format(), day(0))])
    assert.equal(plan.order.advertiserId, client.id)
    assert.equal(plan.order.contractId, media.contract.id)
    assert.equal(plan.slots[0].advertiserId, client.id)
    assert.equal(plan.slots[0].contractId, media.contract.id)
  })

  it('связь действует и в последний свой день', async () => {
    succeeded(await (await order((await linked(today, today)).buyer))())
  })

  for (const [name, start, end] of [
    ['закончилась вчера', addDays(today, -10), addDays(today, -1)],
    ['начнётся завтра', addDays(today, 1), null],
  ] as const) {
    it(`связь ${name} — заказа нет`, async () => {
      const { errors } = await changesNothing(
        await order((await linked(start, end)).buyer),
      )
      assert.match(errors?.contractId ?? '', NOT_LED)
    })
  }

  it('чужой бренд и договор другого бренда не подходят', async () => {
    const { media, client } = await linked()
    const other = await brand()
    const strange = await changesNothing(
      await order({ id: other.id, contract: media.contract }),
    )
    assert.match(strange.errors?.contractId ?? '', NOT_LED)
    const wrong = await changesNothing(
      await order({ id: client.id, contract: other.contract }),
    )
    assert.match(wrong.errors?.contractId ?? '', /не найден/)
  })

  it('само агентство брендом не выбрать', async () => {
    const { errors } = await changesNothing(await order(await agency()))
    assert.match(errors?.advertiserId ?? '', /Это агентство/)
  })

  it('отключённое агентство новых заказов не получает', async () => {
    const { media, buyer } = await linked()
    await getDb()
      .update(advertisers)
      .set({ status: 'paused' })
      .where(eq(advertisers.id, media.id))
    const { errors } = await changesNothing(await order(buyer))
    assert.match(errors?.contractId ?? '', /Агентство отключено/)
  })

  it('связь закрыли: публикацию правим, новую позицию не продаём', async () => {
    const { buyer, link: row } = await linked()
    const plan = await placed(buyer, manager, [slot(await format(), day(0))])
    const loose = await single(buyer, (await format()).id, {
      managerId: manager.id,
    })
    succeeded(await close(row.id, addDays(today, -1)))

    for (const b of [plan.slots[0], loose]) {
      const fd = bookingForm(b, { comment: 'Новый комментарий' })
      succeeded(await as(manager, () => updateBooking({}, fd)))
      assert.equal((await bookingRow(b.id)).comment, 'Новый комментарий')
    }
    const more = itemForm(plan.id, slot(await format(), day(1)))
    const { error } = await changesNothing(() =>
      as(manager, () => addOrderItem({}, more)),
    )
    assert.match(error ?? '', NOT_LED)
  })
})

describe('рекламодатель и договор агентства', () => {
  /** Заявка бренда из кабинета по этому договору. */
  const request = async (client: Client, contractId: string) =>
    formData({
      date: day(0),
      time: '12:00',
      formatId: (await format()).id,
      advertiserId: client.id,
      contractId,
      campaignName: 'Весна',
    })

  it('по своему договору бронирует, по договору агентства — нет', async () => {
    const { client, media } = await linked()
    const own = await request(client, client.contract.id)
    succeeded(await as(client.user, () => createBooking({}, own)))

    const foreign = await request(client, media.contract.id)
    const { errors } = await changesNothing(() =>
      as(client.user, () => createBooking({}, foreign)),
    )
    // Про агентство в ответе ни слова: договор чужой.
    assert.equal(errors?.contractId, 'Договор не найден у этого рекламодателя')
  })

  it('заявку по договору агентства не правит, даже «Отправлен»', async () => {
    const { client, buyer } = await linked()
    const sent = await single(buyer, (await format()).id, { status: 'sent' })
    const fd = bookingForm(sent, { comment: 'Моё' })
    const { error } = await changesNothing(() =>
      as(client.user, () => updateBooking({}, fd)),
    )
    assert.match(error ?? '', VIA_AGENCY)
  })

  it('агентство само не бронирует', async () => {
    const media = await agency()
    const fd = await request(media, media.contract.id)
    const { error } = await changesNothing(() =>
      as(media.user, () => createBooking({}, fd)),
    )
    assert.match(error ?? '', READS_ONLY)
  })
})

describe('связи', () => {
  const linksOf = (a: Client) =>
    getDb().select().from(agencyBrands).where(eq(agencyBrands.agencyId, a.id))

  it('бренд добавляют, связь закрывают последним днём', async () => {
    const [media, client] = [await agency(), await brand()]
    succeeded(await link(linkForm(media, client)))
    const [row] = await linksOf(media)
    assert.equal(row.startDate, today)
    assert.equal(row.endDate, null)
    assert.equal(row.createdBy, manager.name)

    const early = await changesNothing(() => close(row.id, addDays(today, -1)))
    assert.match(early.errors?.endDate ?? '', /Раньше начала/)
    succeeded(await close(row.id, today))
    assert.equal((await linksOf(media))[0].endDate, today)
    const again = await changesNothing(() => close(row.id, addDays(today, 5)))
    assert.match(again.error ?? '', /уже закрыта/)
  })

  it('два клика сразу — одна связь', async () => {
    const [media, client] = [await agency(), await brand()]
    const both = await Promise.all([
      link(linkForm(media, client)),
      link(linkForm(media, client)),
    ])
    assert.equal(both.filter((s) => s.ok).length, 1)
    assert.equal((await linksOf(media)).length, 1)
  })

  it('дни не пересекаются; бренд ведут и два агентства сразу', async () => {
    const { media, client } = await linked(today, addDays(today, 5))
    const same = await changesNothing(() =>
      link(linkForm(media, client, { startDate: addDays(today, 5) })),
    )
    assert.match(same.errors?.brandId ?? '', /уже ведёт/)
    succeeded(
      await link(linkForm(media, client, { startDate: addDays(today, 6) })),
    )
    succeeded(await link(linkForm(await agency(), client)))
  })

  it('агентство с агентством и бренд с брендом не связать', async () => {
    const [media, client] = [await agency(), await brand()]
    const pairs = [
      [media, await agency()],
      [client, await brand()],
      [media, media],
    ]
    for (const [a, b] of pairs) {
      const state = await changesNothing(() => link(linkForm(a, b)))
      assert.ok(!state.ok)
    }
    const back = linkForm(media, client, { endDate: addDays(today, -1) })
    const { errors } = await changesNothing(() => link(back))
    assert.match(errors?.endDate ?? '', /раньше начала/)
  })

  it('связи меняют только admin и manager', async () => {
    const { media, link: row } = await linked()
    const client = await brand()
    for (const who of [await person('viewer'), media.user, client.user]) {
      await forbidden(who, () => linkBrand({}, linkForm(media, client)))
      await forbidden(who, () =>
        closeLink({}, formData({ id: row.id, endDate: today })),
      )
    }
  })
})

it('вид клиента задают при создании, правка его не меняет', async () => {
  const fields = { name: 'Медиа Плюс', status: 'active', color: '#0E7745' }
  succeeded(
    await as(manager, () =>
      createAdvertiser({}, formData({ ...fields, kind: 'agency' })),
    ),
  )
  const read = async () =>
    (
      await getDb()
        .select()
        .from(advertisers)
        .where(eq(advertisers.name, fields.name))
    )[0]
  const { id, kind } = await read()
  assert.equal(kind, 'agency')
  succeeded(
    await as(manager, () =>
      updateAdvertiser({}, formData({ ...fields, id, kind: 'brand' })),
    ),
  )
  assert.equal((await read()).kind, 'agency')
})

/* ------------------------------ кто что видит ------------------------------ */

/** Публикация и заказ по одному договору; суммы и подписи — приметные. */
async function sale(
  buyer: { id: string; contract: { id: string } },
  mark: string,
  sum: number,
) {
  const db = getDb()
  const scan = { ...file(), pathname: `contracts/${mark}.pdf` }
  await db
    .update(contracts)
    .set({ number: `НОМЕР-${mark}`, discount: '33.33', file: scan })
    .where(eq(contracts.id, buyer.contract.id))
  const post = await single(buyer, (await format()).id, {
    amount: String(sum),
    comment: `КОММЕНТАРИЙ-${mark}`,
    campaignName: `Кампания ${mark}`,
    status: 'sent',
    managerId: manager.id,
    file: { ...file(), pathname: `bookings/${mark}.mp4` },
  })
  await db.insert(bookingFacts).values({
    bookingId: post.id,
    outcome: 'missed',
    screenshot: { ...file(), pathname: `facts/${mark}.png` },
    createdBy: 'стыковка',
  })
  const plan = await placed(buyer, manager, [slot(await format(), day(0))])
  await db
    .update(orders)
    .set({ comment: `ЗАКАЗ-${mark}` })
    .where(eq(orders.id, plan.id))
  // Поступление больше зачёта: остаток виден как аванс договора.
  const [payment] = await db
    .insert(payments)
    .values({
      contractId: buyer.contract.id,
      amount: String(sum + 1000),
      paidAt: new Date(),
      comment: `ОПЛАТА-${mark}`,
      requestKey: crypto.randomUUID(),
      createdBy: 'касса',
    })
    .returning()
  await db.insert(paymentAllocations).values({
    paymentId: payment.id,
    bookingId: post.id,
    amount: '777',
    createdBy: 'касса',
  })
  return {
    post,
    plan,
    contractId: buyer.contract.id,
    slots: [post.id, plan.slots[0].id],
    /** Условия сделки: их видит только сторона договора. */
    terms: [
      buyer.contract.id,
      `НОМЕР-${mark}`,
      `contracts/${mark}.pdf`,
      `КОММЕНТАРИЙ-${mark}`,
      `ЗАКАЗ-${mark}`,
      `ОПЛАТА-${mark}`,
      String(sum),
      String(sum + 1000),
      String(sum + 1000 - 777),
      plan.id,
      plan.items[0].id,
    ],
    files: {
      contract: `contracts/${mark}.pdf`,
      material: `bookings/${mark}.mp4`,
      screenshot: `facts/${mark}.png`,
    },
  }
}

type Sale = Awaited<ReturnType<typeof sale>>

/** Бренд продаётся сам и через два агентства сразу. */
async function market() {
  const { media: a, client: cola } = await linked()
  const b = await agency()
  await getDb().insert(agencyBrands).values({
    agencyId: b.id,
    brandId: cola.id,
    startDate: today,
    createdBy: 'тест',
  })
  const mark = crypto.randomUUID().slice(0, 8)
  return {
    a,
    b,
    cola,
    mark,
    own: await sale(cola, `${mark}-бренд`, 1_234_567),
    viaA: await sale(
      { id: cola.id, contract: a.contract },
      `${mark}-А`,
      7_654_321,
    ),
    viaB: await sale(
      { id: cola.id, contract: b.contract },
      `${mark}-Б`,
      9_182_736,
    ),
  }
}

const ALL = { status: 'all', page: 1 } as const

/** Всё, что кабинет отдаёт этому человеку, — по каждому входу отдельно. */
const cabinet = (user: Client['user'], sales: Sale[]) =>
  as(user, async () => ({
    calendar: await bookingsBetween(day(0), day(0)),
    list: await listedBookings(day(0), day(0)),
    feed: await feedBookings(today, 20, 20),
    orders: await listOrders(ALL),
    plans: await listPlans({ page: 1 }),
    cards: await Promise.all(sales.map((s) => orderPlan(s.plan.id))),
    finance: await financeRows(),
    contracts: await Promise.all(
      sales.map((s) => contractFinance(s.contractId)),
    ),
    payments: await listPayments(undefined),
    options: await contractOptions(),
  }))

/** Ни в одном ответе нет ни одной из этих строк. */
function hides(seen: Awaited<ReturnType<typeof cabinet>>, secrets: string[]) {
  for (const [where, answer] of Object.entries(seen)) {
    const json = JSON.stringify(answer)
    for (const secret of secrets) {
      assert.ok(!json.includes(secret), `${where}: видно ${secret}`)
    }
  }
}

const ids = (rows: { id: string }[]) => rows.map((r) => r.id).sort()

describe('кабинет', () => {
  it('бренд видит публикации агентств, но не их условия', async () => {
    const { a, b, cola, own, viaA, viaB } = await market()
    const sales = [own, viaA, viaB]
    const seen = await cabinet(cola.user, sales)
    hides(seen, [
      ...viaA.terms,
      ...viaB.terms,
      // Имя в кавычках: «Бренд 5» — ещё и начало «Бренд 55».
      JSON.stringify(a.name),
      JSON.stringify(b.name),
      a.id,
      b.id,
    ])

    const mine = sales.flatMap((s) => s.slots).sort()
    assert.deepEqual(ids(seen.list.rows), mine)
    assert.deepEqual(ids(seen.feed.rows), mine)
    assert.deepEqual(ids(seen.orders.rows), mine)
    const via = seen.list.rows.find((r) => r.id === viaA.post.id)
    assert.equal(via?.moneyHidden, true)
    assert.equal(via?.campaignName, viaA.post.campaignName)
    assert.ok(via?.fact)

    // Итоги — только по своему договору: по разнице сумм агентства не узнать.
    assert.equal(seen.orders.stats.events, 6)
    assert.equal(seen.orders.stats.total, 1_234_567 + 500_000)
    assert.equal(seen.orders.stats.paid, 777)
    assert.equal(seen.orders.stats.remaining, 1_234_567 + 500_000 - 777)
    assert.deepEqual(ids(seen.plans.rows), [own.plan.id])
    assert.equal(seen.plans.total, 1)
    assert.deepEqual(seen.cards.slice(1), [null, null])
    assert.deepEqual(seen.contracts.slice(1), [null, null])
    // Свои условия на месте.
    assert.equal(seen.cards[0]?.id, own.plan.id)
    assert.equal(seen.contracts[0]?.id, own.contractId)
    assert.equal(seen.payments.length, 1)
  })

  it('агентство видит всё по своим договорам и ничего чужого', async () => {
    const { a, b, own, viaA, viaB } = await market()
    const seen = await cabinet(a.user, [own, viaA, viaB])
    hides(seen, [
      JSON.stringify(b.name),
      b.id,
      ...own.terms,
      ...viaB.terms,
      own.post.campaignName,
      viaB.post.campaignName,
    ])
    const mine = [...viaA.slots].sort()
    assert.deepEqual(ids(seen.list.rows), mine)
    assert.deepEqual(ids(seen.feed.rows), mine)
    assert.deepEqual(ids(seen.orders.rows), mine)
    assert.deepEqual(ids(seen.plans.rows), [viaA.plan.id])
    assert.equal(seen.cards[1]?.id, viaA.plan.id)
    assert.equal(seen.contracts[1]?.id, viaA.contractId)
    assert.equal(seen.orders.stats.total, 7_654_321 + 500_000)
    assert.equal(seen.payments[0].amount, '7655321.00')
    assert.equal(seen.finance.length, 1)
    // Чужое время в календаре занято — и только.
    const foreign = seen.calendar.filter((r) => !mine.includes(r.id))
    assert.ok(foreign.length >= 4)
    assert.ok(foreign.every((r) => r.masked && !r.advertiserId))
    const post = seen.calendar.find((r) => r.id === viaA.post.id)
    assert.equal(post?.moneyHidden, false)
    assert.equal(Number(post?.amount), 7_654_321)
  })

  it('поиск бренда не подтверждает договор и комментарий агентства', async () => {
    const { cola, a, mark, viaA } = await market()
    const find = (user: Client['user'], q: string) =>
      as(user, async () => {
        const list = await listOrders({ ...ALL, q })
        const plans = await listPlans({ q, page: 1 })
        return [list.total, list.counts.all, list.stats.events, plans.total]
      })
    for (const secret of [`НОМЕР-${mark}-А`, `КОММЕНТАРИЙ-${mark}-А`]) {
      assert.deepEqual(await find(cola.user, secret), [0, 0, 0, 0], secret)
      assert.ok((await find(a.user, secret))[0] > 0, secret)
    }
    assert.equal((await find(cola.user, `НОМЕР-${mark}-бренд`))[0], 2)
    assert.equal((await find(cola.user, viaA.post.campaignName))[0], 1)
  })

  it('клиент без бренда не видит ничего', async () => {
    const { own, viaA } = await market()
    const nobody = await person('advertiser')
    const seen = await cabinet(nobody, [own, viaA])
    hides(seen, [...own.terms, ...viaA.terms, own.post.campaignName])
    assert.deepEqual(seen.list.rows, [])
    assert.equal(seen.orders.stats.events, 0)
  })

  it('файлы: договор — его стороне, материал — ещё и бренду', async () => {
    const { a, b, cola, viaA } = await market()
    const open = async (user: Client['user'], path: string) =>
      (
        await as(user, () =>
          GET(new Request(`http://x/api/files?path=${encodeURI(path)}`)),
        )
      ).status
    const { contract, material, screenshot } = viaA.files
    for (const [path, agencyA, agencyB, brandUser] of [
      [contract, 200, 403, 403],
      [material, 200, 403, 200],
      [screenshot, 200, 403, 200],
    ] as const) {
      assert.equal(await open(a.user, path), agencyA, path)
      assert.equal(await open(b.user, path), agencyB, path)
      assert.equal(await open(cola.user, path), brandUser, path)
    }
  })
})

describe('менять публикацию через агентство', () => {
  const upload = (id: string) =>
    formData({ bookingId: id, file: JSON.stringify(file()) })

  /** Правка, перевод на свой договор, отмена и загрузка. */
  const attempts = (
    user: Client['user'],
    b: typeof bookings.$inferSelect,
    ownContract: string,
  ) => [
    () => as(user, () => updateBooking({}, bookingForm(b, { time: '15:00' }))),
    () =>
      as(user, () =>
        updateBooking({}, bookingForm(b, { contractId: ownContract })),
      ),
    () => as(user, () => deleteBooking(b.id)),
    () => as(user, () => uploadMaterial({}, upload(b.id))),
  ]

  it('бренд и агентство не могут, даже пока «Отправлен»', async () => {
    const { media, client, buyer } = await linked()
    const sent = await single(buyer, (await format()).id, { status: 'sent' })
    for (const [user, why] of [
      [client.user, VIA_AGENCY],
      [media.user, READS_ONLY],
    ] as const) {
      for (const act of attempts(user, sent, client.contract.id)) {
        const { error } = await changesNothing(act)
        assert.match(error ?? '', why)
      }
    }
  })

  it('свою заявку бренд правит, дополняет и отменяет', async () => {
    const { client } = await linked()
    const sent = await single(client, (await format()).id, { status: 'sent' })
    const [edit, , remove, attach] = attempts(
      client.user,
      sent,
      client.contract.id,
    )
    succeeded(await edit())
    succeeded(await attach())
    succeeded(await remove())
  })

  for (const [i, name] of [
    [0, 'правил'],
    [2, 'отменял'],
    [3, 'загружал'],
  ] as const) {
    it(`договор сменили на агентский, пока бренд ${name}`, async () => {
      const { media, client } = await linked()
      const sent = await single(client, (await format()).id, { status: 'sent' })
      const state = await during(
        async (tx) => {
          await tx.query('update bookings set contract_id = $1 where id = $2', [
            media.contract.id,
            sent.id,
          ])
          await payIn(tx, sent.id)
        },
        attempts(client.user, sent, client.contract.id)[i],
      )
      assert.ok(!state.ok)
      // Про оплату агентства в отказе ни слова.
      assert.doesNotMatch(JSON.stringify(state), /оплат/i)
      const after = await bookingRow(sent.id)
      assert.equal(after.contractId, media.contract.id)
      assert.equal(after.time, sent.time)
      assert.equal(after.file, null)
    })
  }

  it('разрешение на загрузку файла: бренду — да, агентству — нет', async () => {
    process.env.BLOB_READ_WRITE_TOKEN = 'vercel_blob_rw_test_secret'
    const { media, client } = await linked()
    const ask = (user: Client['user']) =>
      as(user, () =>
        POST(
          new Request('http://x/api/files/upload', {
            method: 'POST',
            body: JSON.stringify({
              type: 'blob.generate-client-token',
              payload: {
                pathname: 'bookings/video.mp4',
                multipart: false,
                clientPayload: null,
              },
            }),
          }),
        ),
      )
    assert.equal((await ask(client.user)).status, 200)
    const refused = await ask(media.user)
    assert.equal(refused.status, 400)
    assert.match((await refused.json()).error, /Нет прав/)
  })
})

/* ------------------------------ экраны сотрудников ------------------------------ */

describe('экраны сотрудников', () => {
  const contractRow = async (id: string) =>
    (await as(manager, contractOptions)).find((c) => c.id === id)

  it('договор агентства предлагают брендам, которые оно ведёт сегодня', async () => {
    const { media, client, link: open } = await linked()
    const [later, past] = [await brand(), await brand()]
    await getDb()
      .insert(agencyBrands)
      .values([
        {
          agencyId: media.id,
          brandId: later.id,
          startDate: addDays(today, 1),
          createdBy: 'тест',
        },
        {
          agencyId: media.id,
          brandId: past.id,
          startDate: addDays(today, -9),
          endDate: addDays(today, -1),
          createdBy: 'тест',
        },
      ])
    const row = await contractRow(media.contract.id)
    assert.equal(row?.agencyName, media.name)
    assert.deepEqual(row?.brandIds, [client.id])
    assert.deepEqual(
      row?.ledBrandIds.toSorted(),
      [client.id, later.id, past.id].sort(),
    )
    const own = await contractRow(client.contract.id)
    assert.deepEqual([own?.agencyName, own?.brandIds], [null, []])

    // Закрыли вчерашним днём — из форм договор ушёл, в фильтрах остался.
    succeeded(await close(open.id, addDays(today, -1)))
    const closed = await contractRow(media.contract.id)
    assert.deepEqual(closed?.brandIds, [])
    assert.equal(closed?.ledBrandIds.length, 3)
  })

  it('договор отключённого агентства в формах не предлагают', async () => {
    const { media, client } = await linked()
    await getDb()
      .update(advertisers)
      .set({ status: 'paused' })
      .where(eq(advertisers.id, media.id))
    const row = await contractRow(media.contract.id)
    assert.deepEqual([row?.brandIds, row?.ledBrandIds], [[], [client.id]])
  })

  it('в списках видно, кто агентство и с кем связан', async () => {
    const { media, client, link: open } = await linked()
    const [options, rows] = await as(manager, () =>
      Promise.all([advertiserOptions(), listAdvertisers()]),
    )
    const kind = (id: string) => options.find((o) => o.id === id)?.kind
    assert.deepEqual([kind(media.id), kind(client.id)], ['agency', 'brand'])
    const links = (id: string) => rows.find((r) => r.id === id)?.links
    const { id, startDate, endDate } = open
    assert.deepEqual(links(media.id), [
      { id, name: client.name, startDate, endDate },
    ])
    assert.deepEqual(links(client.id), [
      { id, name: media.name, startDate, endDate },
    ])
  })

  it('заказ, бронь и «Финансы» называют агентство и бренд', async () => {
    const { a, cola, own, viaA } = await market()
    await as(manager, async () => {
      const names = async (s: Sale) => [
        (await orderPlan(s.plan.id))?.agencyName,
        (await orderPlan(s.plan.id))?.items[0].slots[0].agencyName,
        (
          await listPlans({ q: String(s.plan.order.number), page: 1 })
        ).rows.find((r) => r.id === s.plan.id)?.agencyName,
      ]
      assert.deepEqual(await names(viaA), [a.name, a.name, a.name])
      assert.deepEqual(await names(own), [null, null, null])

      const rows = await financeRows()
      const money = (id: string) => {
        const row = rows.find((r) => r.contractId === id)
        return [row?.advertiserName, row?.isAgency, row?.brands]
      }
      assert.deepEqual(money(viaA.contractId), [a.name, true, cola.name])
      assert.deepEqual(money(own.contractId), [cola.name, false, ''])
      // Подпись бренда строк не размножает: сумма прежняя.
      const total = rows.find((r) => r.contractId === viaA.contractId)?.total
      assert.equal(total, 7_654_321 + 500_000)

      const finance = await contractFinance(viaA.contractId)
      assert.equal(finance?.isAgency, true)
      assert.deepEqual(
        finance?.orders.map((o) => o.brand),
        [cola.name],
      )
      assert.equal(finance?.slots[0].advertiserName, cola.name)
    })
  })

  it('«Стыковка» по агентству — все его бренды, но не их прямые брони', async () => {
    const { media, client, buyer } = await linked()
    const second = await brand()
    const past = { date: addDays(today, -2) }
    const post = async (to: typeof buyer) =>
      (await single(to, (await format()).id, past)).id
    const via = [
      await post(buyer),
      await post({ id: second.id, contract: media.contract }),
    ]
    const direct = await post(client)
    const found = (advertiserId: string) =>
      as(manager, async () =>
        ids((await listFacts({ advertiserId, page: 1 })).rows),
      )
    assert.deepEqual(await found(media.id), via.toSorted())
    assert.deepEqual(await found(client.id), [via[0], direct].sort())
  })
})
