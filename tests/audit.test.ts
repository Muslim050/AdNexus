import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import { asc, eq, gt, max } from 'drizzle-orm'
import { PgDialect } from 'drizzle-orm/pg-core'
import { getDb } from '@/db'
import {
  agencyBrands,
  auditLog,
  bookingMaterials,
  packages,
  paymentAllocations,
} from '@/db/schema'
import { createAdvertiser, updateAdvertiser } from '@/app/actions/advertisers'
import { closeLink, linkBrand } from '@/app/actions/agencies'
import {
  createBooking,
  deleteBooking,
  setBookingStatus,
  updateBooking,
} from '@/app/actions/bookings'
import { createContract, updateContract } from '@/app/actions/contracts'
import { saveFact } from '@/app/actions/facts'
import { createFormat, updateFormat } from '@/app/actions/formats'
import {
  addOrderItem,
  cancelOrder,
  createOrder,
  removeOrderItem,
  setPaymentDue,
  setServiceDone,
} from '@/app/actions/orders'
import { createPackage, updatePackage } from '@/app/actions/packages'
import {
  addBookingPayment,
  addContractPayment,
  addOrderPayment,
  creditBooking,
  creditOrder,
  deletePayment,
  returnToAdvance,
} from '@/app/actions/payments'
import { createStaff, updateStaff } from '@/app/actions/staff'
import { createAdvertiserUser, updateAdvertiserUser } from '@/app/actions/users'
import type { AuditEntity } from '@/lib/audit'
import { setActor } from '@/lib/data/audit'
import type { FormState } from '@/lib/forms'
import { openClient } from './db/neon'
import {
  agency,
  as,
  bookingForm,
  bookingRow,
  brand,
  day,
  during,
  file,
  format,
  formData,
  itemForm,
  orderForm,
  orderRows,
  pay,
  person,
  placed,
  service,
  setupStand,
  single,
  slot,
  succeeded,
} from './db/stand'

type Person = Awaited<ReturnType<typeof person>>
type Row = typeof auditLog.$inferSelect

let admin: Person
let manager: Person
setupStand(async () => {
  manager = await person('manager')
  admin = await person('admin')
})

const lastId = async () =>
  (
    await getDb()
      .select({ id: max(auditLog.id) })
      .from(auditLog)
  )[0].id ?? 0

/** Строки журнала, которые появились за время действия. */
async function logged(act: () => Promise<unknown>) {
  const from = await lastId()
  await act()
  return getDb()
    .select()
    .from(auditLog)
    .where(gt(auditLog.id, from))
    .orderBy(asc(auditLog.id))
}

const of = (rows: Row[], entity: AuditEntity) =>
  rows.filter((r) => r.entity === entity)

/** Действие удалось, а все его строки — одно событие от этого человека. */
async function by(who: Person, act: () => Promise<FormState>) {
  const rows = await logged(async () => succeeded(await as(who, act)))
  assert.ok(rows.length, 'В журнале ничего не появилось')
  for (const row of rows) {
    assert.equal(row.actorId, who.id, `${row.entity}: автор`)
    assert.equal(row.actor, who.name)
  }
  assert.equal(new Set(rows.map((r) => r.tx)).size, 1, 'Одно действие')
  return rows
}

const money = (more: Record<string, string>) =>
  formData({
    requestKey: crypto.randomUUID(),
    amount: '100000',
    date: '2026-03-10',
    time: '12:00',
    comment: 'Платёжка 7',
    ...more,
  })

const CLIENT = { status: 'active', color: '#0E7745' }

describe('права', () => {
  const account = {
    firstName: 'Анна',
    lastName: 'К',
    email: 'anna@example.com',
    phone: '901234567',
    status: 'active',
  }
  const secrets = ['Длинный-пароль', 'anna@example.com', '901234567']
  const clean = (rows: Row[]) => {
    const all = JSON.stringify(rows)
    for (const secret of secrets) assert.ok(!all.includes(secret), secret)
    assert.doesNotMatch(all, /"(salt|first_name)"/)
  }

  it('сотрудник: роль, вход и пароль без самого пароля', async () => {
    const [made] = await by(admin, () =>
      createStaff(
        {},
        formData({
          ...account,
          login: 'anna',
          password: 'Длинный-пароль',
          role: 'editor',
        }),
      ),
    )
    assert.equal(made.action, 'insert')
    assert.equal(made.after.role, 'editor')
    clean([made])

    const change = (more: Record<string, string>) =>
      by(admin, () =>
        updateStaff(
          {},
          formData({
            ...account,
            login: 'anna',
            role: 'editor',
            id: made.rowId,
            ...more,
          }),
        ),
      )
    const [role] = await change({ role: 'finance' })
    assert.deepEqual(role.before, { role: 'editor' })
    assert.deepEqual(role.after, { role: 'finance' })
    assert.equal(role.context.login, 'anna')

    const [off] = await change({ role: 'finance', status: 'off' })
    assert.deepEqual(
      [off.before, off.after],
      [{ is_active: true }, { is_active: false }],
    )

    const [secret] = await change({
      role: 'finance',
      status: 'off',
      password: 'Длинный-пароль-2',
      phone: '907654321',
      email: 'other@example.com',
    })
    assert.deepEqual(secret.before, {})
    assert.deepEqual(secret.after, { hash: true, phone: true, email: true })
    clean([role, off, secret])
    assert.ok(!JSON.stringify(secret).includes('907654321'))
  })

  it('доступ рекламодателя', async () => {
    const client = await brand()
    const [made] = await by(manager, () =>
      createAdvertiserUser(
        {},
        formData({
          ...account,
          login: 'client.x',
          password: 'Длинный-пароль',
          advertiserId: client.id,
        }),
      ),
    )
    assert.equal(made.after.advertiser_id, client.id)
    const [off] = await by(manager, () =>
      updateAdvertiserUser(
        {},
        formData({
          ...account,
          login: 'client.x',
          id: made.rowId,
          status: 'off',
        }),
      ),
    )
    assert.deepEqual(off.after, { is_active: false })
    clean([made, off])
  })

  it('клиент: только ответственный и статус', async () => {
    const [made] = await by(manager, () =>
      createAdvertiser({}, formData({ ...CLIENT, name: 'Журнальный' })),
    )
    assert.deepEqual(made.after, { manager_id: manager.id, status: 'active' })
    const save = (more: Record<string, string>) => () =>
      updateAdvertiser(
        {},
        formData({ ...CLIENT, id: made.rowId, name: 'Журнальный', ...more }),
      )
    const other = await person('manager')
    const [given] = await by(admin, save({ managerId: other.id }))
    assert.deepEqual(given.before, { manager_id: manager.id })
    assert.deepEqual(given.after, { manager_id: other.id })
    const quiet = await logged(async () =>
      succeeded(
        await as(admin, save({ contact: 'Иван', requisites: 'ИНН 1' })),
      ),
    )
    assert.deepEqual(quiet, [])
  })

  it('связь агентства с брендом', async () => {
    const [media, client] = [await agency(), await brand()]
    const [made] = await by(manager, () =>
      linkBrand(
        {},
        formData({ agencyId: media.id, brandId: client.id, startDate: day(0) }),
      ),
    )
    assert.equal(made.entity, 'agency_brands')
    const [link] = await getDb()
      .select()
      .from(agencyBrands)
      .where(eq(agencyBrands.agencyId, media.id))
    const [closed] = await by(manager, () =>
      closeLink({}, formData({ id: link.id, endDate: day(5) })),
    )
    assert.deepEqual(closed.before, { end_date: null })
    assert.deepEqual(closed.after, { end_date: day(5) })
    assert.equal(closed.context.brand_id, client.id)
  })
})

describe('цены и договоры', () => {
  const FORMAT = {
    kind: 'slot',
    color: '#0E7745',
    impressions: '0',
    pricePerImpression: '0',
    slotsPerUnit: '1',
    minQuantity: '1',
    isActive: 'on',
  }

  it('новая цена формата и цена показа', async () => {
    const name = 'Формат журнала'
    const rows = await by(manager, () =>
      createFormat(
        {},
        formData({ ...FORMAT, name, price: '700000', validFrom: day(0) }),
      ),
    )
    const [made] = of(rows, 'prices')
    assert.equal(made.after.price, 700000)
    const id = String(made.context.format_id)

    const next = await by(manager, () =>
      updateFormat(
        {},
        formData({
          ...FORMAT,
          id,
          name,
          pricePerImpression: '150',
          price: '900000',
          validFrom: day(3),
        }),
      ),
    )
    assert.equal(of(next, 'prices')[0].after.price, 900000)
    assert.deepEqual(of(next, 'placement_formats')[0].before, {
      price_per_impression: 0,
    })
    assert.deepEqual(of(next, 'placement_formats')[0].after, {
      price_per_impression: 150,
    })
  })

  it('новая цена пакета', async () => {
    const f = await format()
    const items = JSON.stringify([{ formatId: f.id, quantity: '1', note: '' }])
    const name = 'Пакет журнала'
    await by(manager, () =>
      createPackage(
        {},
        formData({ name, items, price: '2000000', validFrom: day(0) }),
      ),
    )
    const [row] = await getDb()
      .select()
      .from(packages)
      .where(eq(packages.name, name))
    const [priced] = await by(manager, () =>
      updatePackage(
        {},
        formData({
          id: row.id,
          version: row.updatedAt.toISOString(),
          name,
          items,
          isActive: 'on',
          price: '2500000',
          validFrom: day(4),
        }),
      ),
    )
    assert.equal(priced.context.package_id, row.id)
    assert.equal(priced.after.price, 2500000)
  })

  const contractForm = (more: Record<string, string>) =>
    formData({ status: 'active', discount: '10', ...more })

  it('договор: было и стало, у скана — только замена', async () => {
    const client = await brand()
    const [made] = await by(manager, () =>
      createContract(
        {},
        contractForm({ advertiserId: client.id, number: 'Ж-1' }),
      ),
    )
    assert.equal(made.after.number, 'Ж-1')
    const save = (more: Record<string, string>) => () =>
      updateContract(
        {},
        contractForm({
          id: made.rowId,
          advertiserId: client.id,
          number: 'Ж-1',
          ...more,
        }),
      )
    const [cut] = await by(manager, save({ discount: '15' }))
    assert.deepEqual(
      [cut.before, cut.after],
      [{ discount: 10 }, { discount: 15 }],
    )
    assert.deepEqual(cut.context, { number: 'Ж-1', advertiser_id: client.id })

    const scan = { ...file(), pathname: 'contracts/scan.pdf' }
    const [filed] = await by(
      manager,
      save({ discount: '15', file: JSON.stringify(scan) }),
    )
    assert.deepEqual([filed.before, filed.after], [{}, { file: true }])

    // Сохранили то же самое — писать нечего.
    const same = await logged(async () =>
      succeeded(
        await as(manager, save({ discount: '15', file: JSON.stringify(scan) })),
      ),
    )
    assert.deepEqual(same, [])
  })

  it('отказ записи не оставляет', async () => {
    const [mine, busy] = [await brand(), await brand()]
    const rows = await logged(async () => {
      const { errors } = await as(manager, () =>
        updateContract(
          {},
          contractForm({
            id: mine.contract.id,
            advertiserId: mine.id,
            number: busy.contract.number,
          }),
        ),
      )
      assert.ok(errors?.number)
    })
    assert.deepEqual(rows, [])
  })

  it('две правки разом: «было» второй — это «стало» первой', async () => {
    const client = await brand()
    const rows = await logged(() =>
      during(
        (tx) =>
          tx.query('update contracts set discount = 20 where id = $1', [
            client.contract.id,
          ]),
        async () =>
          succeeded(
            await as(manager, () =>
              updateContract(
                {},
                contractForm({
                  id: client.contract.id,
                  advertiserId: client.id,
                  number: client.contract.number,
                  discount: '30',
                }),
              ),
            ),
          ),
      ),
    )
    assert.deepEqual(
      rows.map((r) => [r.before.discount, r.after.discount, r.actor]),
      [
        [10, 20, ''],
        [20, 30, manager.name],
      ],
    )
  })
})

describe('заказы и брони', () => {
  it('заказ: создание, срок оплаты, позиция, услуга', async () => {
    const client = await brand()
    const work = await format({ kind: 'service' })
    const fd = orderForm(client, manager, [slot(await format(), day(0))])
    const made = await by(manager, () => createOrder({}, fd))
    assert.deepEqual(
      made.map((r) => r.entity),
      ['orders', 'order_items', 'bookings'],
    )
    const orderId = made[0].rowId

    const [due] = await by(manager, () => setPaymentDue(orderId, day(9)))
    assert.deepEqual(
      [due.before, due.after],
      [{ payment_due: null }, { payment_due: day(9) }],
    )
    assert.equal(typeof due.context.number, 'number')

    const added = await by(manager, () =>
      addOrderItem({}, itemForm(orderId, service(work))),
    )
    assert.equal(of(added, 'order_items')[0].after.amount, 200000)
    const [{ rowId: serviceId }] = of(added, 'order_services')
    const [done] = await by(manager, () => setServiceDone(serviceId, true))
    assert.equal(done.after.done_by, manager.name)
    const [undone] = await by(manager, () => setServiceDone(serviceId, false))
    assert.equal(undone.before.done_by, manager.name)
  })

  it('отмена заказа оставляет в журнале всё, что ушло каскадом', async () => {
    const client = await brand()
    const work = await format({ kind: 'service' })
    const plan = await placed(client, manager, [
      slot(await format(), day(0)),
      service(work),
    ])
    await pay(plan.slots[0].id, '70000')
    const { seen } = await orderRows(plan.id)
    const rows = await by(manager, () => cancelOrder(plan.id, seen))
    assert.ok(rows.every((r) => r.action === 'delete'))
    assert.deepEqual(
      Object.fromEntries(
        (
          [
            'orders',
            'order_items',
            'order_services',
            'bookings',
            'payment_allocations',
          ] as const
        ).map((entity) => [entity, of(rows, entity).length]),
      ),
      {
        orders: 1,
        order_items: 2,
        order_services: 1,
        bookings: 1,
        payment_allocations: 1,
      },
    )
    assert.equal(of(rows, 'orders')[0].before.campaign_name, 'Весна')
    assert.equal(of(rows, 'payment_allocations')[0].before.amount, 70000)
  })

  it('снятая позиция', async () => {
    const plan = await placed(await brand(), manager, [
      slot(await format(), day(0)),
      slot(await format(), day(1)),
    ])
    const rows = await by(manager, () =>
      removeOrderItem(plan.id, plan.items[0].id, plan.seen),
    )
    assert.equal(of(rows, 'order_items')[0].before.amount, 500000)
    assert.equal(of(rows, 'orders').length, 0)
  })

  it('бронь: создание, перенос с причиной, статус, удаление', async () => {
    const client = await brand()
    const f = await format()
    const [made] = await by(manager, () =>
      createBooking(
        {},
        formData({
          date: day(0),
          time: '12:00',
          formatId: f.id,
          managerId: manager.id,
          advertiserId: client.id,
          contractId: client.contract.id,
          campaignName: 'Весна',
          amount: '500000',
          status: 'received',
        }),
      ),
    )
    const id = made.rowId
    const moved = await by(manager, async () =>
      updateBooking(
        {},
        bookingForm(await bookingRow(id), {
          date: day(2),
          amount: '450000',
          reason: 'Клиент попросил',
        }),
      ),
    )
    const [change] = of(moved, 'bookings')
    assert.deepEqual(change.before, { date: day(0), amount: 500000 })
    assert.deepEqual(change.after, { date: day(2), amount: 450000 })
    assert.equal(of(moved, 'booking_events')[0].after.reason, 'Клиент попросил')

    const [status] = await by(manager, () => setBookingStatus(id, 'active'))
    assert.deepEqual(status.after, { status: 'active' })

    const gone = await by(manager, () => deleteBooking(id))
    assert.equal(of(gone, 'bookings')[0].before.amount, 450000)
    assert.equal(of(gone, 'booking_events')[0].before.reason, 'Клиент попросил')
  })

  it('«Выполнен» после стыковки — от того, кто внёс факт', async () => {
    const editor = await person('editor')
    // Прошедшая публикация: факт раньше неё не внести.
    const b = await single(await brand(), (await format()).id, {
      date: day(-40),
      status: 'active',
    })
    await getDb().insert(bookingMaterials).values({
      bookingId: b.id,
      version: 1,
      file: file(),
      status: 'approved',
      createdBy: 'тест',
    })
    const rows = await by(editor, () =>
      saveFact(
        {},
        formData({
          bookingId: b.id,
          outcome: 'published',
          date: b.date,
          time: b.time,
          link: 'https://t.me/daryo/1',
          amount: '',
        }),
      ),
    )
    assert.deepEqual(rows[0].after, { status: 'completed' })
  })
})

describe('оплаты', () => {
  it('поступление, зачёт, возврат в аванс, удаление', async () => {
    const client = await brand()
    const b = await single(client, (await format()).id, { amount: '40000' })
    const contractId = client.contract.id

    const [advance] = await by(manager, () =>
      addContractPayment({}, money({ contractId })),
    )
    assert.equal(advance.entity, 'payments')
    assert.equal(advance.after.amount, 100000)
    assert.ok(!('request_key' in advance.after))

    const [credit] = await by(manager, () => creditBooking(b.id))
    assert.equal(credit.after.amount, 40000)
    const [back] = await by(manager, () => returnToAdvance(credit.rowId))
    assert.equal(back.action, 'delete')
    assert.equal(back.context.booking_id, b.id)

    await by(manager, () => creditBooking(b.id))
    const [zachet] = await getDb()
      .select({ id: paymentAllocations.id })
      .from(paymentAllocations)
      .where(eq(paymentAllocations.bookingId, b.id))
    const gone = await by(manager, () =>
      deletePayment(advance.rowId, [zachet.id]),
    )
    assert.equal(of(gone, 'payments')[0].before.comment, 'Платёжка 7')
    assert.equal(of(gone, 'payment_allocations').length, 1)
  })

  it('оплата брони и заказа; повтор формы второй записи не даёт', async () => {
    const client = await brand()
    const b = await single(client, (await format()).id)
    const fd = money({ bookingId: b.id })
    const rows = await by(manager, () => addBookingPayment({}, fd))
    assert.deepEqual(
      rows.map((r) => r.entity),
      ['payments', 'payment_allocations'],
    )
    const again = await logged(async () =>
      succeeded(await as(manager, () => addBookingPayment({}, fd))),
    )
    assert.deepEqual(again, [])

    const plan = await placed(client, manager, [slot(await format(), day(6))])
    await by(manager, () => addOrderPayment({}, money({ orderId: plan.id })))
    await by(manager, () =>
      addContractPayment({}, money({ contractId: client.contract.id })),
    )
    await by(manager, () => creditOrder(plan.id))
  })
})

describe('сам журнал', () => {
  it('не правится и не стирается', async () => {
    await brand()
    const db = getDb()
    const was = await db.select().from(auditLog)
    assert.ok(was.length)
    const refused = (act: PromiseLike<unknown>) =>
      assert.rejects(
        async () => act,
        (err: Error) => /не правят/.test(`${err.message} ${err.cause}`),
      )
    await refused(db.update(auditLog).set({ actor: 'Не я' }))
    await refused(db.delete(auditLog))
    await refused(db.execute('truncate audit_log'))
    assert.deepEqual(await db.select().from(auditLog), was)
  })

  it('правка мимо кабинета — без автора, даже в том же соединении', async () => {
    const client = await brand()
    // База берёт соединения из пула: следующая правка приходит в то же самое.
    const db = await openClient()
    const change = (discount: number) =>
      db.query('update contracts set discount = $1 where id = $2', [
        discount,
        client.contract.id,
      ])
    const rows = await logged(async () => {
      try {
        const actor = new PgDialect().sqlToQuery(setActor(manager))
        await db.query('begin')
        await db.query(actor.sql, actor.params)
        await change(20)
        await db.query('commit')
        await change(30)
      } finally {
        await db.end()
      }
    })
    assert.deepEqual(
      rows.map((r) => [r.actorId, r.actor]),
      [
        [manager.id, manager.name],
        [null, ''],
      ],
    )
  })

  it('действия не пишут в журналируемые таблицы мимо writeAs', () => {
    const tables =
      'prices|contracts|orders|orderItems|orderServices|bookings|payments|paymentAllocations|users|advertisers|agencyBrands'
    const write = new RegExp(`\\.(insert|update|delete)\\((${tables})\\)`)
    const direct = new RegExp(
      `(await|return)\\s+(db|getDb\\(\\))\\s*\\.(insert|update|delete)\\((${tables})\\)`,
    )
    let seen = 0
    for (const name of readdirSync('src/app/actions')) {
      const code = readFileSync(join('src/app/actions', name), 'utf8')
      if (!write.test(code)) continue
      seen++
      assert.doesNotMatch(code, direct, name)
      // У материала меняется только файл брони, журнал за ним не следит; у
      // факта в батче — свои таблицы, статус пишется отдельно.
      if (name === 'materials.ts' || name === 'facts.ts') continue
      assert.doesNotMatch(code, /\.batch\(/, name)
      assert.match(code, /writeAs\(/, name)
    }
    assert.ok(seen >= 9, `Проверено файлов: ${seen}`)
  })
})
