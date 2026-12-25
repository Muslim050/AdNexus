import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { eq } from 'drizzle-orm'
import { getDb } from '@/db'
import { advertisers, agencyBrands } from '@/db/schema'
import { createAdvertiser, updateAdvertiser } from '@/app/actions/advertisers'
import { closeLink, linkBrand } from '@/app/actions/agencies'
import { createBooking, updateBooking } from '@/app/actions/bookings'
import { addOrderItem, createOrder } from '@/app/actions/orders'
import { addDays, todayTashkent } from '@/lib/week'
import {
  agency,
  as,
  bookingForm,
  bookingRow,
  brand,
  changesNothing,
  day,
  forbidden,
  format,
  formData,
  itemForm,
  orderForm,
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
    const { errors } = await changesNothing(() =>
      as(client.user, () => updateBooking({}, fd)),
    )
    assert.match(errors?.contractId ?? '', /не найден/)
  })

  it('агентство само не бронирует', async () => {
    const media = await agency()
    const fd = await request(media, media.contract.id)
    const { errors } = await changesNothing(() =>
      as(media.user, () => createBooking({}, fd)),
    )
    assert.ok(errors?.advertiserId)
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
