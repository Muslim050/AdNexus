import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { eq } from 'drizzle-orm'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { getDb } from '@/db'
import { offers, orders, prices, seller } from '@/db/schema'
import { acceptOffer, createOffer, voidOffer } from '@/app/actions/offers'
import { cancelOrder, createOrder } from '@/app/actions/orders'
import { OfferPage } from '@/components/offers/OfferPage'
import { offerPositions, toRequest } from '@/components/orders/orderForm'
import { listOffers, offerToOrder, openedOffer } from '@/lib/data/offers'
import { orderCatalog } from '@/lib/data/orderCatalog'
import { readPercent } from '@/lib/forms'
import { offerQuote } from '@/lib/offers'
import { unitCount } from '@/lib/packages'
import { formatDay } from '@/lib/dates'
import type { Role } from '@/lib/roles'
import { addDays, todayTashkent } from '@/lib/week'
import {
  as,
  assign,
  brand,
  changesNothing,
  day,
  during,
  forbidden,
  formData,
  format,
  orderForm,
  orderRows,
  pack,
  person,
  setupStand,
  slot,
  succeeded,
} from './db/stand'

/* КП: цены, версии, согласие клиента и переход к заказу. */

type Person = Awaited<ReturnType<typeof person>>
type Client = Awaited<ReturnType<typeof brand>>
const staff = {} as Record<Role, Person>
let other: Person
let post: Awaited<ReturnType<typeof format>>
setupStand(async () => {
  for (const role of [
    'admin',
    'director',
    'manager',
    'finance',
    'editor',
    'viewer',
  ] as const) {
    staff[role] = await person(role)
  }
  other = await person('manager')
  post = await format()
  await getDb()
    .insert(seller)
    .values({ legalName: 'ООО', requisites: 'ИНН', updatedBy: 'тест' })
})

const today = todayTashkent()
const mine = async (lead: Person = staff.manager) => {
  const client = await brand()
  await assign(client, lead)
  return client
}
/** Две публикации по 1 000 000 со скидкой 10 %: 1 800 000. */
const form = (more: Record<string, string> = {}) =>
  formData({
    requestKey: crypto.randomUUID(),
    replaces: '',
    advertiserId: 'new',
    clientName: 'Новый',
    campaignName: 'Весна',
    start: day(0),
    validUntil: addDays(today, 14),
    discount: '10',
    note: '',
    total: '1800000.00',
    positions: JSON.stringify([
      { row: 0, kind: 'format', id: post.id, quantity: '2', amount: '' },
    ]),
    ...more,
  })
const create = (who: Person, more?: Record<string, string>) =>
  as(who, () => createOffer({}, form(more)))
const listed = (who: Person = staff.admin) => as(who, listOffers)
const made = async (more?: Record<string, string>, who = staff.manager) => {
  succeeded(await create(who, more))
  return (await listed(who))[0]
}
const accept = (id: string, who = staff.manager, acceptedNote = 'письмо') =>
  as(who, () => acceptOffer({}, formData({ id, acceptedNote })))
const open = (href: string) => {
  const [, , id, key] = href.split('/')
  return openedOffer(id, key)
}
const ordering = (
  client: Client,
  offerId: string,
  more: Record<string, string> = {},
) =>
  orderForm(client, staff.manager, [slot(post, day(0))], { offerId, ...more })
let shift = 0
const place = (client: Client, offerId: string, who = staff.manager) =>
  as(who, () =>
    createOrder(
      {},
      orderForm(client, staff.manager, [slot(post, day(10 + shift++))], {
        offerId,
      }),
    ),
  )

describe('составление', () => {
  it('цены и скидку считает сервер на день начала', async () => {
    const offer = await made()
    assert.equal(offer.total, 1_800_000)
    const [saved] = await getDb()
      .select({ data: offers.data })
      .from(offers)
      .where(eq(offers.id, offer.id))
    assert.equal(saved.data.rows[0].quantity, unitCount(2, post.unit))
    assert.equal(offer.client, 'Новый')
    // Прайс изменился — выданное прежнее, а форма со старым итогом не пройдёт.
    const [price] = await getDb()
      .insert(prices)
      .values({
        formatId: post.id,
        price: '2000000',
        validFrom: day(0),
        createdBy: 'прайс',
      })
      .returning()
    const stale = await changesNothing(() => create(staff.manager))
    assert.match(stale.error ?? '', /Прайс изменился/)
    // Размещение раньше новой цены идёт по старой.
    succeeded(await create(staff.manager, { start: day(-1) }))
    assert.equal(
      (await listed()).find((o) => o.id === offer.id)?.total,
      1_800_000,
    )
    await getDb().delete(prices).where(eq(prices.id, price.id))
  })

  it('на пакет и вписанную сумму скидка не действует', async () => {
    const bundle = await pack([post])
    const offer = await made({
      total: '3700000.00',
      positions: JSON.stringify([
        { row: 0, kind: 'package', id: bundle.id, quantity: '1', amount: '' },
        {
          row: 1,
          kind: 'format',
          id: post.id,
          quantity: '1',
          amount: '700 000',
        },
      ]),
    })
    assert.deepEqual(
      offer.rows.map((r) => [r.amount, r.manual]),
      [
        [3_000_000, false],
        [700_000, true],
      ],
    )
  })

  it('форма и сервер читают скидку одинаково', async () => {
    const catalog = await as(staff.manager, orderCatalog)
    const target = catalog.formats.find((f) => f.id === post.id)!
    for (const typed of ['12,345', '10%', '7.555']) {
      const { amount } = offerQuote(
        { kind: 'format', format: target },
        2,
        day(0),
        readPercent(typed) || 0,
        null,
      )
      succeeded(
        await create(staff.manager, {
          discount: typed,
          total: amount!.toFixed(2),
        }),
      )
    }
  })

  it('выходов — не больше, чем примет заказ', async () => {
    const many = (quantity: string) =>
      JSON.stringify(
        [0, 1].map((row) => ({
          row,
          kind: 'format',
          id: post.id,
          quantity,
          amount: '1000',
        })),
      )
    const refused = await changesNothing(() =>
      create(staff.manager, { positions: many('51'), total: '2000.00' }),
    )
    assert.match(refused.errors?.positions ?? '', /102/)
    succeeded(
      await create(staff.manager, { positions: many('50'), total: '2000.00' }),
    )
  })

  it('отказы называют поле', async () => {
    const fields = async (more: Record<string, string>) =>
      Object.keys(
        (await changesNothing(() => create(staff.manager, more))).errors ?? {},
      )
    assert.deepEqual(await fields({ advertiserId: '' }), ['advertiserId'])
    assert.deepEqual(await fields({ clientName: ' ' }), ['clientName'])
    assert.deepEqual(await fields({ start: '2026-02-31' }), ['start'])
    assert.deepEqual(await fields({ validUntil: addDays(today, -1) }), [
      'validUntil',
    ])
    assert.deepEqual(await fields({ discount: '101' }), ['discount'])
    assert.deepEqual(await fields({ positions: '[]' }), ['positions'])
    const off = await format({ isActive: false })
    assert.deepEqual(
      await fields({
        positions: JSON.stringify([
          { row: 3, kind: 'format', id: off.id, quantity: '1', amount: '' },
        ]),
      }),
      ['positions.3.target'],
    )
  })

  it('повтор второго КП не создаёт, а двое получают разные номера', async () => {
    const same = form()
    const before = (await listed()).length
    const lock = (tx: { query: (q: string) => Promise<unknown> }) =>
      tx.query(`select pg_advisory_xact_lock(hashtext('offers'))`)
    const run = (fds: FormData[]) =>
      during(
        lock,
        () =>
          Promise.all(
            fds.map((fd) => as(staff.manager, () => createOffer({}, fd))),
          ),
        fds.length,
      )
    ;(await run([same, same])).forEach(succeeded)
    assert.equal((await listed()).length, before + 1)
    ;(await run([form(), form()])).forEach(succeeded)
    const [a, b] = await listed()
    assert.notEqual(a.number, b.number)
  })
})

describe('чьё КП', () => {
  it('менеджеру — своих клиентов и свои; наблюдатель смотрит', async () => {
    const client = await mine()
    const forClient = await made({ advertiserId: client.id })
    const forNew = await made()
    const seen = async (who: Person) => (await listed(who)).map((o) => o.id)
    for (const who of [staff.manager, staff.viewer, staff.finance]) {
      const all = await seen(who)
      assert.ok(all.includes(forClient.id) && all.includes(forNew.id))
    }
    assert.deepEqual(await seen(other), [])
    // Клиента передали — с ним ушли и его КП.
    await assign(client, other)
    assert.deepEqual(await seen(other), [forClient.id])
    assert.ok(!(await seen(staff.manager)).includes(forClient.id))
  })

  it('КП без карточки остаётся за автором, кто бы его ни правил', async () => {
    const first = await made()
    succeeded(await create(staff.director, { replaces: first.id }))
    const [second] = await listed(staff.manager)
    assert.deepEqual([second.number, second.version], [first.number, 2])
    succeeded(await accept(second.id))
    // Клиента сменили на «нового» — КП у прежнего ответственного.
    const client = await mine()
    const named = await made({ advertiserId: client.id }, staff.director)
    succeeded(await create(staff.director, { replaces: named.id }))
    assert.equal((await listed(staff.manager))[0].version, 2)
  })

  it('чужое не изменить и чужому клиенту не составить', async () => {
    const client = await mine()
    const offer = await made({ advertiserId: client.id })
    const refuse = async (act: () => Promise<{ error?: string }>) =>
      assert.match((await changesNothing(act)).error ?? '', /клиент/i)
    await refuse(() => create(other, { advertiserId: client.id }))
    await refuse(() => create(other, { replaces: offer.id }))
    await refuse(() => accept(offer.id, other))
    await refuse(() => as(other, () => voidOffer(offer.id)))
    for (const role of ['finance', 'viewer', 'editor'] as const) {
      await forbidden(staff[role], () => createOffer({}, form()))
      await forbidden(staff[role], () => voidOffer(offer.id))
    }
    await forbidden(staff.editor, listOffers)
    await forbidden(client.user, listOffers)
  })
})

describe('согласие и версии', () => {
  it('принимают действующую последнюю версию и с основанием', async () => {
    const first = await made()
    const missing = await changesNothing(() =>
      accept(first.id, staff.manager, ' '),
    )
    assert.ok(missing.errors?.acceptedNote)
    const second = await made({ replaces: first.id })
    assert.deepEqual([second.number, second.version], [first.number, 2])
    assert.ok((await changesNothing(() => accept(first.id))).error, 'старая')

    const until = (validUntil: string) =>
      getDb().update(offers).set({ validUntil }).where(eq(offers.id, second.id))
    await until(addDays(today, -1))
    assert.ok((await changesNothing(() => accept(second.id))).error, 'срок')
    await until(today)
    succeeded(await accept(second.id))
    assert.ok((await changesNothing(() => accept(second.id))).error, 'повтор')
    // Принятое по сроку не гаснет, а новая версия требует нового согласия.
    await until(addDays(today, -1))
    assert.equal((await listed())[0].state, 'accepted')
    const third = await made({ replaces: second.id })
    assert.equal(third.state, 'open')
    assert.ok(
      (
        await changesNothing(() =>
          create(staff.manager, { replaces: first.id }),
        )
      ).error,
    )
    succeeded(await as(staff.manager, () => voidOffer(third.id)))
    assert.ok((await changesNothing(() => accept(third.id))).error)
    // Номер снят — и по старой ссылке клиенту не открывается.
    assert.equal(await open(second.href), null)
    assert.ok((await listed()).slice(0, 3).every((o) => !o.linkLive))
    assert.equal(
      (await as(staff.manager, () => open(second.href)))?.state,
      'old',
    )
    assert.ok(
      (
        await changesNothing(() =>
          create(staff.manager, { replaces: third.id }),
        )
      ).error,
    )
  })
})

describe('заказ из КП', () => {
  it('один заказ из принятого; отменили — КП снова свободно', async () => {
    const client = await mine()
    const offer = await made({ advertiserId: client.id })
    const early = await changesNothing(() => place(client, offer.id))
    assert.match(early.error ?? '', /не принял/)
    succeeded(await accept(offer.id))

    // Две отправки сразу: заказ один.
    const [a, b] = [day(1), day(2)].map((date) =>
      orderForm(client, staff.manager, [slot(post, date)], {
        offerId: offer.id,
      }),
    )
    const both = await during(
      (tx) =>
        tx.query(`select 1 from placement_formats where id = $1 for update`, [
          post.id,
        ]),
      () =>
        Promise.all(
          [a, b].map((fd) => as(staff.manager, () => createOrder({}, fd))),
        ),
      2,
    )
    assert.equal(both.filter((r) => r.ok).length, 1)
    assert.match(both.find((r) => !r.ok)?.error ?? '', /уже оформлен/)

    const [row] = await listed()
    assert.ok(row.orderId)
    const again = await changesNothing(() => place(client, offer.id))
    assert.match(again.error ?? '', /уже оформлен/)
    assert.ok(
      (await changesNothing(() => as(staff.manager, () => voidOffer(offer.id))))
        .error,
    )
    assert.ok(
      (
        await changesNothing(() =>
          create(staff.manager, { replaces: offer.id }),
        )
      ).error,
    )
    const plan = await orderRows(row.orderId!)
    succeeded(await as(staff.manager, () => cancelOrder(plan.id, plan.seen)))
    succeeded(await place(client, offer.id))
  })

  it('КП заменили или аннулировали, пока заказ ждал: заказа нет', async () => {
    const client = await mine()
    for (const [change, reason] of [
      [`update offers set voided_at = now() where id = $1`, /не принял/],
      [
        `insert into offers (number, version, advertiser_id, owner_id, data, valid_until, expires_at, request_key, created_by)
         select number, 2, advertiser_id, owner_id, data, valid_until, expires_at, gen_random_uuid(), 'тест' from offers where id = $1`,
        /заменили/,
      ],
    ] as const) {
      const offer = await made({ advertiserId: client.id })
      succeeded(await accept(offer.id))
      const refused = await during(
        async (tx) => {
          await tx.query(`select pg_advisory_xact_lock(hashtext('offers'))`)
          await tx.query(change, [offer.id])
        },
        () => place(client, offer.id),
      )
      assert.match(refused.error ?? '', reason)
      assert.ok((await listed()).every((o) => !o.orderId || o.id !== offer.id))
    }
  })

  it('заказ пишут, а КП в это время аннулируют: КП остаётся', async () => {
    const client = await mine()
    const offer = await made({ advertiserId: client.id })
    succeeded(await accept(offer.id))
    let late: Promise<unknown> = Promise.resolve()
    // Заказ стоит на формате и уже держит замок КП.
    const done = await during(
      (tx) =>
        tx.query(`select 1 from placement_formats where id = $1 for update`, [
          post.id,
        ]),
      () => place(client, offer.id),
      1,
      async () => {
        late = as(staff.manager, () => voidOffer(offer.id))
        await new Promise((r) => setTimeout(r, 300))
      },
    )
    succeeded(done)
    assert.match(((await late) as { error?: string }).error ?? '', /заказ/)
    const row = (await listed()).find((o) => o.id === offer.id)!
    assert.equal(row.state, 'accepted')
    // Сумму в заказе поменяли — в списке КП это видно.
    assert.deepEqual([row.total, Number(row.orderTotal)], [1_800_000, 500_000])
  })

  it('чужое КП и КП другого клиента в заказ не идут', async () => {
    const [client, second] = [await mine(), await mine()]
    const offer = await made({ advertiserId: client.id })
    succeeded(await accept(offer.id))
    const wrong = await changesNothing(() => place(second, offer.id))
    assert.match(wrong.error ?? '', /другого клиента/)
    const theirs = await mine(other)
    const alien = await as(other, () =>
      createOrder(
        {},
        orderForm(theirs, other, [slot(post, day(50))], { offerId: offer.id }),
      ),
    )
    assert.match(alien.error ?? '', /не найдено/)
    assert.ok(
      (
        await changesNothing(() =>
          as(staff.manager, () => createOrder({}, ordering(client, 'мусор'))),
        )
      ).error,
    )
  })

  it('форма заказа берёт состав, количество и суммы из КП', async () => {
    const bundle = await pack([post, await format({ kind: 'service' })])
    const offer = await made({
      total: '4800000.00',
      positions: JSON.stringify([
        { row: 0, kind: 'format', id: post.id, quantity: '2', amount: '' },
        { row: 1, kind: 'package', id: bundle.id, quantity: '1', amount: '' },
      ]),
    })
    const catalog = await as(staff.manager, orderCatalog)
    const { positions, lastKey } = offerPositions(offer.rows, catalog)
    const sent = positions.map((p) => toRequest(p, catalog))
    assert.deepEqual(
      sent.map((p) => [
        p.quantity,
        p.amount,
        p.slots.length,
        p.services.length,
      ]),
      [
        ['2', '1800000', 2, 0],
        ['1', '3000000', 1, 1],
      ],
    )
    const keys = sent
      .flatMap((p) => [...p.slots, ...p.services])
      .map((x) => x.key)
    assert.equal(new Set(keys).size, 4)
    assert.ok(Math.max(...keys) <= lastKey)
  })

  it('страница заказа открывает только принятое, своё и ещё не оформленное', async () => {
    const client = await mine()
    const offer = await made({ advertiserId: client.id })
    const page = (id = offer.id, who = staff.manager) =>
      as(who, () => offerToOrder(id))
    const refused = async (reason: RegExp, id?: string, who?: Person) => {
      const answer = await page(id, who)
      assert.equal(answer.offer, undefined)
      assert.match(answer.refusal ?? '', reason)
    }
    await refused(/не принял/)
    succeeded(await accept(offer.id))
    assert.deepEqual((await page()).offer, {
      id: offer.id,
      number: offer.number,
      advertiserId: client.id,
      campaign: 'Весна',
      rows: [{ kind: 'format', id: post.id, units: 2, amount: 1_800_000 }],
    })
    await refused(/не найдено/, offer.id, other)
    for (const id of ['', '1', "' or 1=1 --", crypto.randomUUID()]) {
      await refused(/не найдено/, id)
    }
    succeeded(await place(client, offer.id))
    await refused(/уже оформлен/)

    const old = await made({ advertiserId: client.id })
    succeeded(await create(staff.manager, { replaces: old.id }))
    await refused(/заменили/, old.id)
    // Без права оформлять заказы КП сюда не попадает.
    await forbidden(staff.viewer, () => offerToOrder(offer.id))
  })

  it('обычный заказ с КП не связан', async () => {
    const client = await mine()
    succeeded(await place(client, ''))
    const [row] = await getDb()
      .select({ offerId: orders.offerId })
      .from(orders)
      .where(eq(orders.advertiserId, client.id))
    assert.equal(row.offerId, null)
  })
})

it('ссылка: клиенту — пока действует, потом только тем, кому КП видно', async () => {
  const offer = await made()
  assert.equal((await open(offer.href))?.number, offer.number)
  assert.equal(await open(offer.href.slice(0, -1) + '!'), null)
  const html = renderToStaticMarkup(
    createElement(OfferPage, { offer: (await open(offer.href))! }),
  )
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
  assert.match(
    html,
    new RegExp(`предложение № ${offer.number} от ${formatDay(today)} `),
  )
  assert.match(html, /не бронирует даты/)
  assert.match(html, /Итого: 1 800 000 сум/)
  await getDb()
    .update(offers)
    .set({ expiresAt: new Date(Date.now() - 1000) })
    .where(eq(offers.id, offer.id))
  assert.equal(await open(offer.href), null)
  assert.equal(await as(other, () => open(offer.href)), null)
  assert.ok(await as(staff.manager, () => open(offer.href)))
  assert.ok(await as(staff.viewer, () => open(offer.href)))
})
