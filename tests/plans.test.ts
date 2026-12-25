import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { setServiceDone } from '@/app/actions/orders'
import { listPlans, orderPlan } from '@/lib/data/plans'
import {
  as,
  brand,
  day,
  format,
  pay,
  person,
  placed,
  publish,
  service,
  slot,
  succeeded,
  setupStand,
} from './db/stand'

let manager: Awaited<ReturnType<typeof person>>
let viewer: typeof manager
let mine: Awaited<ReturnType<typeof brand>>
let other: typeof mine
let myPlan: Awaited<ReturnType<typeof placed>>
let otherPlan: typeof myPlan

setupStand(async () => {
  manager = await person('manager')
  viewer = await person('viewer')
  mine = await brand()
  other = await brand()
  const translation = await format({ kind: 'service' })
  myPlan = await placed(mine, manager, [
    slot(await format(), day(0)),
    service(translation),
  ])
  otherPlan = await placed(other, manager, [slot(await format(), day(0))])
  succeeded(
    await as(manager, () => setServiceDone(myPlan.services[0].id, true)),
  )
  await pay(myPlan.slots[0].id)
  await publish(myPlan.slots[0].id)
})

const list = (who: typeof manager, q?: string, page = 1) =>
  as(who, () => listPlans({ q, page }))
const ids = ({ rows }: Awaited<ReturnType<typeof list>>) =>
  rows.map((r) => r.id)

describe('listPlans', () => {
  it('сотрудники видят все заказы, новые сверху', async () => {
    for (const who of [manager, viewer]) {
      const found = await list(who)
      assert.deepEqual(ids(found), [otherPlan.id, myPlan.id])
      assert.equal(found.total, 2)
    }
  })

  it('рекламодатель — только своего бренда, и в счётчике тоже', async () => {
    const found = await list(mine.user)
    assert.deepEqual(ids(found), [myPlan.id])
    assert.equal(found.total, 1)
  })

  it('поиск чужой заказ не выдаёт ни строкой, ни числом', async () => {
    for (const q of [
      String(otherPlan.order.number),
      other.name,
      other.contract.number,
      otherPlan.items[0].name,
    ]) {
      assert.deepEqual(ids(await list(manager, q)), [otherPlan.id])
      const found = await list(mine.user, q)
      assert.deepEqual([found.rows, found.total], [[], 0])
    }
  })

  it('без бренда — пусто', async () => {
    const found = await list(await person('advertiser'))
    assert.deepEqual([found.rows, found.total], [[], 0])
  })

  it('страницы уже нет — отдаёт последнюю', async () => {
    const found = await list(manager, undefined, 9)
    assert.deepEqual([found.page, found.rows.length], [1, 2])
  })

  it('считает оплату и состояние по публикациям и услугам', async () => {
    const [{ summary }] = (await list(mine.user)).rows
    assert.deepEqual(
      [summary.state, summary.total, summary.paid, summary.left],
      ['completed', 700_000, 100, 499_900],
    )
  })
})

describe('orderPlan', () => {
  it('сотрудник открывает любой, рекламодатель — свой', async () => {
    for (const who of [manager, viewer, mine.user]) {
      const plan = await as(who, () => orderPlan(myPlan.id))
      assert.deepEqual(
        plan?.items.map((i) => [i.id, i.slots.length, i.services.length]),
        [
          [myPlan.items[0].id, 1, 0],
          [myPlan.items[1].id, 0, 1],
        ],
      )
    }
  })

  it('чужой заказ — как несуществующий', async () => {
    for (const id of [otherPlan.id, crypto.randomUUID(), 'мусор']) {
      assert.equal(await as(mine.user, () => orderPlan(id)), null)
    }
    const nobody = await person('advertiser')
    assert.equal(await as(nobody, () => orderPlan(myPlan.id)), null)
  })

  it('кто отметил услугу, видят только сотрудники', async () => {
    const doneBy = async (who: typeof manager) => {
      const plan = await as(who, () => orderPlan(myPlan.id))
      return plan?.items[1].services[0]
    }
    assert.equal((await doneBy(manager))?.doneBy, manager.name)
    const shown = await doneBy(mine.user)
    assert.equal(shown?.doneBy, '')
    assert.ok(shown?.doneAt)
  })
})

it('без входа ничего не отдают', async () => {
  await assert.rejects(listPlans({ page: 1 }), /NEXT_REDIRECT/)
  await assert.rejects(orderPlan(myPlan.id), /NEXT_REDIRECT/)
})
