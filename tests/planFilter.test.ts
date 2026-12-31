import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { getDb } from '@/db'
import { bookingFacts } from '@/db/schema'
import { setServiceDone } from '@/app/actions/orders'
import { PLANS_PAGE_SIZE, listPlans, ordersMoney } from '@/lib/data/plans'
import type { PlanFilter } from '@/lib/orderPlan'
import {
  agency,
  as,
  assign,
  brand,
  day,
  forbidden,
  format,
  pay,
  payItem,
  person,
  placed,
  publish,
  service,
  setupStand,
  single,
  slot,
  succeeded,
} from './db/stand'

let manager: Awaited<ReturnType<typeof person>>
let director: typeof manager
let mine: Awaited<ReturnType<typeof brand>>
let other: typeof mine
let otherPlan: Awaited<ReturnType<typeof placed>>
/** Заказы `mine` по тому, что с ними стало. */
let plans: Record<
  'planned' | 'half' | 'undone' | 'missed' | 'published' | 'serviced',
  typeof otherPlan
>

setupStand(async () => {
  manager = await person('manager')
  director = await person('director')
  mine = await brand()
  other = await brand()
  const post = await format()
  const translation = await format({ kind: 'service' })
  let n = 0
  const order = (publications: number, services: number) =>
    placed(mine, manager, [
      ...Array.from({ length: publications }, () => slot(post, day(n++))),
      ...Array.from({ length: services }, () => service(translation)),
    ])
  const done = async (id: string) =>
    succeeded(await as(manager, () => setServiceDone(id, true)))

  plans = {
    planned: await order(1, 0),
    half: await order(2, 0),
    undone: await order(1, 1),
    missed: await order(2, 0),
    published: await order(2, 1),
    serviced: await order(0, 1),
  }
  await publish(plans.half.slots[0].id)
  await publish(plans.undone.slots[0].id)
  await publish(plans.missed.slots[0].id)
  await getDb().insert(bookingFacts).values({
    bookingId: plans.missed.slots[1].id,
    outcome: 'missed',
    createdBy: 'стыковка',
  })
  for (const s of plans.published.slots) await publish(s.id)
  await done(plans.published.services[0].id)
  await done(plans.serviced.services[0].id)

  otherPlan = await placed(other, manager, [slot(await format(), day(0))])
  await publish(otherPlan.slots[0].id)
})

const list = (
  who: typeof manager,
  state?: PlanFilter,
  more: { q?: string; page?: number } = {},
) => as(who, () => listPlans({ page: 1, ...more, state }))
const ids = ({ rows }: Awaited<ReturnType<typeof list>>) =>
  rows.map((r) => r.id).sort()
const of = (...list: { id: string }[]) => list.map((p) => p.id).sort()

describe('фильтр реестра', () => {
  it('«Исполнено» — вышло и сделано всё, остальное — «В работе»', async () => {
    const { planned, half, undone, missed, published, serviced } = plans
    const done = await list(mine.user, 'done')
    assert.deepEqual(ids(done), of(published, serviced))
    assert.equal(done.total, 2)
    const open = await list(mine.user, 'open')
    assert.deepEqual(ids(open), of(planned, half, undone, missed))
    assert.equal(open.total, 4)
  })

  it('совпадает со статусом, который видно в строке', async () => {
    const all = await list(director)
    const completed = all.rows.filter((r) => r.summary.state === 'completed')
    assert.deepEqual(ids(await list(director, 'done')), of(...completed))
    assert.equal(
      (await list(director, 'open')).total,
      all.total - completed.length,
    )
  })

  it('чужих заказов не показывает и не считает', async () => {
    for (const state of ['done', 'open'] as const) {
      const found = await list(other.user, state)
      const expected = state === 'done' ? [otherPlan.id] : []
      assert.deepEqual([ids(found), found.total], [expected, expected.length])
    }
  })

  it('действует вместе с поиском', async () => {
    const q = String(plans.half.order.number)
    assert.deepEqual(ids(await list(director, 'open', { q })), [plans.half.id])
    const none = await list(director, 'done', { q })
    assert.deepEqual([none.rows, none.total], [[], 0])
  })

  it('страницы уже нет — последняя того же фильтра', async () => {
    const found = await list(mine.user, 'done', { page: 5 })
    assert.equal(found.page, 1)
    assert.deepEqual(ids(found), of(plans.published, plans.serviced))
    assert.ok(found.total <= PLANS_PAGE_SIZE)
  })
})

describe('деньги заказов', () => {
  it('складывает публикации и услуги, а одиночные брони — нет', async () => {
    const before = await as(director, ordersMoney)
    // 9 публикаций по 500 000 и 3 услуги по 200 000.
    assert.deepEqual(before, {
      count: 7,
      total: 5_100_000,
      paid: 0,
      left: 5_100_000,
    })
    await pay(plans.half.slots[0].id, '300000.50')
    await pay(plans.half.slots[0].id, '100')
    await payItem(plans.serviced, plans.serviced.items[0].id)
    const loose = await single(mine, (await format()).id, { amount: '900000' })
    await pay(loose.id, '900000')
    assert.deepEqual(await as(director, ordersMoney), {
      count: 7,
      total: 5_100_000,
      paid: 300_200.5,
      left: 4_799_799.5,
    })
    // Переплата одной публикации остаток остальных не уменьшает.
    await pay(plans.half.slots[0].id, '1000000')
    const over = await as(director, ordersMoney)
    assert.equal(over.paid, 1_300_200.5)
    assert.equal(over.left, 4_599_900)
    // Тот же остаток, что в строках «Взаиморасчётов».
    const { rows } = await list(director)
    assert.equal(
      rows.reduce((sum, r) => sum + r.summary.left, 0),
      over.left,
    )
  })

  it('менеджеру — только его клиенты, рекламодателю — только свои', async () => {
    const stranger = await person('manager')
    const nothing = { count: 0, total: 0, paid: 0, left: 0 }
    assert.deepEqual(await as(stranger, ordersMoney), nothing)
    assert.deepEqual(await as((await agency()).user, ordersMoney), nothing)
    const own = await as(other.user, ordersMoney)
    assert.deepEqual([own.count, own.total, own.left], [1, 500_000, 500_000])
    await assign(other, stranger)
    assert.equal((await as(stranger, ordersMoney)).total, 500_000)
  })

  it('редактору суммы закрыты', async () => {
    await forbidden(await person('editor'), ordersMoney)
  })
})
