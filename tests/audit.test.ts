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
  contracts,
  packages,
  paymentAllocations,
  payments,
  prices,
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
import { AUDIT_FIELDS, NO_ACTOR, type AuditEntity } from '@/lib/audit'
import { AUDIT_PAGE_SIZE, listAudit, setActor } from '@/lib/data/audit'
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
  forbidden,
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

    // Расчётная цена — показы × цена показа: меняется и от показов.
    const [fewer] = await by(manager, () =>
      updateFormat(
        {},
        formData({
          ...FORMAT,
          id,
          name,
          pricePerImpression: '150',
          impressions: '10000',
        }),
      ),
    )
    assert.deepEqual(fewer.after, { impressions: 10000 })
  })

  it('формат сразу с ценой показа, а без неё — тихо', async () => {
    const [priced] = await by(manager, () =>
      createFormat(
        {},
        formData({
          ...FORMAT,
          name: 'Расчётный',
          pricePerImpression: '150',
          impressions: '100000',
        }),
      ),
    )
    assert.deepEqual(priced.after, {
      price_per_impression: 150,
      impressions: 100000,
    })
    const quiet = await logged(async () =>
      succeeded(
        await as(manager, () =>
          createFormat({}, formData({ ...FORMAT, name: 'Без цены' })),
        ),
      ),
    )
    assert.deepEqual(quiet, [])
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
  it('ни ссылки на файл, ни ключа формы в журнале нет', async () => {
    const client = await brand()
    const [inOrder, alone] = [file(), file()]
    const f = await format()
    const fd = orderForm(client, manager, [
      slot(await format(), day(0), { file: inOrder }),
    ])
    const rows = await by(manager, () => createOrder({}, fd))
    rows.push(
      ...(await by(manager, () =>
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
            file: JSON.stringify(alone),
          }),
        ),
      )),
    )
    assert.equal(of(rows, 'bookings').length, 2)
    const json = JSON.stringify(rows)
    for (const secret of [inOrder.pathname, alone.pathname, 'request_key']) {
      assert.ok(!json.includes(secret), secret)
    }
  })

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
          conditionsMet: 'on',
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
    const [back] = await by(admin, () => returnToAdvance(credit.rowId))
    assert.equal(back.action, 'delete')
    assert.equal(back.context.booking_id, b.id)

    await by(manager, () => creditBooking(b.id))
    const [zachet] = await getDb()
      .select({ id: paymentAllocations.id })
      .from(paymentAllocations)
      .where(eq(paymentAllocations.bookingId, b.id))
    const gone = await by(admin, () =>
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
      'prices|placementFormats|contracts|orders|orderItems|orderServices|bookings|bookingEvents|payments|paymentAllocations|users|advertisers|agencyBrands'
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
    // Запросы живут отдельно от действий: сами они ничего туда не пишут.
    for (const name of readdirSync('src/lib/data')) {
      const code = readFileSync(join('src/lib/data', name), 'utf8')
      assert.doesNotMatch(code, write, name)
    }
  })
})

describe('чтение журнала', () => {
  const read = (query: Partial<Parameters<typeof listAudit>[0]> = {}) =>
    as(admin, () => listAudit({ page: 1, ...query }))

  it('видят админ и директор, остальных уводит на стартовый раздел', async () => {
    const client = await brand()
    for (const role of ['manager', 'finance', 'editor', 'viewer'] as const) {
      await forbidden(await person(role), () => listAudit({ page: 1 }))
    }
    await forbidden(client.user, () => listAudit({ page: 1 }))
    const director = await person('director')
    const { total } = await as(director, () => listAudit({ page: 1 }))
    assert.ok(total > 0)
  })

  it('отменённый заказ: одно событие, с именами снятого', async () => {
    const client = await brand()
    const f = await format()
    const plan = await placed(client, manager, [
      slot(f, day(0)),
      service(await format({ kind: 'service' })),
    ])
    await pay(plan.slots[0].id, '70000')
    // Правка одной только услуги находится по номеру заказа.
    const { number } = plan.order
    await getDb().execute(
      `update order_services set quantity = quantity + 1 where order_item_id in
       (select id from order_items where order_id = '${plan.id}')`,
    )
    const [alone] = (await read({ q: `№ ${number}` })).events
    assert.match(alone.text, /услуга .* изменена$/)

    const { seen } = await orderRows(plan.id)
    succeeded(await as(manager, () => cancelOrder(plan.id, seen)))

    // Заказа уже нет, а по номеру он находится: и оформление, и отмена.
    const found = await read({ q: `№ ${number}` })
    assert.deepEqual(
      found.events.map((e) => e.text),
      [
        `Заказ № ${number} отменён`,
        alone.text,
        // Зачёт заготовка пишет сама, без кабинета.
        found.events[2].text,
        `Заказ № ${number} оформлен`,
      ],
    )
    assert.match(found.events[2].text, /^Зачёт 70\s000 сум внесён$/)
    assert.equal(found.events[2].actor, '')
    assert.equal(found.total, 4)
    const [cancelled] = found.events
    assert.equal(cancelled.actor, manager.name)
    assert.equal(cancelled.section, 'orders')
    assert.ok(cancelled.changes.some((c) => c.from === client.name))
    const texts = cancelled.lines.map((l) => l.text).join('|')
    assert.ok(texts.includes(`${f.name} снята`), texts)
    assert.match(texts, /Зачёт 70\s000 сум снят/)
    assert.doesNotMatch(JSON.stringify(found.events), /запись удалена/)
    // Под отбор «Оплаты» подходит одна строка — показываем всё действие.
    const paid = await read({ q: `№ ${number}`, section: 'payments' })
    assert.deepEqual(paid.events[0], cancelled)
    // Ни одного id из базы на экране.
    const shown = found.events.map((e) => ({ ...e, id: '' }))
    assert.doesNotMatch(JSON.stringify(shown), /[0-9a-f]{8}-[0-9a-f]{4}-/)
  })

  it('по номеру договора — его правки, оплаты и брони, но не чужие', async () => {
    const [mine, other] = [await brand(), await brand()]
    const b = await single(mine, (await format()).id)
    await single(other, (await format()).id)
    await by(manager, () => addBookingPayment({}, money({ bookingId: b.id })))
    const { events } = await read({ q: mine.contract.number })
    assert.deepEqual(
      events.map((e) => e.section),
      ['payments', 'orders', 'contracts'],
    )
    assert.ok(!JSON.stringify(events).includes(other.contract.number))
    // Процент — это знак, а не «что угодно».
    assert.deepEqual((await read({ q: '%' })).events, [])
    // В кабинете номер написан со знаком: «Договор № Д-12».
    assert.deepEqual(
      (await read({ q: `№ ${mine.contract.number}` })).events,
      events,
    )
  })

  it('№ — с начала номера; один знак поиск не ломает', async () => {
    const { contract } = await brand()
    const tail = contract.number.replace(/^\D+/, '')
    const sections = async (q: string) =>
      (await read({ q, section: 'contracts' })).events.map((e) => e.text)
    const mine = `Договор ${contract.number} добавлен`
    assert.ok((await sections(tail)).includes(mine))
    assert.ok(!(await sections(`№ ${tail}`)).includes(mine))
    assert.deepEqual(await sections('№'), [])
  })

  it('зачёт находится по договору оплаты, даже если бронь уже на другом', async () => {
    const [payer, other] = [await brand(), await brand()]
    const b = await single(other, (await format()).id)
    const [payment] = await getDb()
      .insert(payments)
      .values({
        contractId: payer.contract.id,
        amount: '100000',
        paidAt: new Date(),
        requestKey: crypto.randomUUID(),
        createdBy: 'тест',
      })
      .returning()
    await getDb().insert(paymentAllocations).values({
      paymentId: payment.id,
      bookingId: b.id,
      amount: '40000',
      createdBy: 'тест',
    })
    const { events } = await read({ q: payer.contract.number })
    assert.match(events[0].text, /^Зачёт 40\s000 сум внесён$/)
  })

  it('отбор: раздел, автор, дни по Ташкенту', async () => {
    const boss = await person('admin')
    const client = await brand()
    await by(boss, () =>
      addContractPayment({}, money({ contractId: client.contract.id })),
    )
    const mine = await read({ actor: boss.id })
    assert.equal(mine.total, 1)
    assert.ok(mine.people.some((p) => p.id === boss.id))
    assert.ok(mine.people.some((p) => p.id === NO_ACTOR))
    assert.equal((await read({ actor: boss.id, section: 'prices' })).total, 0)
    assert.equal((await read({ actor: boss.id, section: 'payments' })).total, 1)
    const outside = await read({ actor: NO_ACTOR })
    assert.ok(outside.events.every((e) => e.actor === ''))

    // 20:30 UTC 10 марта — в Ташкенте уже 11-е.
    const night = crypto.randomUUID()
    await getDb()
      .insert(auditLog)
      .values({
        tx: 1,
        at: new Date('2026-03-10T20:30:00Z'),
        actorId: night,
        actor: 'Ночная смена',
        entity: 'contracts',
        rowId: client.contract.id,
        action: 'update',
        context: { number: client.contract.number },
        before: {},
        after: { file: true },
      })
    const between = async (from: string, to: string) =>
      (await read({ actor: night, from, to })).total
    assert.equal(await between('2026-03-11', '2026-03-11'), 1)
    assert.equal(await between('2026-03-09', '2026-03-10'), 0)
    assert.equal(await between('2026-03-12', '2026-03-13'), 0)
  })

  it('прежняя цена — та, что действовала бы в этот день', async () => {
    const f = await format()
    const add = (price: string, validFrom: string) =>
      getDb()
        .insert(prices)
        .values({ formatId: f.id, price, validFrom, createdBy: 'тест' })
    await add('2000000', day(10))
    // Внесена позже, но действует раньше: 2 000 000 к ней не относится.
    await add('1500000', day(5))
    const { events } = await read({ section: 'prices' })
    const [late, early] = events
    assert.match(late.changes[0].from ?? '', /^1\s000\s000 сум$/)
    assert.match(early.changes[0].from ?? '', /^1\s000\s000 сум$/)
    assert.match(late.changes[0].to ?? '', /^1\s500\s000 сум$/)
  })

  it('правка самой цены: «было» — своё, а не предыдущей строки', async () => {
    const f = await format()
    const [added] = await getDb()
      .insert(prices)
      .values({
        formatId: f.id,
        price: '1500000',
        validFrom: day(5),
        createdBy: 'тест',
      })
      .returning()
    await getDb()
      .update(prices)
      .set({ price: '1700000' })
      .where(eq(prices.id, added.id))
    const [fixed] = (await read({ section: 'prices' })).events
    assert.match(fixed.changes[0].from ?? '', /^1\s500\s000 сум$/)
  })

  it('таблицу, которой код не знает, пропускаем, а не падаем', async () => {
    const stranger = crypto.randomUUID()
    await getDb().execute(
      `insert into audit_log (tx, actor_id, actor, entity, row_id, action, context, before, after)
       values (1, '${stranger}', 'Новее', 'из_будущего', '${stranger}', 'insert', '{}', '{}', '{}')`,
    )
    const { events, total } = await read({ actor: stranger })
    assert.deepEqual([events, total], [[], 0])
    // И рядом со знакомой в том же действии.
    await getDb().execute(
      `insert into audit_log (tx, actor_id, actor, entity, row_id, action, context, before, after)
       select 2, '${stranger}', 'Новее', entity, '${stranger}', 'update', '{"number":"Я-1"}', '{}', '{}'
       from unnest(array['из_будущего', 'contracts']) entity`,
    )
    const mixed = await read({ actor: stranger })
    assert.deepEqual(
      mixed.events.map((e) => [e.text, e.lines.length]),
      [['Договор Я-1 изменён', 0]],
    )
  })

  it('страницы не теряют и не повторяют; лишняя — последняя', async () => {
    const client = await brand()
    for (let i = 0; i < AUDIT_PAGE_SIZE + 1; i++) {
      await getDb()
        .update(contracts)
        .set({ discount: String(20 + i) })
        .where(eq(contracts.id, client.contract.id))
    }
    const q = client.contract.number
    const [first, second, far] = [
      await read({ q }),
      await read({ q, page: 2 }),
      await read({ q, page: 99 }),
    ]
    assert.equal(first.events.length, AUDIT_PAGE_SIZE)
    const ids = [...first.events, ...second.events].map((e) => e.id)
    assert.equal(new Set(ids).size, first.total)
    assert.equal(ids.length, first.total)
    assert.equal(far.page, 2)
    assert.deepEqual(far.events, second.events)
  })

  it('встречные правки — в том порядке, в каком легли', async () => {
    const client = await brand()
    const [slow, quick] = [await openClient(), await openClient()]
    const change = (db: typeof slow, discount: number) =>
      db.query('update contracts set discount = $1 where id = $2', [
        discount,
        client.contract.id,
      ])
    try {
      // Началась раньше, а записала позже: по времени она «старше».
      await slow.query('begin')
      await slow.query('select 1')
      await change(quick, 20)
      await change(slow, 30)
      await slow.query('commit')
    } finally {
      await Promise.all([slow.end(), quick.end()])
    }
    const { events } = await read({
      q: client.contract.number,
      section: 'contracts',
    })
    assert.deepEqual(
      events.slice(0, 2).map((e) => e.changes[0]),
      [
        { label: 'Скидка', from: '20%', to: '30%' },
        { label: 'Скидка', from: '10%', to: '20%' },
      ],
    )
  })

  it('каждая колонка либо подписана, либо скрыта намеренно', async () => {
    /** Чего в журнале нет; новую колонку надо отнести сюда или подписать. */
    const HIDDEN: Partial<Record<AuditEntity, string[]>> = {
      prices: ['seq'],
      placement_formats: [
        'sku',
        'name',
        'category',
        'channel',
        'kind',
        'unit',
        'slots_per_unit',
        'min_quantity',
        'banner',
        'package_only',
        'color',
        'description',
        'includes',
        'media',
        'position',
        'is_active',
      ],
      orders: ['request_key'],
      order_items: ['position'],
      order_services: ['position', 'pool_id', 'pool_load'],
      bookings: ['file'],
      payments: ['request_key', 'seq'],
      users: ['salt', 'first_name', 'last_name'],
      advertisers: [
        'kind',
        'name',
        'legal_name',
        'contact',
        'email',
        'creative_required',
        'requisites',
        'color',
        'logo',
      ],
    }
    // Таблицы с триггером журнала — ровно те, что код умеет назвать.
    const traced = await getDb().execute<{ name: string }>(
      `select distinct tgrelid::regclass::text as name from pg_trigger
       where tgfoid = 'audit_row'::regproc`,
    )
    assert.deepEqual(
      traced.rows.map((r) => r.name).toSorted(),
      Object.keys(AUDIT_FIELDS).toSorted(),
    )
    const { rows } = await getDb().execute<{ entity: string; name: string }>(
      `select table_name as entity, column_name as name
       from information_schema.columns where table_schema = 'public'`,
    )
    for (const [entity, fields] of Object.entries(AUDIT_FIELDS)) {
      assert.deepEqual(
        rows
          .filter((r) => r.entity === entity)
          .map((r) => r.name)
          .toSorted(),
        [
          'id',
          ...rows
            .filter((r) => r.entity === entity)
            .map((r) => r.name)
            .filter((n) => n === 'created_at' || n === 'updated_at'),
          ...Object.keys(fields),
          ...(HIDDEN[entity as AuditEntity] ?? []),
        ].toSorted(),
        entity,
      )
    }
    // И то, что в журнале уже есть, — только из подписанного.
    for (const row of await getDb().select().from(auditLog)) {
      for (const key of Object.keys({ ...row.before, ...row.after })) {
        assert.ok(key in AUDIT_FIELDS[row.entity], `${row.entity}.${key}`)
      }
    }
  })
})
