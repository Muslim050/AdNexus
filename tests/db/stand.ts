import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { after, before, beforeEach } from 'node:test'
import { eq, or } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/neon-http/migrator'
import { getDb } from '@/db'
import {
  advertisers,
  bookingFacts,
  bookings,
  contracts,
  orderItems,
  orderServices,
  orders,
  packageItems,
  packages,
  paymentAllocations,
  payments,
  placementFormats,
  prices,
  users,
} from '@/db/schema'
import { createOrder } from '@/app/actions/orders'
import type { AttachedFile } from '@/lib/files'
import type { FormState } from '@/lib/forms'
import { homeOf } from '@/lib/nav'
import type { Role } from '@/lib/roles'
import { encodeSession } from '@/lib/token'
import { addDays, todayTashkent } from '@/lib/week'
import { deleted } from '../stubs/blob'
import { revalidated } from '../stubs/cache'
import { withSession } from '../stubs/headers'
import { openClient, connectTo } from './neon'
import { startServer } from './server'

/* ---------------------------------- база --------------------------------- */

/**
 * Поднимает базу на файл тестов и чистит журналы заглушек перед каждым.
 * `prepare` — общие для файла данные. Отдельным `before` их не создать: хуки
 * верхнего уровня node:test запускает, не дожидаясь друг друга.
 */
export function setupStand(
  prepare: () => Promise<void>,
  /** Папка миграций — для проверки самих миграций. */
  migrationsFolder = 'drizzle',
) {
  let server: ReturnType<typeof startServer> | undefined

  before(async () => {
    server = startServer()
    connectTo(server.socket)
    for (let attempt = 0; ; attempt++) {
      try {
        await (await openClient()).end()
        break
      } catch (err) {
        const problem = server.problem()
        if (problem) throw new Error(problem)
        if (attempt > 200) throw err
        await sleep(50)
      }
    }
    await migrate(getDb(), { migrationsFolder })
    await prepare()
  })

  after(() => server?.stop())

  beforeEach(() => {
    deleted.length = 0
    revalidated.clear()
  })
}

/** Все строки всех таблиц — сравнить «до» и «после». */
export async function snapshot() {
  const client = await openClient()
  try {
    const tables = await client.query(
      `select tablename as name from pg_tables where schemaname = 'public'`,
    )
    const all: Record<string, string[]> = {}
    for (const { name: table } of tables.rows) {
      const { rows } = await client.query(
        `select t::text as row from ${table} t order by 1`,
      )
      all[table] = rows.map((r) => r.row)
    }
    return all
  } finally {
    await client.end()
  }
}

/** Действие отказало и ничего не тронуло: ни строки в базе, ни файла. */
export async function changesNothing<T>(act: () => Promise<T>): Promise<T> {
  const was = await snapshot()
  const result = await act()
  assert.deepEqual(await snapshot(), was)
  assert.deepEqual(deleted, [])
  return result
}

type Client = Awaited<ReturnType<typeof openClient>>

/**
 * Гонка без пауз наугад: чужая транзакция делает `hold` и остаётся открытой,
 * действия стартуют и встают на её блокировке, и только тогда она
 * записывается. `waiting` — сколько запросов должно встать, `meanwhile` — что
 * сделать, пока они стоят.
 */
export async function during<T>(
  hold: (tx: Client) => Promise<unknown>,
  act: () => Promise<T>,
  waiting = 1,
  meanwhile?: (tx: Client) => Promise<unknown>,
): Promise<T> {
  const [tx, watch] = [await openClient(), await openClient()]
  try {
    await tx.query('begin')
    await hold(tx)
    let finished = false
    const running = act().finally(() => (finished = true))
    // Ошибку вернёт `await running` ниже, а не необработанный отказ.
    running.catch(() => {})
    for (let attempt = 0; ; attempt++) {
      const { rows } = await watch.query(
        `select count(*)::int as n from pg_stat_activity
         where datname = current_database() and wait_event_type = 'Lock'`,
      )
      if (rows[0].n >= waiting) break
      if (finished) {
        await running
        assert.fail('Действие закончилось, не дождавшись чужой транзакции')
      }
      assert.ok(attempt < 500, `Ждут ${rows[0].n} из ${waiting}`)
      await sleep(20)
    }
    await meanwhile?.(tx)
    await tx.query('commit')
    return await running
  } finally {
    await Promise.all([tx.end(), watch.end()])
  }
}

/** Обрывает запросы, которые ждут чужую блокировку. */
export const cancelWaiting = (tx: Client) =>
  tx.query(
    `select pg_cancel_backend(pid) from pg_stat_activity
     where datname = current_database() and wait_event_type = 'Lock'`,
  )

/* ---------------------------------- люди --------------------------------- */

interface Person {
  id: string
  role: Role
}

/** Действие от имени человека: cookie настоящая, роль читается из базы. */
export const as = <T>(person: Person, run: () => Promise<T>) =>
  withSession(encodeSession({ sub: person.id, role: person.role }), run)

/**
 * Роль не пускает: действие уводит на стартовый раздел и ничего не меняет.
 * Уход на вход не годится — значит, человек просто не вошёл.
 */
export const forbidden = (person: Person, run: () => Promise<unknown>) =>
  changesNothing(() =>
    assert.rejects(as(person, run), (err: { digest?: string }) => {
      assert.match(err.digest ?? String(err), /^NEXT_REDIRECT;/)
      assert.equal(err.digest?.split(';')[2], homeOf(person.role))
      return true
    }),
  )

/* -------------------------------- заготовки ------------------------------ */

let counter = 0
const next = () => ++counter

// Один раз на файл: в полночь даты теста не разойдутся.
const today = todayTashkent()

/** День далеко за дедлайном: причина не нужна. */
export const day = (n: number) => addDays(today, 30 + n)

/** Первый менеджер файла: за клиентов из `brand()` отвечает он. */
let keeper: string | null = null

export async function person(role: Role, advertiserId?: string) {
  const n = next()
  const [row] = await getDb()
    .insert(users)
    .values({
      login: `user${n}`,
      name: `Сотрудник ${n}`,
      role,
      advertiserId,
      salt: '-',
      hash: '-',
    })
    .returning()
  if (role === 'manager') keeper ??= row.id
  return row
}

/** Передать клиента другому менеджеру или никому. */
export const assign = (
  client: { id: string },
  manager: { id: string } | null,
) =>
  getDb()
    .update(advertisers)
    .set({ managerId: manager?.id ?? null })
    .where(eq(advertisers.id, client.id))

/** Агентство с договором и входом. */
export const agency = () => brand('agency')

export async function brand(
  kind: 'brand' | 'agency' = 'brand',
  managerId = keeper,
) {
  const n = next()
  const db = getDb()
  const [advertiser] = await db
    .insert(advertisers)
    .values({ name: `Бренд ${n}`, kind, managerId })
    .returning()
  const [contract] = await db
    .insert(contracts)
    .values({ advertiserId: advertiser.id, number: `Д-${n}`, discount: '10' })
    .returning()
  const user = await person('advertiser', advertiser.id)
  return { ...advertiser, contract, user }
}

/** Формат с ценой 1 000 000 сум. */
export async function format(
  values: Partial<typeof placementFormats.$inferInsert> = {},
) {
  const [row] = await getDb()
    .insert(placementFormats)
    .values({ name: `Формат ${next()}`, color: '#0E7745', ...values })
    .returning()
  await getDb().insert(prices).values({
    formatId: row.id,
    price: '1000000',
    validFrom: '2020-01-01',
    createdBy: 'прайс',
  })
  return row
}

/** Пакет за 3 000 000 сум: по одной единице каждого формата. */
export async function pack(formats: { id: string }[]) {
  const [row] = await getDb()
    .insert(packages)
    .values({ name: `Пакет ${next()}` })
    .returning()
  await getDb()
    .insert(packageItems)
    .values(
      formats.map((f, position) => ({
        packageId: row.id,
        formatId: f.id,
        position,
      })),
    )
  await getDb().insert(prices).values({
    packageId: row.id,
    price: '3000000',
    validFrom: '2020-01-01',
    createdBy: 'прайс',
  })
  return row
}

export const file = (): AttachedFile => ({
  name: 'ролик.mp4',
  pathname: `bookings/video-${next()}.mp4`,
  size: 1,
  contentType: 'video/mp4',
  addedAt: '2026-01-01T00:00:00.000Z',
})

export async function pay(bookingId: string, amount?: string) {
  const { contractId } = await bookingRow(bookingId)
  await credit(contractId!, { bookingId }, amount)
}

/** То же, но за позицию без публикаций. */
export const payItem = (plan: { order: { contractId: string } }, id: string) =>
  credit(plan.order.contractId, { orderItemId: id })

async function credit(
  contractId: string,
  target: { bookingId: string } | { orderItemId: string },
  amount = '100',
) {
  const [payment] = await getDb()
    .insert(payments)
    .values({
      contractId,
      amount,
      paidAt: new Date(),
      requestKey: crypto.randomUUID(),
      createdBy: 'касса',
    })
    .returning()
  await getDb()
    .insert(paymentAllocations)
    .values({
      ...target,
      paymentId: payment.id,
      amount,
      createdBy: 'касса',
    })
}

export async function publish(bookingId: string) {
  await getDb()
    .insert(bookingFacts)
    .values({ bookingId, outcome: 'published', createdBy: 'стыковка' })
}

/** То же самое, но внутри чужой открытой транзакции. */
export const payIn = (tx: Client, bookingId: string) =>
  tx.query(
    `with p as (
       insert into payments (contract_id, amount, paid_at, request_key, created_by)
       select contract_id, 100, now(), gen_random_uuid(), 'касса'
       from bookings where id = $1 returning id
     )
     insert into payment_allocations (payment_id, booking_id, amount, created_by)
     select id, $1::uuid, 100, 'касса' from p`,
    [bookingId],
  )
export const publishIn = (tx: Client, bookingId: string) =>
  tx.query(
    `insert into booking_facts (booking_id, outcome, created_by)
     values ($1, 'published', 'стыковка')`,
    [bookingId],
  )

/* ---------------------------------- формы -------------------------------- */

export function formData(fields: Record<string, string>) {
  const fd = new FormData()
  for (const [key, value] of Object.entries(fields)) fd.set(key, value)
  return fd
}

export interface Position {
  /** Формат публикации, услуга или пакет. */
  id: string
  kind?: 'format' | 'package'
  slots?: {
    formatId: string
    date: string
    time?: string
    file?: AttachedFile
  }[]
  services?: {
    formatId: string
    due: string
    /** Баннер: чем считают показы, первый день и место. */
    banner?: 'cpm' | 'vcpm'
    start?: string
    poolId?: string
  }[]
  /** По умолчанию одна единица. */
  quantity?: number
  /** Сумма, вписанная сотрудником. */
  amount: number
}

/** Одна публикация формата за 500 000 сум. */
export const slot = (
  f: { id: string },
  date: string,
  more: { time?: string; file?: AttachedFile } = {},
): Position => ({
  id: f.id,
  slots: [{ formatId: f.id, date, ...more }],
  amount: 500_000,
})

/** Услуга за 200 000 сум. */
export const service = (f: { id: string }, due = day(0)): Position => ({
  id: f.id,
  services: [{ formatId: f.id, due }],
  amount: 200_000,
})

/** Ключи строк — по порядку: у первой публикации 0, у следующей 1… */
function positionFields(positions: Position[]) {
  let key = 0
  const files: Record<string, string> = {}
  const rows = positions.map((p, row) => ({
    row,
    kind: p.kind ?? 'format',
    id: p.id,
    quantity: String(p.quantity ?? 1),
    amount: String(p.amount),
    slots: (p.slots ?? []).map(({ file: attached, time = '12:00', ...s }) => {
      if (attached) files[`file-${key}`] = JSON.stringify(attached)
      return { ...s, time, key: key++ }
    }),
    services: (p.services ?? []).map((s) => ({ ...s, key: key++ })),
  }))
  return {
    ...files,
    positions: JSON.stringify(rows),
    total: positions.reduce((sum, p) => sum + p.amount, 0).toFixed(2),
  }
}

/** Рекламодатель с договором — из `brand()`. */
interface Buyer {
  id: string
  contract: { id: string }
}

export const orderForm = (
  client: Buyer,
  manager: { id: string },
  positions: Position[],
  more: Record<string, string> = {},
) =>
  formData({
    requestKey: crypto.randomUUID(),
    advertiserId: client.id,
    contractId: client.contract.id,
    managerId: manager.id,
    campaignName: 'Весна',
    ...positionFields(positions),
    ...more,
  })

export const itemForm = (
  orderId: string,
  position: Position,
  more: Record<string, string> = {},
) =>
  formData({
    orderId,
    requestKey: crypto.randomUUID(),
    ...positionFields([position]),
    ...more,
  })

/** Форма правки брони: всё, как в ней сейчас, кроме `changes`. */
export const bookingForm = (
  b: typeof bookings.$inferSelect,
  changes: Record<string, string> = {},
) =>
  formData({
    id: b.id,
    date: b.date,
    time: b.time,
    formatId: b.formatId,
    managerId: b.managerId ?? '',
    advertiserId: b.advertiserId ?? '',
    contractId: b.contractId ?? '',
    campaignName: b.campaignName,
    comment: b.comment,
    amount: b.amount,
    status: b.status,
    ...changes,
  })

/* ------------------------------ готовый заказ ----------------------------- */

export function succeeded(state: FormState) {
  assert.equal(state.ok, true, JSON.stringify(state))
  return state
}

/** Заказ, оформленный настоящим действием, и его строки. */
export async function placed(
  client: Buyer,
  manager: Person,
  positions: Position[],
) {
  const fd = orderForm(client, manager, positions)
  succeeded(await as(manager, () => createOrder({}, fd)))
  const [order] = await getDb()
    .select()
    .from(orders)
    .where(eq(orders.requestKey, String(fd.get('requestKey'))))
  return orderRows(order.id)
}

export async function orderRows(orderId: string) {
  const db = getDb()
  const [order] = await db.select().from(orders).where(eq(orders.id, orderId))
  const items = await db
    .select()
    .from(orderItems)
    .where(eq(orderItems.orderId, orderId))
    .orderBy(orderItems.position)
  const slots = await db
    .select({ row: bookings })
    .from(bookings)
    .innerJoin(orderItems, eq(orderItems.id, bookings.orderItemId))
    .where(eq(orderItems.orderId, orderId))
    .orderBy(orderItems.position, bookings.date, bookings.time)
  const services = await db
    .select({ row: orderServices })
    .from(orderServices)
    .innerJoin(orderItems, eq(orderItems.id, orderServices.orderItemId))
    .where(eq(orderItems.orderId, orderId))
    .orderBy(orderItems.position, orderServices.position)
  const money = await db
    .select({ id: paymentAllocations.id })
    .from(paymentAllocations)
    .leftJoin(bookings, eq(bookings.id, paymentAllocations.bookingId))
    .innerJoin(
      orderItems,
      or(
        eq(orderItems.id, paymentAllocations.orderItemId),
        eq(orderItems.id, bookings.orderItemId),
      ),
    )
    .where(eq(orderItems.orderId, orderId))
  return {
    id: orderId,
    order,
    items,
    slots: slots.map((s) => s.row),
    services: services.map((s) => s.row),
    /** Что видит сотрудник в открытом окне подтверждения. */
    seen: {
      items: items.map((i) => i.id),
      done: services.filter((s) => s.row.doneAt).map((s) => s.row.id),
      paid: money.map((m) => m.id),
    },
  }
}

export async function bookingRow(id: string) {
  const [row] = await getDb().select().from(bookings).where(eq(bookings.id, id))
  return row
}

/** Одиночная бронь — не из заказа. */
export async function single(
  client: Buyer,
  formatId: string,
  values: Partial<typeof bookings.$inferInsert> = {},
) {
  const [row] = await getDb()
    .insert(bookings)
    .values({
      date: day(0),
      time: '12:00',
      formatId,
      advertiserId: client.id,
      contractId: client.contract.id,
      campaignName: 'Весна',
      status: 'received',
      amount: '500000',
      createdBy: 'тест',
      ...values,
    })
    .returning()
  return row
}
