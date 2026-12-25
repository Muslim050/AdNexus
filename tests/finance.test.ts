import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { eq } from 'drizzle-orm'
import { getDb } from '@/db'
import { contracts } from '@/db/schema'
import { addBookingPayment, addOrderPayment } from '@/app/actions/payments'
import { contractFinance, financeRows } from '@/lib/data/finance'
import { addTotals } from '@/lib/finance'
import {
  as,
  brand,
  day,
  format,
  formData,
  person,
  placed,
  service,
  single,
  slot,
  succeeded,
  setupStand,
} from './db/stand'

let manager: Awaited<ReturnType<typeof person>>
let viewer: typeof manager
let mine: Awaited<ReturnType<typeof brand>>
let other: typeof mine
let plan: Awaited<ReturnType<typeof placed>>

const payment = (target: Record<string, string>, amount: string) =>
  formData({
    ...target,
    requestKey: crypto.randomUUID(),
    amount,
    date: '2026-03-10',
    time: '12:00',
  })

/** Заказ 500 000 + услуга 200 000, заявка 300 000 и бронь 400 000. */
setupStand(async () => {
  manager = await person('manager')
  viewer = await person('viewer')
  mine = await brand()
  other = await brand()
  plan = await placed(mine, manager, [
    slot(await format(), day(0)),
    service(await format({ kind: 'service' })),
  ])
  await single(mine, (await format()).id, { status: 'sent', amount: '300000' })
  const over = await single(mine, (await format()).id, { amount: '400000' })
  await single(mine, (await format()).id, { contractId: null, amount: '7' })
  await single(mine, (await format()).id, { contractId: null, amount: '0' })
  await single(other, (await format()).id, { amount: '1000' })
  succeeded(
    await as(manager, () =>
      addOrderPayment({}, payment({ orderId: plan.id }, '600000')),
    ),
  )
  // Лишнее по брони долг заказа не гасит: лежит авансом.
  succeeded(
    await as(manager, () =>
      addBookingPayment({}, payment({ bookingId: over.id }, '450000')),
    ),
  )
})

const rowsFor = (who: typeof manager) => as(who, financeRows)
const MINE = {
  total: 1_400_000,
  requests: 300_000,
  paid: 1_000_000,
  left: 400_000,
  advance: 50_000,
}

describe('financeRows', () => {
  it('рекламодатель видит только свой бренд, брони без договора отдельно', async () => {
    const rows = await rowsFor(mine.user)
    assert.deepEqual(
      rows.map(({ number, total, requests, paid, left, advance }) => ({
        number,
        total,
        requests,
        paid,
        left,
        advance,
      })),
      [
        { number: mine.contract.number, ...MINE },
        { number: null, total: 7, requests: 0, paid: 0, left: 7, advance: 0 },
      ],
    )
    assert.ok(rows.every((r) => r.advertiserId === mine.id))
  })

  it('сотрудники — все; без бренда — ничего', async () => {
    for (const who of [manager, viewer]) {
      const rows = await rowsFor(who)
      assert.equal(rows.length, 3)
      assert.equal(addTotals(rows).total, 1_401_007)
    }
    assert.deepEqual(await rowsFor(await person('advertiser')), [])
  })

  it('закрытый договор виден, только если по нему есть деньги', async () => {
    const [empty, used] = [await brand(), await brand()]
    await single(used, (await format()).id)
    for (const { contract } of [empty, used]) {
      await getDb()
        .update(contracts)
        .set({ status: 'completed' })
        .where(eq(contracts.id, contract.id))
    }
    assert.deepEqual(await rowsFor(empty.user), [])
    assert.equal((await rowsFor(used.user)).length, 1)
  })
})

it('бренд брони разошёлся с договором — деньги у договора целиком', async () => {
  const own = await brand()
  await single(own, (await format()).id, { amount: '300000' })
  await single(own, (await format()).id, {
    amount: '200000',
    advertiserId: null,
  })
  for (const who of [manager, own.user]) {
    const found = (await rowsFor(who)).filter(
      (r) => r.contractId === own.contract.id,
    )
    assert.deepEqual(
      found.map((r) => r.total),
      [500_000],
    )
  }
})

describe('contractFinance', () => {
  it('те же итоги, что в сводке; заказ, брони и поступления', async () => {
    for (const who of [manager, viewer, mine.user]) {
      const f = await as(who, () => contractFinance(mine.contract.id))
      assert.ok(f)
      assert.deepEqual(f.totals, MINE)
      assert.deepEqual(
        f.orders.map((o) => [o.id, o.total, o.paid, o.left]),
        [[plan.id, 700_000, 600_000, 100_000]],
      )
      assert.equal(f.slots.length, 2)
      assert.deepEqual(
        f.payments.map((p) => [p.amount, p.parts.length]),
        [
          ['600000.00', 2],
          ['450000.00', 1],
        ],
      )
    }
  })

  it('чужой договор — как несуществующий', async () => {
    for (const id of [other.contract.id, crypto.randomUUID(), 'мусор']) {
      assert.equal(await as(mine.user, () => contractFinance(id)), null)
    }
    const nobody = await person('advertiser')
    assert.equal(
      await as(nobody, () => contractFinance(mine.contract.id)),
      null,
    )
  })
})

it('без входа ничего не отдают', async () => {
  await assert.rejects(financeRows(), /NEXT_REDIRECT/)
  await assert.rejects(contractFinance(mine.contract.id), /NEXT_REDIRECT/)
})
