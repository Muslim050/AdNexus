'use server'

import { revalidatePath } from 'next/cache'
import { and, eq } from 'drizzle-orm'
import { getDb } from '@/db'
import { advertisers, users } from '@/db/schema'
import { requireRight } from '@/lib/auth'
import { writeAs } from '@/lib/data/audit'
import { notYourClient } from '@/lib/data/ownership'
import { isUniqueViolation, text, type FormState } from '@/lib/forms'
import { hashPassword } from '@/lib/password'
import { LOGIN_TAKEN, readUser } from '@/lib/userForm'

/**
 * Учётная запись рекламодателя: вход в кабинет, его брони и договоры.
 * Создают admin и директор — всем клиентам, менеджер — своим; пароль хранится как scrypt с солью.
 */
export async function createAdvertiserUser(
  _prev: FormState,
  fd: FormData,
): Promise<FormState> {
  const user = await requireRight('access.write')
  const advertiserId = text(fd, 'advertiserId', 36)
  // Чужим входом менеджер увидел бы чужие суммы.
  const foreign = await notYourClient(
    'access.write',
    'client',
    advertiserId,
    user,
  )
  if (foreign) return foreign
  const read = readUser(fd, true)
  if (!read.ok) return { errors: read.errors }

  const db = getDb()
  const [advertiser] = await db
    .select({ name: advertisers.name })
    .from(advertisers)
    .where(eq(advertisers.id, advertiserId))
    .limit(1)
  if (!advertiser) return { error: 'Рекламодатель не найден' }

  try {
    await writeAs(user, [
      db.insert(users).values({
        ...read.values,
        role: 'advertiser',
        advertiserId,
        ...hashPassword(read.password),
      }),
    ])
  } catch (err) {
    if (isUniqueViolation(err)) return LOGIN_TAKEN
    throw err
  }

  revalidatePath('/advertisers')
  revalidatePath('/advertisers/agencies')
  return {
    ok: true,
    message: `Доступ для ${advertiser.name} создан: логин ${read.values.login}`,
  }
}

/** Правка учётной записи рекламодателя. Сотрудников так не изменить. */
export async function updateAdvertiserUser(
  _prev: FormState,
  fd: FormData,
): Promise<FormState> {
  const user = await requireRight('access.write')
  const id = text(fd, 'id', 36)
  const foreign = await notYourClient('access.write', 'account', id, user)
  if (foreign) return foreign
  const read = readUser(fd, false)
  if (!read.ok) return { errors: read.errors }

  try {
    const [updated] = await writeAs(user, [
      getDb()
        .update(users)
        .set({
          ...read.values,
          ...(read.password ? hashPassword(read.password) : {}),
        })
        .where(and(eq(users.id, id), eq(users.role, 'advertiser')))
        .returning({ id: users.id }),
    ])
    if (!updated.length) return { error: 'Пользователь не найден' }
  } catch (err) {
    if (isUniqueViolation(err)) return LOGIN_TAKEN
    throw err
  }

  revalidatePath('/advertisers')
  revalidatePath('/advertisers/agencies')
  return { ok: true, message: `Пользователь ${read.values.login} сохранён` }
}
