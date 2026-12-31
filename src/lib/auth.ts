import 'server-only'
import { cache } from 'react'
import { redirect } from 'next/navigation'
import { homeOf, sectionRight } from './nav'
import { can, type Right, type SessionUser } from './roles'
import { getSession, getViewRole } from './session'
import { demoBrand, getUserById } from './users'

/*
  Слой доступа (DAL): каждая страница и каждое действие кабинета проходит
  через эти функции. Проверка — на сервере и с базой: отключённый или
  удалённый пользователь теряет доступ сразу, даже с живой cookie.
*/

/** Кто вошёл, со своей ролью из базы. Права — у `getCurrentUser`. */
export const getAccount = cache(async (): Promise<SessionUser | null> => {
  const session = await getSession()
  if (!session) return null
  // Роль берём из базы, а не из cookie: её могли сменить после входа.
  return getUserById(session.sub)
})

/** Переключать роль может только администратор: любая другая — уже его. */
export const canSwitchRole = (account: SessionUser | null) =>
  account?.role === 'admin'

/**
 * Текущий пользователь или null. Администратор мог выбрать «Роль (демо)»: тогда
 * это он же, но с её правами. Так все проверки кабинета видят одну роль.
 */
export const getCurrentUser = cache(async (): Promise<SessionUser | null> => {
  const account = await getAccount()
  if (!account || !canSwitchRole(account)) return account
  const view = await getViewRole()
  if (!view || view.role === account.role) return account
  const { role, brandId } = view
  return {
    ...account,
    role,
    advertiserId: role === 'advertiser' ? await demoBrand(brandId) : null,
  }
})

/** Пользователь обязателен — иначе на вход. */
export async function requireUser(): Promise<SessionUser> {
  const user = await getCurrentUser()
  // ended: cookie ещё жива, а доступа уже нет — proxy её уберёт, иначе вход
  // и кабинет перекидывали бы друг на друга без конца. Без cookie метка не
  // нужна: «Назад» после нового входа стёр бы уже новую сессию.
  if (!user) redirect((await getSession()) ? '/login?ended=1' : '/login')
  return user
}

/** Пользователь с этим правом — иначе на стартовый раздел его роли. */
export async function requireRight(right: Right) {
  const user = await requireUser()
  if (!can(user, right)) redirect(homeOf(user.role))
  return user
}

/** Доступ к разделу меню — по праву из NAV. */
export async function requireSection(href: string) {
  const right = sectionRight(href)
  if (!right) throw new Error(`Раздел ${href} не описан в NAV`)
  return requireRight(right)
}
