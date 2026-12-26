import assert from 'node:assert/strict'
import { beforeEach, describe, it } from 'node:test'
import { eq } from 'drizzle-orm'
import { getDb } from '@/db'
import {
  bookingFacts,
  bookingMaterials,
  bookings,
  contracts,
  factStats,
  users,
} from '@/db/schema'
import { readMoves } from '@/app/actions/attention'
import { updateBooking } from '@/app/actions/bookings'
import { attentionItems, type TaskKind } from '@/lib/data/attention'
import { financeRows } from '@/lib/data/finance'
import type { MaterialStatus } from '@/lib/materials'
import type { Role } from '@/lib/roles'
import { addDays, todayTashkent } from '@/lib/week'
import {
  as,
  assign,
  bookingForm,
  bookingRow,
  brand,
  file,
  forbidden,
  format,
  pay,
  person,
  publish,
  setupStand,
  single,
  succeeded,
} from './db/stand'
import { revalidated } from './stubs/cache'

/* Список дел: кому какое дело приходит и когда уходит. */

type Person = Awaited<ReturnType<typeof person>>
type Client = Awaited<ReturnType<typeof brand>>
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
// Видны только первые строки: чужие публикации вытеснили бы нужную.
beforeEach(() => getDb().delete(bookings))

const today = todayTashkent()
const soon = addDays(today, 2)

const group = async (who: Person, kind: TaskKind) =>
  (await as(who, attentionItems)).find((i) => i.kind === kind)
const ids = async (who: Person, kind: TaskKind) =>
  (await group(who, kind))?.tasks.map((t) => t.id) ?? []

/** Клиент с ответственным; без второго аргумента — ничей. */
async function clientOf(lead: Person | null = null) {
  const client = await brand()
  await assign(client, lead)
  return client
}
const post = async (
  client: Client,
  more: Partial<typeof bookings.$inferInsert> = {},
) => single(client, (await format()).id, { date: soon, ...more })

const material = (bookingId: string, status: MaterialStatus, version = 1) =>
  getDb()
    .insert(bookingMaterials)
    .values({ bookingId, version, status, file: file(), createdBy: 'тест' })

const move = async (who: Person, id: string, date: string) =>
  succeeded(
    await as(who, async () =>
      updateBooking(
        {},
        bookingForm(await bookingRow(id), {
          date,
          reason: 'Просьба клиента',
          managerId: staff.manager.id,
        }),
      ),
    ),
  )

describe('чьё дело', () => {
  it('клиента с ответственным — только ему', async () => {
    const mine = await post(await clientOf(staff.manager), { status: 'sent' })
    assert.deepEqual(await ids(staff.manager, 'request'), [mine.id])
    const other = await person('manager')
    for (const who of [other, staff.admin, staff.director]) {
      assert.equal((await group(who, 'request'))?.count, 0, who.role)
    }
  })

  it('без ответственного — директору и admin, но не менеджеру', async () => {
    const nobody = await post(await clientOf(), { status: 'sent' })
    for (const who of [staff.admin, staff.director]) {
      assert.deepEqual(await ids(who, 'request'), [nobody.id], who.role)
    }
    assert.deepEqual(await ids(staff.manager, 'request'), [])
  })

  it('нет допуска: менеджеру — по его клиентам, директору и admin — по всем', async () => {
    const own = await clientOf(staff.manager)
    const blocked = await post(own, { amount: '100' })
    await post(own, { date: addDays(today, 4) })
    await post(await clientOf(staff.manager))
    await getDb()
      .update(contracts)
      .set({ prepayPercent: '50' })
      .where(eq(contracts.id, own.contract.id))
    for (const who of [staff.manager, staff.director, staff.admin]) {
      const found = await group(who, 'clearance')
      assert.deepEqual(
        [found?.count, found?.tasks.map((t) => t.id)],
        [1, [blocked.id]],
        who.role,
      )
      assert.match(
        found?.tasks[0].note.replace(/\s/g, ' ') ?? '',
        /Предоплата: зачтено 0 сум из 50 сум/,
      )
    }
    const other = await person('manager')
    assert.equal((await group(other, 'clearance'))?.count, 0)
    for (const role of ['finance', 'editor', 'data', 'viewer'] as const) {
      assert.equal(await group(staff[role], 'clearance'), undefined, role)
    }
    await pay(blocked.id, '50')
    assert.equal((await group(staff.manager, 'clearance'))?.count, 0)
  })

  it('ответственный отключён или сменил роль — дело не теряется', async () => {
    const lead = await person('manager')
    const task = await post(await clientOf(lead), { status: 'sent' })
    assert.deepEqual(await ids(staff.director, 'request'), [])
    for (const change of [
      { isActive: false },
      { isActive: true, role: 'viewer' as const },
    ]) {
      await getDb().update(users).set(change).where(eq(users.id, lead.id))
      assert.deepEqual(await ids(staff.director, 'request'), [task.id])
    }
  })

  it('директору — и то, что он ведёт сам', async () => {
    const led = await post(await clientOf(staff.director), { status: 'sent' })
    const booked = await post(await clientOf(staff.manager), {
      status: 'sent',
      managerId: staff.director.id,
    })
    assert.deepEqual(
      (await ids(staff.director, 'request')).toSorted(),
      [led.id, booked.id].toSorted(),
    )
    assert.deepEqual(await ids(staff.admin, 'request'), [])
  })

  it('редактору — материал и факт любого клиента', async () => {
    const client = await clientOf(staff.manager)
    const waiting = await post(client)
    const past = await post(client, { date: addDays(today, -1) })
    assert.deepEqual(await ids(staff.editor, 'material'), [waiting.id])
    assert.deepEqual(await ids(staff.editor, 'fact'), [past.id])
    assert.equal(await group(staff.editor, 'request'), undefined)
    assert.equal(await group(staff.editor, 'moved'), undefined)
  })

  it('наблюдателю и рекламодателю — ничего', async () => {
    const client = await clientOf()
    await post(client, { status: 'sent' })
    assert.deepEqual(await as(staff.viewer, attentionItems), [])
    assert.deepEqual(await as(client.user, attentionItems), [])
  })
})

describe('бренд идёт через агентство', () => {
  it('дело — у того, кто отвечает за договор, а не за бренд', async () => {
    const [client, media] = [
      await clientOf(staff.manager),
      await brand('agency'),
    ]
    await assign(media, null)
    const via = await single(
      { id: client.id, contract: media.contract },
      (await format()).id,
      { date: soon, status: 'sent' },
    )
    assert.deepEqual(await ids(staff.manager, 'request'), [])
    assert.deepEqual(await ids(staff.director, 'request'), [via.id])
    const lead = await person('manager')
    await assign(media, lead)
    assert.deepEqual(await ids(staff.director, 'request'), [])
    assert.deepEqual(await ids(lead, 'request'), [via.id])
    // Без договора деньги — самого бренда.
    await getDb().update(bookings).set({ contractId: null })
    assert.deepEqual(await ids(staff.director, 'request'), [])
    assert.deepEqual(await ids(staff.manager, 'request'), [via.id])
  })
})

describe('когда дело появляется и уходит', () => {
  it('материал: нет, на доработке, ждёт, согласован', async () => {
    const { id } = await post(await clientOf(staff.manager))
    const seen = async () => ({
      material: (await group(staff.manager, 'material'))?.tasks[0]?.note ?? '',
      review: await ids(staff.manager, 'review'),
    })
    assert.match((await seen()).material, /^срок /)
    await material(id, 'returned')
    assert.match((await seen()).material, /на доработке/)
    await material(id, 'pending', 2)
    assert.deepEqual(await seen(), { material: '', review: [id] })
    await getDb().update(bookingMaterials).set({ status: 'approved' })
    assert.deepEqual(await seen(), { material: '', review: [] })
  })

  it('перенос убирает старый срок', async () => {
    const { id } = await post(await clientOf(staff.manager))
    assert.deepEqual(await ids(staff.manager, 'material'), [id])
    await move(staff.manager, id, addDays(today, 20))
    assert.deepEqual(await ids(staff.manager, 'material'), [])
  })

  it('факт внесён — дела нет', async () => {
    const { id } = await post(await clientOf(staff.manager), {
      date: addDays(today, -1),
    })
    assert.deepEqual(await ids(staff.manager, 'fact'), [id])
    await publish(id)
    assert.deepEqual(await ids(staff.manager, 'fact'), [])
  })

  it('строк — пять, а число — полное', async () => {
    const client = await clientOf(staff.manager)
    for (let i = 0; i < 6; i++) await post(client, { status: 'sent' })
    const requests = await group(staff.manager, 'request')
    assert.equal(requests?.count, 6)
    assert.equal(requests?.tasks.length, 5)
  })
})

describe('переносы', () => {
  it('приходит от другого, один на публикацию, и уходит по «Понятно»', async () => {
    const { id } = await post(await clientOf(staff.manager))
    await move(staff.admin, id, addDays(today, 10))
    await move(staff.admin, id, addDays(today, 11))
    const moved = await group(staff.manager, 'moved')
    assert.equal(moved?.count, 1)
    const [task] = moved!.tasks
    assert.match(task.note, /Просьба клиента/)
    assert.ok(task.note.includes(staff.admin.name))
    assert.ok(task.href.endsWith(addDays(today, 11)))

    // Чужое «Понятно» мой список не трогает; повтор — не ошибка.
    succeeded(await as(staff.director, () => readMoves([task.id])))
    assert.deepEqual(await ids(staff.manager, 'moved'), [task.id])
    succeeded(await as(staff.manager, () => readMoves([task.id])))
    succeeded(await as(staff.manager, () => readMoves([task.id])))
    assert.deepEqual(await ids(staff.manager, 'moved'), [])
    assert.ok(revalidated.has('/'))

    // Перенесли снова — это новое событие.
    await move(staff.admin, id, addDays(today, 12))
    assert.equal((await group(staff.manager, 'moved'))?.count, 1)
  })

  it('о своём переносе себе не говорит', async () => {
    const { id } = await post(await clientOf(staff.manager))
    await move(staff.admin, id, addDays(today, 10))
    await move(staff.manager, id, addDays(today, 11))
    assert.deepEqual(await ids(staff.manager, 'moved'), [])
  })

  it('публикация вышла — перенос уже неважен', async () => {
    const { id } = await post(await clientOf(staff.manager))
    await move(staff.admin, id, addDays(today, 10))
    assert.equal((await ids(staff.manager, 'moved')).length, 1)
    // Время прошло, а факта ещё нет: это уже дело «внести факт».
    const later = addDays(today, 10)
    await getDb()
      .update(bookings)
      .set({ date: addDays(today, -1) })
    assert.deepEqual(await ids(staff.manager, 'moved'), [])
    assert.deepEqual(await ids(staff.manager, 'fact'), [id])
    await getDb().update(bookings).set({ date: later })
    await publish(id)
    assert.deepEqual(await ids(staff.manager, 'moved'), [])
  })

  it('мусор вместо id — не падает; остальным действие закрыто', async () => {
    const junk = ['мусор', crypto.randomUUID()]
    succeeded(await as(staff.manager, () => readMoves(junk)))
    succeeded(await as(staff.manager, () => readMoves(null as never)))
    for (const role of ['editor', 'finance', 'viewer'] as const) {
      await forbidden(staff[role], () => readMoves(junk))
    }
  })
})

describe('показы', () => {
  /** Вышедшая публикация с показами, которые внёс `author`. */
  async function counted(author: Person, lead: Person | null = staff.manager) {
    const row = await post(await clientOf(lead), { date: addDays(today, -3) })
    await getDb().insert(bookingFacts).values({
      bookingId: row.id,
      outcome: 'published',
      impressions: 100,
      createdBy: author.name,
    })
    const [stat] = await getDb()
      .insert(factStats)
      .values({
        bookingId: row.id,
        version: 1,
        value: 100,
        createdBy: author.name,
        createdById: author.id,
      })
      .returning()
    return { row, stat }
  }
  const back = (id: string) =>
    getDb()
      .update(factStats)
      .set({ status: 'returned', reviewComment: 'нет' })
      .where(eq(factStats.id, id))

  it('на проверку — всем, кто проверяет, кроме автора', async () => {
    const { row } = await counted(staff.data)
    for (const role of ['admin', 'director'] as const) {
      assert.deepEqual(await ids(staff[role], 'stat'), [row.id], role)
    }
    assert.deepEqual(await ids(staff.data, 'stat'), [])
    for (const role of ['manager', 'editor', 'finance'] as const) {
      assert.equal(await group(staff[role], 'stat'), undefined, role)
    }
    // Показы до этого правила: автора по id нет — видят все проверяющие.
    await getDb().update(factStats).set({ createdById: null })
    assert.deepEqual(await ids(staff.data, 'stat'), [row.id])
  })

  it('вернули — менеджеру клиента и автору; исправили — ушло', async () => {
    const { row, stat } = await counted(staff.admin)
    assert.deepEqual(await ids(staff.manager, 'statReturned'), [])
    await back(stat.id)
    for (const role of ['manager', 'admin'] as const) {
      assert.deepEqual(await ids(staff[role], 'statReturned'), [row.id], role)
    }
    // Клиента ведёт менеджер, внёс admin — остальным это не дело.
    for (const role of ['director', 'data', 'editor'] as const) {
      assert.deepEqual(await ids(staff[role], 'statReturned'), [], role)
    }
    assert.deepEqual(await ids(staff.data, 'stat'), [])
    await getDb().insert(factStats).values({
      bookingId: row.id,
      version: 2,
      value: 100,
      createdBy: 'тест',
    })
    assert.deepEqual(await ids(staff.manager, 'statReturned'), [])
    assert.deepEqual(await ids(staff.data, 'stat'), [row.id])
  })

  it('внёс редактор — возврат приходит и ему', async () => {
    const { row, stat } = await counted(staff.editor)
    await back(stat.id)
    assert.deepEqual(await ids(staff.editor, 'statReturned'), [row.id])
  })

  it('чужой клиент — не дело менеджера; показы очистили — ничьё', async () => {
    const { row, stat } = await counted(staff.admin, null)
    await getDb()
      .update(bookingFacts)
      .set({ impressions: null })
      .where(eq(bookingFacts.bookingId, row.id))
    assert.deepEqual(await ids(staff.data, 'stat'), [])
    await getDb()
      .update(bookingFacts)
      .set({ impressions: 100 })
      .where(eq(bookingFacts.bookingId, row.id))
    await back(stat.id)
    assert.deepEqual(await ids(staff.manager, 'statReturned'), [])
    assert.deepEqual(await ids(staff.director, 'statReturned'), [row.id])
  })
})

describe('просрочка оплаты', () => {
  /** Договор, оплату по которому ждали десять дней назад. */
  async function debt(lead: Person | null = null) {
    const client = await clientOf(lead)
    await getDb()
      .update(contracts)
      .set({ paymentDate: addDays(today, -10) })
      .where(eq(contracts.id, client.contract.id))
    const row = await post(client, {
      amount: '271828',
      createdAt: new Date(Date.now() - 20 * 86_400_000),
    })
    return { client, row }
  }

  it('финансам, директору и admin — даже если клиента ведёт менеджер', async () => {
    const { client, row } = await debt(staff.manager)
    for (const role of ['finance', 'director', 'admin'] as const) {
      const overdue = await group(staff[role], 'overdue')
      const [task] = overdue!.tasks
      assert.equal(overdue!.count, 1, role)
      assert.equal(task.href, `/orders/finance/${client.contract.id}`)
      assert.match(task.note, /просрочка 10 дн/)
      // Та же сумма, что «Просрочено» в «Финансах».
      const inFinance = (await as(staff[role], financeRows)).find(
        (r) => r.contractId === client.contract.id,
      )
      assert.equal(inFinance?.late, 271_828)
      assert.match(task.note.replace(/\s/g, ''), /^271828сум/)
    }
    const editor = JSON.stringify(await as(staff.editor, attentionItems))
    assert.ok(!/overdue|271.?828/.test(editor))
    // Менеджеру — не долг, а публикация, которую из-за него не выпустить.
    const his = await as(staff.manager, attentionItems)
    assert.deepEqual(
      his.filter((i) => /271.?828/.test(JSON.stringify(i))).map((i) => i.kind),
      ['clearance'],
    )
    assert.ok(!his.some((i) => i.kind === 'overdue'))
    await pay(row.id, '271828')
    assert.equal((await group(staff.finance, 'overdue'))?.count, 0)
  })

  it('заявку и невышедшую публикацию не торопит', async () => {
    const { client, row } = await debt()
    const missed = await post(client, {
      createdAt: row.createdAt,
      amount: '100',
    })
    assert.match((await group(staff.finance, 'overdue'))!.tasks[0].note, /928/)
    await getDb()
      .insert(bookingFacts)
      .values({ bookingId: missed.id, outcome: 'missed', createdBy: 'тест' })
    assert.match((await group(staff.finance, 'overdue'))!.tasks[0].note, /828/)
    await getDb()
      .update(bookings)
      .set({ status: 'sent' })
      .where(eq(bookings.id, row.id))
    assert.equal((await group(staff.finance, 'overdue'))?.count, 0)
  })

  it('сегодня последний день — ещё не просрочка', async () => {
    const { client } = await debt()
    await getDb()
      .update(contracts)
      .set({ paymentDate: today })
      .where(eq(contracts.id, client.contract.id))
    assert.equal((await group(staff.finance, 'overdue'))?.count, 0)
  })
})
