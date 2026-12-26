import assert from 'node:assert/strict'
import { eq } from 'drizzle-orm'
import { getDb } from '@/db'
import {
  agencyBrands,
  bookingFacts,
  contracts,
  orders,
  paymentAllocations,
  payments,
} from '@/db/schema'
import { GET } from '@/app/api/files/route'
import {
  bookingsBetween,
  feedBookings,
  listedBookings,
} from '@/lib/data/bookings'
import { contractOptions } from '@/lib/data/contracts'
import { contractFinance, financeRows } from '@/lib/data/finance'
import { listOrders } from '@/lib/data/orders'
import { listPayments } from '@/lib/data/payments'
import { listPlans, orderPlan } from '@/lib/data/plans'
import { addDays, todayTashkent } from '@/lib/week'
import {
  agency,
  as,
  brand,
  day,
  file,
  format,
  person,
  placed,
  single,
  slot,
} from './stand'

/* Рынок для тестов видимости: бренд продаётся сам и через агентства. */

type Person = Awaited<ReturnType<typeof person>>
const today = todayTashkent()

/** Бренд и агентство, которое ведёт его в этот период. */
export async function linked(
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

/** Публикация и заказ по одному договору; суммы и подписи — приметные. */
export async function sale(
  buyer: { id: string; contract: { id: string } },
  mark: string,
  sum: number,
  manager: Person,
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

export type Sale = Awaited<ReturnType<typeof sale>>

/** Бренд продаётся сам и через два агентства сразу. */
export async function market(manager: Person) {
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
    own: await sale(cola, `${mark}-бренд`, 1_234_567, manager),
    viaA: await sale(
      { id: cola.id, contract: a.contract },
      `${mark}-А`,
      7_654_321,
      manager,
    ),
    viaB: await sale(
      { id: cola.id, contract: b.contract },
      `${mark}-Б`,
      9_182_736,
      manager,
    ),
  }
}

export const ALL = { status: 'all', page: 1 } as const

/** Всё, что кабинет отдаёт этому человеку, — по каждому входу отдельно. */
export const cabinet = (user: Person, sales: Sale[]) =>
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
export function hides(
  seen: Awaited<ReturnType<typeof cabinet>>,
  secrets: string[],
) {
  for (const [where, answer] of Object.entries(seen)) {
    const json = JSON.stringify(answer)
    for (const secret of secrets) {
      assert.ok(!json.includes(secret), `${where}: видно ${secret}`)
    }
  }
}

export const ids = (rows: { id: string }[]) => rows.map((r) => r.id).sort()

/** Чем отвечает выдача файла этому человеку. */
export const openFile = async (user: Person, path: string) =>
  (
    await as(user, () =>
      GET(new Request(`http://x/api/files?path=${encodeURI(path)}`)),
    )
  ).status
