import assert from 'node:assert/strict'
import { it } from 'node:test'
import { eq } from 'drizzle-orm'
import { getDb } from '@/db'
import { advertisers, users } from '@/db/schema'
import { switchRole } from '@/app/actions/auth'
import { getAccount, getCurrentUser, requireRight } from '@/lib/auth'
import { listOrders } from '@/lib/data/orders'
import { navFor } from '@/lib/nav'
import { RIGHTS, ROLES, can, type Right } from '@/lib/roles'
import { clearSession, setSession } from '@/lib/session'
import { encodeSession } from '@/lib/token'
import { brand, format, person, setupStand, single } from './db/stand'
import { withSession } from './stubs/headers'

/* «Роль (демо)»: администратор смотрит кабинет с правами другой роли. */

type Person = Awaited<ReturnType<typeof person>>
let admin: Person
let manager: Person
setupStand(async () => {
  admin = await person('admin')
  manager = await person('manager')
})

const as = <T>(
  who: Person,
  viewRole: string | undefined,
  run: () => Promise<T>,
) => withSession(encodeSession({ sub: who.id, role: who.role }), run, viewRole)
const orders = () => listOrders({ status: 'all', page: 1 })

it('без единого бренда рекламодателем не стать', async () => {
  const result = await as(admin, undefined, () => switchRole('advertiser'))
  assert.match(result.error ?? '', /бренда/)
})

it('у администратора — ровно права выбранной роли', async () => {
  for (const role of ROLES) {
    await as(admin, role, async () => {
      const user = await getCurrentUser()
      assert.equal(user?.role, role)
      // Человек тот же: в журнале будет его имя.
      assert.equal(user?.id, admin.id)
      assert.equal((await getAccount())?.role, 'admin')
      for (const right of Object.keys(RIGHTS) as Right[]) {
        const asked = requireRight(right)
        if (can({ role }, right)) await asked
        else await assert.rejects(asked, `${role}: ${right}`)
      }
    })
  }
})

it('выбор действует со следующего запроса, вернуться можно из любой роли', async () => {
  await brand()
  for (const role of ROLES) {
    await as(admin, 'editor', async () => {
      const { href } = await switchRole(role)
      assert.equal(href, navFor(role)[0].href)
      assert.equal((await getCurrentUser())?.role, role)
    })
  }
})

it('остальным ни cookie, ни действие роли не меняют', async () => {
  const buyer = await person('advertiser', (await brand()).id)
  for (const who of [manager, buyer]) {
    await as(who, 'admin', async () => {
      assert.equal((await getCurrentUser())?.role, who.role)
      assert.match((await switchRole('admin')).error ?? '', /администратор/)
      assert.equal((await getCurrentUser())?.role, who.role)
    })
  }
  assert.match(
    (await withSession('', () => switchRole('admin'))).error ?? '',
    /администратор/,
  )
})

it('неизвестная роль не действует, понижение выбор отменяет', async () => {
  await as(admin, 'root', async () => {
    assert.equal((await getCurrentUser())?.role, 'admin')
    assert.match((await switchRole('root')).error ?? '', /нет/)
  })
  const former = await person('admin')
  await getDb()
    .update(users)
    .set({ role: 'viewer' })
    .where(eq(users.id, former.id))
  await as(former, 'director', async () =>
    assert.equal((await getCurrentUser())?.role, 'viewer'),
  )
})

it('рекламодатель — от лица действующего бренда с бронями, чужих не видит', async () => {
  const [busy, paused, other] = [await brand(), await brand(), await brand()]
  const post = await format()
  for (const time of ['10:00', '11:00', '12:00']) {
    await single(paused, post.id, { time, campaignName: 'пауза' })
  }
  await getDb()
    .update(advertisers)
    .set({ status: 'paused' })
    .where(eq(advertisers.id, paused.id))
  await single(busy, post.id, { time: '13:00', campaignName: 'своя' })
  await single(busy, post.id, { time: '14:00', campaignName: 'своя' })
  await single(other, post.id, { time: '15:00', campaignName: 'чужая' })
  const { rows } = await as(admin, 'advertiser', orders)
  assert.deepEqual(
    rows.map((r) => r.campaignName),
    ['своя', 'своя'],
  )
  assert.equal((await as(admin, undefined, orders)).rows.length, 6)
})

it('бренд рекламодателя не меняется, пока он действует', async () => {
  const rival = await brand()
  await as(admin, undefined, async () => {
    await switchRole('advertiser')
    const mine = (await getCurrentUser())?.advertiserId
    assert.ok(mine && mine !== rival.id)
    const post = await format()
    for (const hour of [10, 11, 12, 13, 14, 15]) {
      await single(rival, post.id, { time: `${hour}:30` })
    }
    assert.equal((await getCurrentUser())?.advertiserId, mine)
    await getDb()
      .update(advertisers)
      .set({ status: 'paused' })
      .where(eq(advertisers.id, mine))
    assert.equal((await getCurrentUser())?.advertiserId, rival.id)
  })
})

it('выход и новый вход выбор снимают', async () => {
  await as(admin, 'viewer', async () => {
    await setSession({ sub: admin.id, role: 'admin' })
    assert.equal((await getCurrentUser())?.role, 'admin')
    await switchRole('viewer')
    await clearSession()
    assert.equal(await getCurrentUser(), null)
    await setSession({ sub: admin.id, role: 'admin' })
    assert.equal((await getCurrentUser())?.role, 'admin')
  })
})
