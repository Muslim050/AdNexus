import 'server-only'
import { cookies } from 'next/headers'
import { connection } from 'next/server'
import {
  SESSION_COOKIE,
  SESSION_MAX_AGE,
  VIEW_ROLE_COOKIE,
  decodeSession,
  encodeSession,
  type SessionPayload,
} from './token'
import { isRole, type Role } from './roles'

/** Сессия из cookie запроса. Читает запрос — только внутри <Suspense>. */
export async function getSession() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value
  // Срок сессии сверяется с часами — помечаем чтение как работу запроса.
  await connection()
  return decodeSession(token)
}

export async function setSession(data: Omit<SessionPayload, 'exp'>) {
  const jar = await cookies()
  // Новый вход — со своей ролью, а не с выбранной до него.
  jar.delete(VIEW_ROLE_COOKIE)
  jar.set(SESSION_COOKIE, encodeSession(data), {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: SESSION_MAX_AGE,
  })
}

export async function clearSession() {
  const jar = await cookies()
  jar.delete(SESSION_COOKIE)
  jar.delete(VIEW_ROLE_COOKIE)
}

/**
 * Роль из переключателя «Роль (демо)». Cookie без подписи: действует она только
 * у администратора, это проверяет `lib/auth`. У рекламодателя в ней и бренд:
 * иначе он сменился бы посреди просмотра.
 */
export async function getViewRole() {
  const value = (await cookies()).get(VIEW_ROLE_COOKIE)?.value ?? ''
  const [role, brandId = null] = value.split(':')
  return isRole(role) ? { role, brandId } : null
}

/** null — вернуться к своей роли. Живёт, пока открыт браузер. */
export async function setViewRole(role: Role | null, brandId?: string | null) {
  const jar = await cookies()
  if (!role) return void jar.delete(VIEW_ROLE_COOKIE)
  jar.set(VIEW_ROLE_COOKIE, brandId ? `${role}:${brandId}` : role, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
  })
}
