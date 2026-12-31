import 'server-only'
import { and, eq, sql } from 'drizzle-orm'
import type { AdvertiserKind, AdvertiserStatus } from './advertisers'
import { getDb } from '@/db'
import { advertisers, users } from '@/db/schema'
import { checkPassword, hashPassword } from './password'
import type { SessionUser } from './roles'

type UserRow = typeof users.$inferSelect

/** Вошёл бы: запись включена, а у рекламодателя включён и бренд. */
const canSignIn = (u: UserRow, brand: AdvertiserStatus | null) =>
  u.isActive && (u.role !== 'advertiser' || brand !== 'paused')

const toSessionUser = (
  u: UserRow,
  kind: AdvertiserKind | null,
): SessionUser => ({
  id: u.id,
  login: u.login,
  name: u.name,
  role: u.role,
  advertiserId: u.advertiserId,
  isAgency: u.role === 'advertiser' && kind === 'agency',
})

// Хэш-приманка: на неизвестный логин тратим столько же времени, сколько на
// проверку пароля, чтобы по задержке нельзя было перебрать логины.
const DECOY = hashPassword('decoy-password')

/** Логин и пароль → пользователь, если всё верно и запись активна. */
export async function verifyUser(
  login: string,
  password: string,
): Promise<SessionUser | null> {
  const [row] = await getDb()
    .select({ user: users, brand: advertisers.status, kind: advertisers.kind })
    .from(users)
    .leftJoin(advertisers, eq(advertisers.id, users.advertiserId))
    .where(eq(users.login, login.trim().toLowerCase()))
    .limit(1)
  if (!row) {
    checkPassword(password, DECOY.salt, DECOY.hash)
    return null
  }
  if (!checkPassword(password, row.user.salt, row.user.hash)) return null
  return canSignIn(row.user, row.brand)
    ? toSessionUser(row.user, row.kind)
    : null
}

export async function getUserById(id: string): Promise<SessionUser | null> {
  const [row] = await getDb()
    .select({ user: users, brand: advertisers.status, kind: advertisers.kind })
    .from(users)
    .leftJoin(advertisers, eq(advertisers.id, users.advertiserId))
    .where(eq(users.id, id))
    .limit(1)
  return row && canSignIn(row.user, row.brand)
    ? toSessionUser(row.user, row.kind)
    : null
}

/**
 * Бренд для «Роль (демо): Рекламодатель»: выбранный раньше, пока он действует,
 * иначе — у кого больше броней.
 */
export async function demoBrand(
  chosen: string | null = null,
): Promise<string | null> {
  const [found] = await getDb()
    .select({ id: advertisers.id })
    .from(advertisers)
    .where(and(eq(advertisers.kind, 'brand'), eq(advertisers.status, 'active')))
    .orderBy(
      sql`(advertisers.id::text = ${chosen ?? ''}) desc`,
      sql`(select count(*) from bookings b where b.advertiser_id = advertisers.id) desc`,
      advertisers.id,
    )
    .limit(1)
  return found?.id ?? null
}
