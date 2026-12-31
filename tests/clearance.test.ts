import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { eq } from 'drizzle-orm'
import { getDb } from '@/db'
import {
  bookingFacts,
  bookingMaterials,
  bookings,
  contracts,
  orders,
  paymentAllocations,
  payments,
  publicationPermits,
} from '@/db/schema'
import { PaymentsBlock } from '@/components/calendar/PaymentsBlock'
import { ContractClearance } from '@/components/clearance/ContractClearance'
import { SlotClearance } from '@/components/clearance/SlotClearance'
import { FactBlock } from '@/components/facts/FactBlock'
import { ConfirmProvider } from '@/components/ui/Confirm'
import { ToastProvider } from '@/components/ui/Toast'
import { grantPermit, revokePermit } from '@/app/actions/clearance'
import {
  deleteBooking,
  setBookingStatus,
  updateBooking,
} from '@/app/actions/bookings'
import { createContract, updateContract } from '@/app/actions/contracts'
import { deleteFact, saveFact } from '@/app/actions/facts'
import {
  creditBooking,
  deletePayment,
  returnToAdvance,
} from '@/app/actions/payments'
import {
  cancelOrder,
  removeOrderItem,
  setPaymentDue,
} from '@/app/actions/orders'
import { bookingsBetween } from '@/lib/data/bookings'
import { contractClearance } from '@/lib/data/clearance'
import { factsForReport, listFacts } from '@/lib/data/facts'
import { contractFinance } from '@/lib/data/finance'
import { workday } from '@/lib/data/today'
import type { Role } from '@/lib/roles'
import { addDays, todayTashkent } from '@/lib/week'
import { cabinet, linked } from './db/market'
import {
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
  orderRows,
  pack,
  person,
  payItem,
  placed,
  service,
  setupStand,
  single,
  slot,
  succeeded,
} from './db/stand'
import { revalidated } from './stubs/cache'

/* Финансовый допуск: просрочка, предоплата, разрешения и кто что видит. */

type Person = Awaited<ReturnType<typeof person>>
type Client = Awaited<ReturnType<typeof brand>>
type Contract = { contract: { id: string } }
const staff = {} as Record<Role, Person>
setupStand(async () => {
  for (const role of [
    'admin',
    'director',
    'manager',
    'finance',
    'editor',
    'data',
    'viewer',
  ] as const) {
    staff[role] = await person(role)
  }
})

// tsx собирает .jsx (наш Toast) по-старому: ему нужен React в глобальной области.
Object.assign(globalThis, { React })

const today = todayTashkent()
const due = addDays(today, -5)
const soon = addDays(today, 2)
const at = (date: string, time = '12:00') =>
  new Date(`${date}T${time}:00+05:00`)

const contractRow = async (id: string) =>
  (await getDb().select().from(contracts).where(eq(contracts.id, id)))[0]
const setContract = (
  own: Contract,
  values: Partial<typeof contracts.$inferInsert>,
) =>
  getDb().update(contracts).set(values).where(eq(contracts.id, own.contract.id))

/** Публикация; материал согласован, чтобы расхождение было только из-за денег. */
async function post(
  own: { id: string; contract: { id: string } },
  values: Partial<typeof bookings.$inferInsert> = {},
) {
  const row = await single(own, (await format()).id, {
    date: soon,
    status: 'active',
    ...values,
  })
  await getDb().insert(bookingMaterials).values({
    bookingId: row.id,
    version: 1,
    status: 'approved',
    file: file(),
    createdBy: 'тест',
  })
  return row
}

/** Клиент с долгом 500 000, срок которого прошёл `due`. */
async function debtor(client?: Client) {
  const own = client ?? (await brand())
  await setContract(own, { paymentDate: due })
  const debt = await post(own, {
    date: addDays(today, -15),
    createdAt: at(addDays(today, -20)),
  })
  return { own, debt }
}

/** Деньги с датой поступления, зачтённые в публикацию. */
async function paid(bookingId: string, amount: string, paidAt = new Date()) {
  const { contractId } = await bookingRow(bookingId)
  const [payment] = await getDb()
    .insert(payments)
    .values({
      contractId: contractId!,
      amount,
      paidAt,
      requestKey: crypto.randomUUID(),
      createdBy: 'касса',
    })
    .returning()
  await getDb()
    .insert(paymentAllocations)
    .values({ paymentId: payment.id, bookingId, amount, createdBy: 'касса' })
}

/** Разрешение, выданное в прошлом. */
const permitted = (
  own: Contract,
  untilDate: string,
  createdAt: Date,
  revokedAt: Date | null = null,
) =>
  getDb().insert(publicationPermits).values({
    contractId: own.contract.id,
    untilDate,
    reason: 'было',
    requestKey: crypto.randomUUID(),
    createdBy: 'директор',
    createdAt,
    revokedAt,
  })

const slotOf = async (who: Person, id: string) => {
  const { date } = await bookingRow(id)
  const found = (await as(who, () => bookingsBetween(date, date))).find(
    (r) => r.id === id,
  )
  assert.ok(found)
  return found
}
const clearance = async (id: string, who: Person = staff.admin) =>
  (await slotOf(who, id)).clearance
const state = async (id: string) => (await clearance(id))?.state

const grantForm = (own: Contract, over: Record<string, string> = {}) =>
  formData({
    contractId: own.contract.id,
    requestKey: crypto.randomUUID(),
    until: soon,
    reason: 'Клиент платит в пятницу',
    ...over,
  })
const grant = (own: Contract, over = {}, who: Person = staff.director) =>
  as(who, () => grantPermit({}, grantForm(own, over)))
const permits = (own: Contract) =>
  getDb()
    .select()
    .from(publicationPermits)
    .where(eq(publicationPermits.contractId, own.contract.id))
    .orderBy(publicationPermits.createdAt)

/** Внести факт выхода и прочитать отметку и сообщение. */
async function release(id: string, date: string, time = '12:00') {
  const { message } = succeeded(
    await as(staff.editor, () =>
      saveFact(
        {},
        formData({
          bookingId: id,
          outcome: 'published',
          date,
          time,
          conditionsMet: 'on',
        }),
      ),
    ),
  )
  const [fact] = await getDb()
    .select()
    .from(bookingFacts)
    .where(eq(bookingFacts.bookingId, id))
  return { cleared: fact.paymentCleared, message: message ?? '' }
}

describe('просрочка', () => {
  it('закрывает все публикации договора, но не других клиентов', async () => {
    const { own, debt } = await debtor()
    const [a, b] = [await post(own), await post(own, { status: 'sent' })]
    const other = await post(await brand())
    assert.equal(await state(a.id), 'blocked')
    assert.equal(await state(b.id), 'blocked')
    assert.equal(await state(other.id), 'cleared')
    assert.equal((await clearance(a.id))?.late, 500_000)
    // Долг погасили — допуск вернулся сам.
    await paid(debt.id, '499999.99')
    assert.equal(await state(a.id), 'blocked')
    await paid(debt.id, '0.01')
    assert.equal(await state(a.id), 'cleared')
  })

  it('в день срока её ещё нет, на следующий — есть', async () => {
    const { own } = await debtor()
    const next = await post(own)
    await setContract(own, { paymentDate: today })
    assert.equal(await state(next.id), 'cleared')
    await setContract(own, { paymentDate: addDays(today, -1) })
    assert.equal(await state(next.id), 'blocked')
  })

  it('та же, что в «Финансах»: заявка, невышедшая и аванс не в счёт', async () => {
    const { own, debt } = await debtor()
    const next = await post(own)
    const late = async () => {
      const finance = await as(staff.admin, () =>
        contractFinance(own.contract.id),
      )
      const now = (await clearance(next.id))?.late
      assert.equal(now, finance?.totals.late)
      return now
    }
    assert.equal(await late(), 500_000)
    // Деньги пришли, но никуда не зачтены.
    await getDb().insert(payments).values({
      contractId: own.contract.id,
      amount: '900000',
      paidAt: new Date(),
      requestKey: crypto.randomUUID(),
      createdBy: 'касса',
    })
    assert.equal(await late(), 500_000)
    await getDb()
      .update(bookings)
      .set({ status: 'sent' })
      .where(eq(bookings.id, debt.id))
    assert.equal(await late(), 0)
    await getDb()
      .update(bookings)
      .set({ status: 'active' })
      .where(eq(bookings.id, debt.id))
    await getDb()
      .insert(bookingFacts)
      .values({ bookingId: debt.id, outcome: 'missed', createdBy: 'тест' })
    assert.equal(await late(), 0)
  })

  it('долг заказа — по его сроку; без договора не проверяем', async () => {
    const own = await brand()
    const plan = await placed(own, staff.manager, [
      slot(await format(), day(0)),
    ])
    const next = await post(own)
    assert.equal(await state(next.id), 'cleared')
    await getDb()
      .update(orders)
      .set({ paymentDue: due })
      .where(eq(orders.id, plan.id))
    assert.equal(await state(next.id), 'blocked')
    const loose = await post(own, { contractId: null })
    assert.equal(await clearance(loose.id), null)
    const out = await post(own, { contractId: null, date: due })
    assert.equal((await release(out.id, due)).cleared, true)
  })
})

describe('предоплата', () => {
  /** Публикация за 100 000.01 по договору с этим процентом. */
  const withPrepay = async (prepayPercent: string) => {
    const own = await brand()
    await setContract(own, { prepayPercent })
    return post(own, { amount: '100000.01' })
  }

  it('0 % — не нужна, 50 и 100 % — до последнего тийина', async () => {
    assert.equal(await state((await withPrepay('0')).id), 'cleared')
    for (const [percent, almost] of [
      ['50', '50000.00'],
      ['100', '100000.00'],
    ]) {
      const row = await withPrepay(percent)
      assert.equal(await state(row.id), 'blocked')
      assert.equal((await clearance(row.id))?.need, Number(almost) + 0.01)
      await paid(row.id, almost)
      assert.equal(await state(row.id), 'blocked', percent)
      await paid(row.id, '0.01')
      assert.equal(await state(row.id), 'cleared', percent)
    }
  })

  it('аванс без зачёта и деньги соседней публикации не считаются', async () => {
    const own = await brand()
    await setContract(own, { prepayPercent: '50' })
    const [a, b] = [await post(own), await post(own)]
    await paid(b.id, '500000')
    assert.deepEqual(
      [await state(a.id), await state(b.id)],
      ['blocked', 'cleared'],
    )
    const c = await clearance(a.id)
    assert.deepEqual([c?.need, c?.prepaid], [250_000, 0])
  })

  it('пакет — целиком: у публикации с нулевой долей допуска тоже нет', async () => {
    const own = await brand()
    await setContract(own, { prepayPercent: '50' })
    const formats = [await format(), await format()]
    const plan = await placed(own, staff.manager, [
      {
        id: (await pack(formats)).id,
        kind: 'package',
        slots: formats.map((f) => ({ formatId: f.id, date: day(0) })),
        amount: 3_000_000,
      },
    ])
    const [first, zero] = plan.slots
    // Вся сумма — на первой публикации.
    await getDb()
      .update(bookings)
      .set({ amount: '3000000' })
      .where(eq(bookings.id, first.id))
    await getDb()
      .update(bookings)
      .set({ amount: '0' })
      .where(eq(bookings.id, zero.id))
    await paid(first.id, '1499999.99')
    assert.equal(await state(zero.id), 'blocked')
    assert.equal((await clearance(zero.id))?.need, 1_500_000)
    await paid(first.id, '0.01')
    assert.equal(await state(zero.id), 'cleared')
    assert.equal(await state(first.id), 'cleared')
  })
})

describe('разрешение', () => {
  it('действует до плановой даты включительно и только на просрочку', async () => {
    const { own } = await debtor()
    const [inside, outside] = [
      await post(own),
      await post(own, { date: addDays(soon, 1) }),
    ]
    succeeded(await grant(own))
    const c = await clearance(inside.id)
    assert.deepEqual([c?.state, c?.until], ['permitted', soon])
    assert.equal(await state(outside.id), 'blocked')
    // Долг остался долгом.
    assert.equal(c?.late, 500_000)
    await setContract(own, { prepayPercent: '10' })
    assert.equal(await state(inside.id), 'blocked')
    await paid(inside.id, '50000')
    assert.equal(await state(inside.id), 'permitted')
  })

  it('отзыв закрывает снова; повторный отзыв не меняет первого', async () => {
    const { own } = await debtor()
    const next = await post(own)
    succeeded(await grant(own))
    const [permit] = await permits(own)
    succeeded(await as(staff.admin, () => revokePermit(permit.id)))
    assert.equal(await state(next.id), 'blocked')
    const again = await as(staff.director, () => revokePermit(permit.id))
    assert.match(again.error ?? '', /уже отозвано/)
    const [saved] = await permits(own)
    assert.equal(saved.revokedBy, staff.admin.name)
    assert.ok(saved.revokedAt)
  })

  it('новое заменяет прежнее, а повтор отправки второго не создаёт', async () => {
    const { own } = await debtor()
    const next = await post(own)
    const requestKey = crypto.randomUUID()
    succeeded(await grant(own, { requestKey }))
    const repeat = succeeded(
      await grant(own, { requestKey, until: addDays(soon, 5) }),
    )
    assert.match(repeat.message ?? '', /уже выдано/)
    const [only, ...more] = await permits(own)
    assert.deepEqual(
      [only.untilDate, only.revokedAt, more.length],
      [soon, null, 0],
    )
    // Короче прежнего: действует новое, а не то, что длиннее.
    succeeded(await grant(own, { until: today }))
    const all = await permits(own)
    assert.equal(all.length, 2)
    assert.equal(all[0].revokedBy, staff.director.name)
    assert.equal(await state(next.id), 'blocked')
  })

  it('две выдачи и двойной клик разом: действующее одно', async () => {
    const { own } = await debtor()
    const requestKey = crypto.randomUUID()
    const states = await during(
      (tx) =>
        tx.query('select id from contracts where id = $1 for update', [
          own.contract.id,
        ]),
      () =>
        Promise.all([
          grant(own, { requestKey }),
          grant(own, { requestKey }),
          grant(own, {}, staff.admin),
        ]),
      3,
    )
    states.forEach(succeeded)
    const all = await permits(own)
    assert.equal(all.length, 2)
    assert.equal(all.filter((p) => !p.revokedAt).length, 1)
  })

  it('кончившееся остаётся в истории неотозванным', async () => {
    const { own } = await debtor()
    await permitted(own, addDays(today, -1), at(addDays(today, -4)))
    succeeded(await grant(own))
    const { permits: listed, late } = await contractClearance(own.contract.id)
    assert.equal(late, 500_000)
    assert.deepEqual(
      listed.map((p) => [p.untilDate, p.active, p.revokedAt]),
      [
        [soon, true, null],
        [addDays(today, -1), false, null],
      ],
    )
  })

  it('без причины, с прошедшей и битой датой не выдаётся', async () => {
    const { own } = await debtor()
    for (const [over, field] of [
      [{ reason: '  ' }, 'reason'],
      [{ until: '' }, 'until'],
      [{ until: '2027-02-31' }, 'until'],
      [{ until: addDays(today, -1) }, 'until'],
    ] as const) {
      const { errors } = await changesNothing(() => grant(own, over))
      assert.deepEqual(Object.keys(errors ?? {}), [field])
    }
    for (const over of [
      { contractId: 'нет' },
      { contractId: crypto.randomUUID() },
      { requestKey: '' },
    ]) {
      assert.ok((await changesNothing(() => grant(own, over))).error)
    }
    succeeded(await grant(own, { until: today }))
  })

  it('выдают и отзывают только директор и admin', async () => {
    const { own } = await debtor()
    succeeded(await grant(own, {}, staff.admin))
    const [permit] = await permits(own)
    for (const who of [
      staff.manager,
      staff.finance,
      staff.editor,
      staff.data,
      staff.viewer,
      own.user,
    ]) {
      await forbidden(who, () => grantPermit({}, grantForm(own)))
      await forbidden(who, () => revokePermit(permit.id))
    }
  })

  it('выдача и отзыв обновляют все экраны, где виден допуск', async () => {
    const { own } = await debtor()
    const screens = [
      '/today',
      '/facts',
      '/calendar',
      '/orders',
      '/orders/plans',
      '/orders/plans/[id]',
      '/orders/finance',
      '/orders/finance/[contractId]',
    ]
    succeeded(await grant(own))
    for (const path of screens) assert.ok(revalidated.has(path), path)
    revalidated.clear()
    const [permit] = await permits(own)
    succeeded(await as(staff.director, () => revokePermit(permit.id)))
    for (const path of screens) assert.ok(revalidated.has(path), path)
  })
})

describe('факт', () => {
  it('без допуска — расхождение, «Выполнен» не ставится', async () => {
    const { own } = await debtor()
    const out = await post(own, { date: addDays(today, -2) })
    const { cleared, message } = await release(out.id, out.date)
    assert.equal(cleared, false)
    assert.match(message, /расхождение · Вышла без финансового допуска/)
    assert.equal((await bookingRow(out.id)).status, 'active')
    const { rows } = await as(staff.editor, () =>
      listFacts({ page: 1, advertiserId: own.id }),
    )
    assert.equal(rows.find((r) => r.id === out.id)?.verdict, 'mismatch')
    // Допуск уже записан в факте: второй раз на экране его не считаем.
    assert.equal((await slotOf(staff.admin, out.id)).clearance, null)
  })

  it('с допуском — «Выполнен»', async () => {
    const out = await post(await brand(), { date: addDays(today, -2) })
    assert.equal((await release(out.id, out.date)).cleared, true)
    assert.equal((await bookingRow(out.id)).status, 'completed')
  })

  it('сроки — на день выхода: в день срока можно, на следующий — нет', async () => {
    const { own } = await debtor()
    const [a, b] = [
      await post(own, { date: due }),
      await post(own, { date: addDays(due, 1) }),
    ]
    assert.equal((await release(a.id, due, '23:59')).cleared, true)
    assert.equal((await release(b.id, addDays(due, 1), '00:00')).cleared, false)
  })

  it('оплата после выхода нарушение не стирает, до выхода — засчитана', async () => {
    const when = addDays(today, -2)
    for (const [paidAt, cleared] of [
      [at(when, '12:01'), false],
      [at(when, '12:00'), true],
    ] as const) {
      const { own, debt } = await debtor()
      const out = await post(own, { date: when })
      await paid(debt.id, '500000', paidAt)
      assert.equal((await release(out.id, when)).cleared, cleared)
    }
  })

  it('предоплата после выхода — тоже нет', async () => {
    const when = addDays(today, -2)
    for (const [paidAt, cleared] of [
      [at(when, '12:01'), false],
      [at(when, '12:00'), true],
    ] as const) {
      const own = await brand()
      await setContract(own, { prepayPercent: '100' })
      const out = await post(own, { date: when })
      await paid(out.id, '500000', paidAt)
      assert.equal((await release(out.id, when)).cleared, cleared)
    }
  })

  it('разрешение: выдано до выхода и к нему не отозвано', async () => {
    const when = addDays(today, -2)
    const [before, after] = [at(when, '11:00'), at(when, '12:01')]
    for (const [name, until, created, revoked, cleared] of [
      ['выдано до', when, before, null, true],
      ['выдано после', when, after, null, false],
      ['отозвано до', when, before, at(when, '11:59'), false],
      ['отозвано после', when, before, after, true],
      ['плановая дата позже', addDays(when, -1), before, null, false],
    ] as const) {
      const { own } = await debtor()
      await permitted(own, until, created, revoked)
      const out = await post(own, { date: when })
      assert.equal((await release(out.id, when)).cleared, cleared, name)
    }
  })

  it('решает плановая дата, а не день выхода', async () => {
    const plan = addDays(today, -3)
    const { own } = await debtor()
    await permitted(own, plan, at(addDays(today, -4)))
    const out = await post(own, { date: plan })
    assert.equal((await release(out.id, addDays(today, -1))).cleared, true)
  })

  it('долг, оформленный после выхода, его не портит', async () => {
    const when = addDays(today, -2)
    const own = await brand()
    const out = await post(own, {
      date: when,
      createdAt: at(addDays(today, -20)),
    })
    // Срок заказа прошёл раньше выхода, но сам заказ появился сегодня.
    const plan = await placed(own, staff.manager, [
      slot(await format(), day(0)),
      service(await format({ kind: 'service' })),
    ])
    await getDb()
      .update(orders)
      .set({ paymentDue: due })
      .where(eq(orders.id, plan.id))
    assert.equal((await release(out.id, when)).cleared, true)
    const next = await post(own)
    assert.equal(await state(next.id), 'blocked')
  })

  it('не внесён, а время прошло — допуск на плановое время', async () => {
    const when = addDays(today, -2)
    const { own, debt } = await debtor()
    const out = await post(own, { date: when })
    await paid(debt.id, '500000')
    assert.equal(await state(out.id), 'blocked')
    assert.equal(await state((await post(own)).id), 'cleared')
  })

  it('правка факта отметку не трогает, что бы ни стало с договором', async () => {
    const when = addDays(today, -2)
    // Вышла чисто, потом подняли предоплату и приняли просроченную заявку.
    const own = await brand()
    await setContract(own, { paymentDate: due })
    const request = await post(own, {
      status: 'sent',
      createdAt: at(addDays(today, -20)),
    })
    const clean = await post(own, { date: when })
    assert.equal((await release(clean.id, when)).cleared, true)
    await setContract(own, { prepayPercent: '50' })
    assert.equal((await release(clean.id, when)).cleared, true)
    await setContract(own, { prepayPercent: '0' })
    const setStatus = (id: string, status: 'sent' | 'active') =>
      getDb().update(bookings).set({ status }).where(eq(bookings.id, id))
    await setStatus(request.id, 'active')
    const again = await release(clean.id, when)
    assert.equal(again.cleared, true)
    assert.match(again.message, /стыковалась/)

    // Вышла с нарушением, потом долг спрятали в заявку.
    const { own: other, debt } = await debtor()
    const broken = await post(other, { date: when })
    assert.equal((await release(broken.id, when)).cleared, false)
    await setStatus(debt.id, 'sent')
    const hidden = await release(broken.id, when)
    assert.equal(hidden.cleared, false)
    assert.match(hidden.message, /расхождение/)
    assert.equal((await bookingRow(broken.id)).status, 'active')
  })

  it('разрешили и выпустили в одну минуту — нарушения нет', async () => {
    const when = addDays(today, -2)
    const { own } = await debtor()
    const [same, before] = [
      await post(own, { date: when }),
      await post(own, { date: when }),
    ]
    await permitted(own, soon, new Date(at(when).getTime() + 40_000))
    assert.equal((await release(same.id, when)).cleared, true)
    assert.equal((await release(before.id, when, '11:59')).cleared, false)
  })

  it('удалили и внесли снова — тот же итог; новое время считает заново', async () => {
    const when = addDays(today, -2)
    const { own } = await debtor()
    const out = await post(own, { date: when })
    assert.equal((await release(out.id, when)).cleared, false)
    succeeded(await grant(own))
    assert.equal((await release(out.id, when)).cleared, false)
    succeeded(await as(staff.editor, () => deleteFact(out.id)))
    assert.equal((await release(out.id, when)).cleared, false)
    // Время исправили на раннее, когда срок ещё не прошёл.
    assert.equal((await release(out.id, due)).cleared, true)
  })

  it('внесённый до правила и невышедшая — без отметки', async () => {
    const when = addDays(today, -2)
    const { own } = await debtor()
    const old = await post(own, { date: when })
    await getDb()
      .insert(bookingFacts)
      .values({
        bookingId: old.id,
        outcome: 'published',
        publishedAt: at(when),
        materialApproved: true,
        createdBy: 'раньше',
      })
    const { cleared, message } = await release(old.id, when)
    assert.equal(cleared, null)
    assert.match(message, /стыковалась/)
    assert.equal((await release(old.id, when, '12:05')).cleared, null)
    const missed = await post(own, { date: when })
    succeeded(
      await as(staff.editor, () =>
        saveFact(
          {},
          formData({
            bookingId: missed.id,
            outcome: 'missed',
            comment: 'сняли',
          }),
        ),
      ),
    )
    const [fact] = await getDb()
      .select()
      .from(bookingFacts)
      .where(eq(bookingFacts.bookingId, missed.id))
    assert.equal(fact.paymentCleared, null)
  })

  it('допуск считается при записи, а не до неё', async () => {
    const when = addDays(today, -2)
    const { own, debt } = await debtor()
    const out = await post(own, { date: when })
    // Пока факт ждёт бронь, приходит оплата с датой до выхода.
    const saved = await during(
      (tx) =>
        tx.query('select id from bookings where id = $1 for update', [out.id]),
      () => release(out.id, when),
      1,
      () => paid(debt.id, '500000', at(when, '11:00')),
    )
    assert.equal(saved.cleared, true)
  })
})

describe('срок и предоплату не меняют в обход допуска', () => {
  const contractForm = async (
    own: Client,
    over: Record<string, string> = {},
  ) => {
    const c = await contractRow(own.contract.id)
    return formData({
      id: c.id,
      advertiserId: own.id,
      number: c.number,
      campaignName: c.campaignName,
      startDate: c.startDate ?? '',
      endDate: c.endDate ?? '',
      paymentDate: c.paymentDate ?? '',
      status: c.status,
      discount: c.discount,
      prepayPercent: c.prepayPercent,
      ...over,
    })
  }
  const edit = async (who: Person, own: Client, over = {}) => {
    const fd = await contractForm(own, over)
    return as(who, () => updateContract({}, fd))
  }

  it('договор с просрочкой: менеджеру нельзя ни позже, ни раньше, ни убрать', async () => {
    const { own } = await debtor()
    for (const paymentDate of [addDays(today, 5), addDays(today, -30), '']) {
      const { errors } = await changesNothing(() =>
        edit(staff.manager, own, { paymentDate, campaignName: 'другая' }),
      )
      assert.match(errors?.paymentDate ?? '', /просрочена/)
    }
    // Остальное менять можно.
    succeeded(await edit(staff.manager, own, { campaignName: 'другая' }))
    assert.equal((await contractRow(own.contract.id)).campaignName, 'другая')
    succeeded(await edit(staff.director, own, { paymentDate: soon }))
    // Просрочки больше нет — менеджер снова может.
    succeeded(await edit(staff.manager, own, { paymentDate: '' }))
  })

  it('снизить предоплату может директор, поднять — и менеджер', async () => {
    const own = await brand()
    succeeded(await edit(staff.manager, own, { prepayPercent: '50' }))
    for (const prepayPercent of ['49,99', '0', '']) {
      const { errors } = await changesNothing(() =>
        edit(staff.manager, own, { prepayPercent }),
      )
      assert.deepEqual(Object.keys(errors ?? {}), ['prepayPercent'])
    }
    succeeded(await edit(staff.manager, own, { prepayPercent: '50' }))
    succeeded(await edit(staff.admin, own, { prepayPercent: '20' }))
    assert.equal((await contractRow(own.contract.id)).prepayPercent, '20.00')
    for (const prepayPercent of ['101', '-1', 'много']) {
      assert.ok(
        (await edit(staff.admin, own, { prepayPercent })).errors?.prepayPercent,
      )
    }
  })

  it('новый договор — сразу с предоплатой', async () => {
    const own = await brand()
    const number = `Н-${crypto.randomUUID()}`
    const fd = await contractForm(own, { number, prepayPercent: '30' })
    succeeded(await as(staff.manager, () => createContract({}, fd)))
    const [made] = await getDb()
      .select()
      .from(contracts)
      .where(eq(contracts.number, number))
    assert.equal(made.prepayPercent, '30.00')
  })

  it('срок заказа: пока по договору просрочка — только директор и admin', async () => {
    const { own, debt } = await debtor()
    const plan = await placed(own, staff.manager, [
      slot(await format(), day(0)),
    ])
    const move = (who: Person, value: string) =>
      as(who, () => setPaymentDue(plan.id, value))
    for (const value of [day(1), '']) {
      await getDb()
        .update(orders)
        .set({ paymentDue: due })
        .where(eq(orders.id, plan.id))
      const { error } = await changesNothing(() => move(staff.manager, value))
      assert.match(error ?? '', /просрочена/)
      succeeded(await move(staff.manager, due))
      succeeded(await move(staff.director, value))
    }
    await paid(debt.id, '500000')
    succeeded(await move(staff.manager, day(2)))
    const { error } = await as(staff.manager, () =>
      setPaymentDue(crypto.randomUUID(), ''),
    )
    assert.match(error ?? '', /не найден/)
  })

  it('просрочка появилась, пока правка ждала договор, — отказ', async () => {
    const { own, debt } = await debtor()
    const plan = await placed(own, staff.manager, [
      slot(await format(), day(0)),
    ])
    for (const act of [
      () => edit(staff.manager, own, { paymentDate: '' }),
      () => as(staff.manager, () => setPaymentDue(plan.id, day(1))),
    ]) {
      await paid(debt.id, '500000')
      const state = await during(
        (tx) =>
          tx.query('select id from contracts where id = $1 for update', [
            own.contract.id,
          ]),
        act,
        1,
        (tx) =>
          tx.query('delete from payment_allocations where booking_id = $1', [
            debt.id,
          ]),
      )
      assert.match(state.errors?.paymentDate ?? state.error ?? '', /просрочена/)
    }
  })

  it('правка договора и срока заказа обновляет «Рабочий день» и «Стыковку»', async () => {
    const own = await brand()
    const plan = await placed(own, staff.manager, [
      slot(await format(), day(0)),
    ])
    for (const act of [
      () => edit(staff.manager, own),
      () => as(staff.manager, () => setPaymentDue(plan.id, day(1))),
    ]) {
      revalidated.clear()
      succeeded(await act())
      assert.ok(revalidated.has('/today') && revalidated.has('/facts'))
    }
  })
})

describe('просроченную публикацию не выводят из долга в обход допуска', () => {
  type Row = Awaited<ReturnType<typeof bookingRow>>
  const save = (who: Person, row: Row, over: Record<string, string>) =>
    as(who, () =>
      updateBooking(
        {},
        bookingForm(row, {
          managerId: staff.manager.id,
          campaignName: row.campaignName || 'Кампания',
          ...over,
        }),
      ),
    )
  const miss = (who: Person, id: string) =>
    as(who, () =>
      saveFact(
        {},
        formData({ bookingId: id, outcome: 'missed', comment: 'не вышла' }),
      ),
    )
  /** Ещё один договор того же клиента. */
  const second = async (own: Client) =>
    (
      await getDb()
        .insert(contracts)
        .values({ advertiserId: own.id, number: crypto.randomUUID() })
        .returning()
    )[0]
  /** Заказ на две позиции с прошедшим сроком: публикация и услуга. */
  const lateOrder = async () => {
    const own = await brand()
    const plan = await placed(own, staff.manager, [
      slot(await format(), day(0)),
      service(await format({ kind: 'service' })),
    ])
    await getDb()
      .update(orders)
      .set({ paymentDue: due })
      .where(eq(orders.id, plan.id))
    return { plan }
  }

  it('форма брони: статус, договор и сумму вниз — только директор и admin', async () => {
    const { own, debt } = await debtor()
    const other = await second(own)
    for (const [field, value] of [
      ['status', 'sent'],
      ['contractId', other.id],
      ['amount', '499999.99'],
    ]) {
      const { errors } = await changesNothing(() =>
        save(staff.manager, debt, { [field]: value, comment: 'x' }),
      )
      assert.deepEqual(Object.keys(errors ?? {}), [field])
      assert.match(errors![field], /просрочена.*директор или администратор/)
    }
    // Долг от этого не убывает.
    succeeded(await save(staff.manager, debt, { comment: 'Уточнили' }))
    succeeded(await save(staff.manager, debt, { status: 'reviewing' }))
    succeeded(await save(staff.manager, debt, { amount: '500001' }))
    succeeded(await save(staff.director, debt, { amount: '400000' }))
    succeeded(await save(staff.admin, debt, { contractId: other.id }))
  })

  it('соседнюю публикацию без просрочки менеджер правит как раньше', async () => {
    const { own } = await debtor()
    const next = await post(own)
    succeeded(await save(staff.manager, next, { amount: '1' }))
    succeeded(await as(staff.manager, () => setBookingStatus(next.id, 'sent')))
    succeeded(await as(staff.manager, () => deleteBooking(next.id)))
  })

  it('смена статуса и снятие брони', async () => {
    const { debt } = await debtor()
    const send = (who: Person) =>
      as(who, () => setBookingStatus(debt.id, 'sent'))
    const drop = (who: Person) => as(who, () => deleteBooking(debt.id))
    for (const act of [send, drop]) {
      const { error } = await changesNothing(() => act(staff.manager))
      assert.match(error ?? '', /просрочена.*директор или администратор/)
    }
    succeeded(
      await as(staff.manager, () => setBookingStatus(debt.id, 'reviewing')),
    )
    succeeded(await send(staff.director))
    // Заявка уже не долг: её снимает и менеджер.
    succeeded(await drop(staff.manager))
    const { debt: another } = await debtor()
    succeeded(await as(staff.admin, () => deleteBooking(another.id)))
  })

  it('«Не вышла»: причину видит тот, кому видны деньги', async () => {
    const { debt } = await debtor()
    const state = await changesNothing(() => miss(staff.manager, debt.id))
    assert.match(state.error ?? '', /просрочена.*директор или администратор/)
    for (const who of [staff.editor, staff.data]) {
      const { error } = await changesNothing(() => miss(who, debt.id))
      assert.match(error ?? '', /может только директор или администратор/)
      assert.doesNotMatch(error ?? '', /просроч|оплат|долг/i)
    }
    // Выход записать можно всем, а вышедшую в «Не вышла» — снова нельзя.
    await release(debt.id, addDays(today, -15))
    await changesNothing(() => miss(staff.editor, debt.id))
    succeeded(await miss(staff.director, debt.id))
    // Она уже не долг: пояснение поправит и редактор.
    succeeded(await miss(staff.editor, debt.id))
  })

  it('заказ: ни снять позицию, ни отменить', async () => {
    const { plan } = await lateOrder()
    for (const item of plan.items) {
      const { error } = await changesNothing(() =>
        as(staff.manager, () => removeOrderItem(plan.id, item.id, plan.seen)),
      )
      assert.match(error ?? '', /просрочена.*снять позицию/)
    }
    const { error } = await changesNothing(() =>
      as(staff.manager, () => cancelOrder(plan.id, plan.seen)),
    )
    assert.match(error ?? '', /просрочена.*отменить заказ/)
    succeeded(await as(staff.director, () => cancelOrder(plan.id, plan.seen)))
  })

  it('оплаченную соседнюю бронь при просрочке не снимают: деньги ушли бы в долг', async () => {
    const { own, debt } = await debtor()
    const next = await post(own)
    await paid(next.id, '500000')
    const [credit] = await getDb()
      .select()
      .from(paymentAllocations)
      .where(eq(paymentAllocations.bookingId, next.id))
    const drop = (who: Person) =>
      as(who, () => deleteBooking(next.id, [credit.id]))
    const { error } = await changesNothing(() => drop(staff.manager))
    assert.match(error ?? '', /По договору просрочена.*снять бронь/)
    // Просрочки нет — снимает и менеджер.
    await setContract(own, { paymentDate: today })
    succeeded(await drop(staff.manager))
    assert.ok(await bookingRow(debt.id))
  })

  it('заказ: оплаченную позицию менеджер снимает, когда долга не осталось', async () => {
    const { plan } = await lateOrder()
    const [post, service] = plan.items
    await paid(plan.slots[0].id, String(post.amount))
    const { seen } = await orderRows(plan.id)
    // Услуга просрочена: деньги публикации закрыли бы её.
    const { error } = await changesNothing(() =>
      as(staff.manager, () => removeOrderItem(plan.id, post.id, seen)),
    )
    assert.match(error ?? '', /По договору просрочена.*снять позицию/)
    await getDb()
      .update(orders)
      .set({ paymentDue: today })
      .where(eq(orders.id, plan.id))
    succeeded(
      await as(staff.manager, () => removeOrderItem(plan.id, post.id, seen)),
    )
    const left = await orderRows(plan.id)
    assert.deepEqual(
      left.items.map((i) => i.id),
      [service.id],
    )
  })

  it('заказ без просрочки: долг другой брони договора держит и его деньги', async () => {
    const { own } = await debtor()
    const plan = await placed(own, staff.manager, [
      slot(await format(), day(0)),
      service(await format({ kind: 'service' })),
      slot(await format(), day(1)),
    ])
    const [post, extra, unpaid] = plan.items
    await paid(plan.slots[0].id, '500000')
    await payItem(plan, extra.id)
    const { seen } = await orderRows(plan.id)
    for (const item of [post, extra]) {
      const { error } = await changesNothing(() =>
        as(staff.manager, () => removeOrderItem(plan.id, item.id, seen)),
      )
      assert.match(error ?? '', /По договору просрочена.*снять позицию/)
    }
    const { error } = await changesNothing(() =>
      as(staff.manager, () => cancelOrder(plan.id, seen)),
    )
    assert.match(error ?? '', /По договору просрочена.*отменить заказ/)
    // Неоплаченная позиция денег в аванс не вернёт.
    succeeded(
      await as(staff.manager, () => removeOrderItem(plan.id, unpaid.id, seen)),
    )
  })

  it('погасили — менеджеру снова можно; в день срока — тоже', async () => {
    const { own, debt } = await debtor()
    await setContract(own, { paymentDate: today })
    succeeded(await save(staff.manager, debt, { amount: '450000' }))
    await setContract(own, { paymentDate: due })
    await paid(debt.id, '450000')
    succeeded(await as(staff.manager, () => setBookingStatus(debt.id, 'sent')))
  })

  it('зачёты менеджер не перекладывает: снимают их финансы и admin', async () => {
    const { own, debt } = await debtor()
    const next = await post(own)
    await paid(next.id, '500000')
    const [credit] = await getDb()
      .select()
      .from(paymentAllocations)
      .where(eq(paymentAllocations.bookingId, next.id))
    for (const role of ['manager', 'director'] as const) {
      await forbidden(staff[role], () => returnToAdvance(credit.id))
      await forbidden(staff[role], () =>
        deletePayment(credit.paymentId, [credit.id]),
      )
    }
    assert.equal(await state(next.id), 'blocked')
    succeeded(await as(staff.finance, () => returnToAdvance(credit.id)))
    // Зачесть аванс в долг менеджер вправе, а забрать обратно — уже нет.
    succeeded(await as(staff.manager, () => creditBooking(debt.id)))
    assert.equal(await state(next.id), 'cleared')
    const [again] = await getDb()
      .select()
      .from(paymentAllocations)
      .where(eq(paymentAllocations.bookingId, debt.id))
    await forbidden(staff.manager, () => returnToAdvance(again.id))
    succeeded(
      await as(staff.admin, () => deletePayment(again.paymentId, [again.id])),
    )
  })

  it('рекламодатель: заявка — не долг, а о просрочке ему не говорим', async () => {
    const { own, debt } = await debtor()
    const setStatus = (status: 'sent' | 'active') =>
      getDb().update(bookings).set({ status }).where(eq(bookings.id, debt.id))
    await setStatus('sent')
    // Заявка на прошлую дату закрыта для правки, поэтому переносим вперёд.
    await getDb()
      .update(bookings)
      .set({ date: soon })
      .where(eq(bookings.id, debt.id))
    const row = await bookingRow(debt.id)
    succeeded(await save(own.user, row, { comment: 'Уточнил' }))
    // Заявку приняли, пока он сохранял.
    const state = await during(
      (tx) =>
        tx.query(`update bookings set status = 'active' where id = $1`, [
          debt.id,
        ]),
      () => save(own.user, row, { comment: 'Ещё раз' }),
      1,
    )
    assert.match(state.error ?? '', /успели принять/)
    assert.equal(state.errors, undefined)
    await setStatus('sent')
    succeeded(await as(own.user, () => deleteBooking(debt.id)))
  })

  it('просроченную публикацию заказа менеджер правит в остальном', async () => {
    const { plan } = await lateOrder()
    succeeded(
      await save(staff.manager, plan.slots[0], {
        comment: 'Уточнили',
        status: 'reviewing',
      }),
    )
  })

  it('просрочка появилась, пока правка ждала бронь, — отказ', async () => {
    for (const act of [
      (row: Row) => save(staff.manager, row, { amount: '1' }),
      (row: Row) => as(staff.manager, () => setBookingStatus(row.id, 'sent')),
      (row: Row) => as(staff.manager, () => deleteBooking(row.id)),
      (row: Row) => miss(staff.manager, row.id),
    ]) {
      const { debt } = await debtor()
      await getDb()
        .update(bookings)
        .set({ status: 'sent' })
        .where(eq(bookings.id, debt.id))
      const state = await during(
        (tx) =>
          tx.query(`update bookings set status = 'active' where id = $1`, [
            debt.id,
          ]),
        () => act(debt),
        1,
      )
      assert.match(
        state.error ?? Object.values(state.errors ?? {})[0] ?? '',
        /просрочена/,
      )
    }
  })
})

describe('кто что видит', () => {
  it('суммы и причина — тем, кто видит деньги клиента', async () => {
    const { own } = await debtor()
    const next = await post(own)
    for (const role of [
      'admin',
      'director',
      'manager',
      'finance',
      'viewer',
    ] as const) {
      assert.equal((await clearance(next.id, staff[role]))?.late, 500_000, role)
    }
    const hidden = { late: 0, need: 0, prepaid: 0, until: null }
    const stranger = await person('manager')
    for (const who of [staff.editor, staff.data, stranger]) {
      assert.deepEqual(await clearance(next.id, who), {
        ...hidden,
        state: 'blocked',
      })
    }
    succeeded(await grant(own))
    for (const who of [staff.editor, staff.data, stranger]) {
      assert.deepEqual(await clearance(next.id, who), {
        ...hidden,
        state: 'cleared',
      })
    }
  })

  it('рекламодатель и агентство о допуске не узнают нигде', async () => {
    const { media, client, buyer } = await linked()
    const own = { ...media, contract: media.contract }
    await setContract(own, { paymentDate: due, prepayPercent: '40' })
    await post(buyer, {
      date: addDays(today, -15),
      createdAt: at(addDays(today, -20)),
    })
    const [next, out] = [
      await post(buyer),
      await post(buyer, { date: addDays(today, -2) }),
    ]
    assert.equal((await release(out.id, out.date)).cleared, false)
    succeeded(await grant(own, { reason: 'ТАЙНАЯ-ПРИЧИНА' }))
    assert.equal(await state(next.id), 'blocked')
    for (const who of [media.user, client.user]) {
      for (const id of [next.id, out.id]) {
        const row = await slotOf(who, id)
        assert.equal(row.clearance, null)
        assert.equal(row.fact?.paymentCleared ?? null, null)
      }
      const seen = JSON.stringify(await cabinet(who, []))
      assert.doesNotMatch(
        seen,
        /ТАЙНАЯ-ПРИЧИНА|"paymentCleared":(true|false)|"state":"(blocked|permitted)"|prepayPercent/,
      )
      const finance = await as(who, () => contractFinance(own.contract.id))
      assert.doesNotMatch(JSON.stringify(finance), /ТАЙНАЯ|prepay|permits/)
    }
  })

  it('«Рабочий день»: запрет видит и редактор, и чужой менеджер', async () => {
    const { own } = await debtor()
    const next = await post(own)
    const stranger = await person('manager')
    const labels = async (who: Person) =>
      (await as(who, workday)).rows
        .find((r) => r.id === next.id)
        ?.reasons.map((r) => r.label)
    for (const who of [staff.admin, staff.editor, staff.data, stranger]) {
      assert.deepEqual(await labels(who), ['Нет допуска'], who.role)
    }
    succeeded(await grant(own))
    assert.deepEqual(await labels(staff.editor), [])
  })

  it('страница договора: сотруднику — долг, предоплата и история', async () => {
    const { own } = await debtor()
    await setContract(own, { prepayPercent: '30' })
    succeeded(await grant(own))
    succeeded(await grant(own, { until: today, reason: 'короче' }))
    const seen = async (who: Person) =>
      (await as(who, () => contractFinance(own.contract.id)))?.clearance
    for (const role of ['admin', 'manager', 'finance', 'viewer'] as const) {
      const info = await seen(staff[role])
      assert.deepEqual([info?.late, info?.prepayPercent], [500_000, '30.00'])
      assert.deepEqual(
        info?.permits.map((p) => [p.reason, p.active, p.replaced]),
        [
          ['короче', true, false],
          ['Клиент платит в пятницу', false, true],
        ],
      )
    }
    assert.equal(await seen(own.user), null)
    const [permit] = (await seen(staff.admin))!.permits
    succeeded(await as(staff.admin, () => revokePermit(permit.id)))
    const [revoked] = (await seen(staff.admin))!.permits
    assert.deepEqual([revoked.active, revoked.replaced], [false, false])
  })

  it('страница договора не пишет «Есть допуск», пока не хватает предоплаты', async () => {
    const own = await brand()
    await setContract(own, { prepayPercent: '50' })
    const row = await post(own)
    // Вчерашняя без факта уже не выходит, а у вышедшей ответ записан в факте.
    await post(own, { date: addDays(today, -1) })
    const out = await post(own, { date: today })
    await getDb().insert(bookingFacts).values({
      bookingId: out.id,
      outcome: 'missed',
      createdBy: 'тест',
    })
    const page = async () => {
      const block = React.createElement(ContractClearance, {
        contractId: own.contract.id,
        clearance: await contractClearance(own.contract.id),
        canGrant: true,
      })
      return renderToStaticMarkup(
        React.createElement(
          ToastProvider,
          null,
          React.createElement(ConfirmProvider, null, block),
        ),
      ).replace(/\s/g, ' ')
    }
    const short = await page()
    assert.match(short, /Не хватает предоплаты.*без нужной предоплаты: 1\./)
    assert.doesNotMatch(short, /Есть допуск/)
    await paid(row.id, '250000')
    const full = await page()
    assert.match(full, /Есть допуск/)
    assert.doesNotMatch(full, /без нужной предоплаты/)
  })

  it('оплаты в карточке: снимать — финансам, менеджеру — подсказка', async () => {
    const own = await brand()
    const row = await post(own)
    await paid(row.id, '1000')
    const slot = await slotOf(staff.finance, row.id)
    const block = (canEdit: boolean, canRemove: boolean) =>
      renderToStaticMarkup(
        React.createElement(
          ToastProvider,
          null,
          React.createElement(PaymentsBlock, { slot, canEdit, canRemove }),
        ),
      )
    const buttons = /Вернуть в аванс|Удалить поступление/
    const hint = /Ошиблись в оплате/
    assert.match(block(true, true), buttons)
    assert.doesNotMatch(block(true, true), hint)
    assert.doesNotMatch(block(true, false), buttons)
    assert.match(block(true, false), hint)
    assert.doesNotMatch(block(false, false), buttons)
    assert.doesNotMatch(block(false, false), hint)
  })

  it('карточка и форма факта предупреждают; без сумм — тем, кому их не видно', async () => {
    const { own } = await debtor()
    const out = await post(own, { date: addDays(today, -2) })
    const fine = await post(await brand(), { date: addDays(today, -2) })
    const form = async (id: string) => {
      const slot = await slotOf(staff.editor, id)
      return renderToStaticMarkup(
        React.createElement(
          ToastProvider,
          null,
          React.createElement(FactBlock, {
            slot,
            canEdit: true,
            startOpen: true,
          }),
        ),
      )
    }
    assert.match(await form(out.id), /факт сохранится как\s+расхождение/)
    assert.doesNotMatch(await form(fine.id), /Нет допуска/)

    const next = await post(own)
    const card = async (who: Person) => {
      const slot = await slotOf(who, next.id)
      return renderToStaticMarkup(
        React.createElement(SlotClearance, {
          slot,
          clearance: slot.clearance!,
          started: false,
        }),
      ).replace(/\s/g, ' ')
    }
    const [full, bare] = [await card(staff.manager), await card(staff.editor)]
    assert.match(full, /Нет допуска.*просрочено 500 000 сум/)
    assert.ok(full.includes(`/orders/finance/${own.contract.id}`))
    assert.match(bare, /Нет допуска.*уточните у менеджера клиента/)
    assert.doesNotMatch(bare, /просрочено|сум|\/orders\/finance/)
  })

  it('отчёт «Стыковки» называет причину сотруднику', async () => {
    const { own } = await debtor()
    const out = await post(own, { date: addDays(today, -2) })
    await release(out.id, out.date)
    const { rows } = await as(staff.viewer, () =>
      factsForReport({ advertiserId: own.id }),
    )
    assert.deepEqual(rows.find((r) => r.id === out.id)?.notes, [
      'Вышла без финансового допуска',
    ])
  })
})
