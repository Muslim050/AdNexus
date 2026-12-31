'use server'

import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { canSwitchRole, getAccount } from '@/lib/auth'
import { HOME, navFor } from '@/lib/nav'
import { settleLoginAttempt, takeLoginAttempt } from '@/lib/rateLimit'
import { isRole } from '@/lib/roles'
import { clearSession, setSession, setViewRole } from '@/lib/session'
import { demoBrand, verifyUser } from '@/lib/users'

export interface LoginState {
  error?: string
  /** Логин возвращаем в форму, чтобы не набирать заново. */
  login?: string
}

const WRONG = 'Неверный логин или пароль'
const MAX_IP = 64
const MAX_LOGIN = 64
const MAX_PASSWORD = 1024

/** Вход по логину и паролю — другого способа войти нет. */
export async function login(
  _prev: LoginState,
  formData: FormData,
): Promise<LoginState> {
  const loginValue = String(formData.get('login') ?? '')
    .trim()
    .toLowerCase()
  const password = String(formData.get('password') ?? '')
  const keep = { login: loginValue.slice(0, MAX_LOGIN) }

  if (!loginValue || !password) {
    return { ...keep, error: 'Введите логин и пароль' }
  }
  // Подбирать нечем, а такой длинный ключ не влезет в индекс лимитера.
  if (loginValue.length > MAX_LOGIN || password.length > MAX_PASSWORD) {
    return { ...keep, error: WRONG }
  }

  // Vercel ставит заголовок сам. В других средах его можно подделать —
  // тогда держит лимит на логин.
  const ip = (
    (await headers()).get('x-forwarded-for')?.split(',')[0]?.trim() || 'local'
  ).slice(0, MAX_IP)

  if (!(await takeLoginAttempt(ip, loginValue))) {
    return {
      ...keep,
      error: 'Слишком много попыток. Попробуйте через 15 минут.',
    }
  }

  const user = await verifyUser(loginValue, password)
  if (!user) return { ...keep, error: WRONG }

  await settleLoginAttempt(ip, loginValue)
  await setSession({ sub: user.id, role: user.role })
  redirect(HOME)
}

export async function logout() {
  await clearSession()
  redirect('/login')
}

/**
 * «Роль (демо)»: смотреть кабинет с правами другой роли. href — куда перейти.
 * Спрашиваем вошедшего, а не право: из чужой роли к своей тоже надо вернуться.
 */
export async function switchRole(
  role: string,
): Promise<{ href?: string; error?: string }> {
  const account = await getAccount()
  if (!account || !canSwitchRole(account)) {
    return { error: 'Менять роль может только администратор' }
  }
  if (!isRole(role)) return { error: 'Такой роли нет' }
  const brandId = role === 'advertiser' ? await demoBrand() : null
  if (role === 'advertiser' && !brandId) {
    return { error: 'Нет ни одного действующего бренда — смотреть не от кого' }
  }
  await setViewRole(role === account.role ? null : role, brandId)
  return { href: navFor(role).at(0)?.href ?? HOME }
}
