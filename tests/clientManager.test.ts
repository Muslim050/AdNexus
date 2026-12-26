import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { eq } from 'drizzle-orm'
import { getDb } from '@/db'
import { advertisers, users } from '@/db/schema'
import { createAdvertiser, updateAdvertiser } from '@/app/actions/advertisers'
import { listAdvertisers } from '@/lib/data/advertisers'
import { NOT_YOUR_CLIENT } from '@/lib/visibility'
import {
  as,
  brand,
  changesNothing,
  forbidden,
  formData,
  person,
  setupStand,
  succeeded,
} from './db/stand'

type Person = Awaited<ReturnType<typeof person>>
let admin: Person
let manager: Person
let other: Person
setupStand(async () => {
  admin = await person('admin')
  manager = await person('manager')
  other = await person('manager')
})

const FIELDS = { status: 'active', color: '#0E7745' }
let counter = 0
const create = async (who: Person, more: Record<string, string> = {}) => {
  const name = `Клиент ${++counter}`
  const state = await as(who, () =>
    createAdvertiser({}, formData({ ...FIELDS, name, ...more })),
  )
  const [row] = await getDb()
    .select()
    .from(advertisers)
    .where(eq(advertisers.name, name))
  return { state, row }
}
const update = (
  who: Person,
  client: { id: string; name: string },
  more: Record<string, string> = {},
) =>
  as(who, () =>
    updateAdvertiser(
      {},
      formData({ ...FIELDS, id: client.id, name: client.name, ...more }),
    ),
  )
const managerOf = async (id: string) =>
  (await getDb().select().from(advertisers).where(eq(advertisers.id, id)))[0]
    .managerId

describe('новый клиент', () => {
  it('менеджера — сразу его, кого бы он ни прислал', async () => {
    for (const kind of ['brand', 'agency']) {
      const { state, row } = await create(manager, {
        kind,
        managerId: other.id,
      })
      assert.match(succeeded(state).message ?? '', /ответственный — вы/)
      assert.equal(row.managerId, manager.id)
    }
  })

  it('admin назначает сам или никого', async () => {
    assert.equal(
      (await create(admin, { managerId: other.id })).row.managerId,
      other.id,
    )
    const nobody: Record<string, string>[] = [
      { managerId: 'none' },
      { managerId: '' },
      {},
    ]
    for (const none of nobody) {
      const { state, row } = await create(admin, none)
      succeeded(state)
      assert.equal(row.managerId, null)
    }
  })
})

describe('правка', () => {
  it('admin назначает, меняет и снимает', async () => {
    const client = await brand('brand', null)
    for (const [sent, saved] of [
      [manager.id, manager.id],
      [other.id, other.id],
      ['none', null],
    ] as const) {
      succeeded(await update(admin, client, { managerId: sent }))
      assert.equal(await managerOf(client.id), saved)
    }
  })

  it('менеджер чужого клиента себе не берёт и своего не отдаёт', async () => {
    const client = await brand('brand', other.id)
    const free = await brand('brand', null)
    for (const sent of [manager.id, 'none']) {
      for (const foreign of [client, free]) {
        const { error } = await changesNothing(() =>
          update(manager, foreign, { managerId: sent }),
        )
        assert.equal(error, NOT_YOUR_CLIENT)
      }
      succeeded(await update(other, client, { managerId: sent }))
      assert.equal(await managerOf(client.id), other.id)
    }
  })

  it('форма без поля ответственного не трогает', async () => {
    const client = await brand('brand', null)
    succeeded(await update(admin, client, { managerId: manager.id }))
    succeeded(await update(admin, client))
    assert.equal(await managerOf(client.id), manager.id)
  })

  it('не назначить того, кто клиентов не ведёт', async () => {
    const client = await brand('brand', null)
    const gone = await person('manager')
    await getDb()
      .update(users)
      .set({ isActive: false })
      .where(eq(users.id, gone.id))
    for (const id of [
      gone.id,
      (await person('viewer')).id,
      client.user.id,
      crypto.randomUUID(),
      'мусор',
    ]) {
      const { errors } = await changesNothing(() =>
        update(admin, client, { managerId: id }),
      )
      assert.ok(errors?.managerId, id)
    }
    const { errors } = await changesNothing(() =>
      as(admin, () =>
        createAdvertiser(
          {},
          formData({ ...FIELDS, name: 'Новый', managerId: gone.id }),
        ),
      ),
    )
    assert.ok(errors?.managerId)
  })

  it('отключённый прежний не мешает править клиента', async () => {
    const client = await brand('brand', null)
    const gone = await person('manager')
    succeeded(await update(admin, client, { managerId: gone.id }))
    await getDb()
      .update(users)
      .set({ isActive: false })
      .where(eq(users.id, gone.id))
    succeeded(
      await update(admin, client, { managerId: gone.id, contact: 'Новый' }),
    )
    assert.equal(await managerOf(client.id), gone.id)
    const row = (await as(admin, listAdvertisers)).find(
      (a) => a.id === client.id,
    )
    assert.equal(row?.contact, 'Новый')
    assert.deepEqual(row?.manager, {
      id: gone.id,
      name: gone.name,
      role: 'manager',
      isActive: false,
    })
  })

  it('viewer и клиент ничего не меняют', async () => {
    const client = await brand('brand', null)
    for (const who of [await person('viewer'), client.user]) {
      await forbidden(who, () => update(who, client, { managerId: who.id }))
    }
  })
})

it('один менеджер у нескольких клиентов виден у каждого', async () => {
  const clients = [
    await brand('brand', null),
    await brand('agency', null),
    await brand('brand', null),
  ]
  for (const c of clients.slice(0, 2)) {
    succeeded(await update(admin, c, { managerId: manager.id }))
  }
  const rows = await as(manager, listAdvertisers)
  assert.equal(new Set(rows.map((r) => r.id)).size, rows.length)
  assert.deepEqual(
    clients.map((c) => rows.find((r) => r.id === c.id)?.manager?.id ?? null),
    [manager.id, manager.id, null],
  )
})
