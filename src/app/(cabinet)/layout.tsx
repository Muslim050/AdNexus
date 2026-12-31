import { Suspense } from 'react'
import { unstable_rethrow } from 'next/navigation'
import { AppShell } from '@/components/layout/AppShell'
import { Bell } from '@/components/layout/Bell'
import { RoleSwitch } from '@/components/layout/RoleSwitch'
import { SessionProvider } from '@/components/session/SessionProvider'
import { Loader } from '@/components/ui/Loader'
import { canSwitchRole, getAccount, requireUser } from '@/lib/auth'
import { attentionItems, hasAttention } from '@/lib/data/attention'

/**
 * Кабинет. Сессия читается из запроса, поэтому каркас с пользователем
 * стримится за <Suspense>: со включёнными Cache Components чтение cookie
 * вне границы — ошибка сборки.
 */
export default function CabinetLayout({ children }: LayoutProps<'/'>) {
  return (
    <Suspense fallback={<Loader full />}>
      <SignedIn>{children}</SignedIn>
    </Suspense>
  )
}

async function SignedIn({ children }: { children: React.ReactNode }) {
  const user = await requireUser()
  return (
    <SessionProvider user={user}>
      <AppShell
        roleSwitch={
          canSwitchRole(await getAccount()) && <RoleSwitch role={user.role} />
        }
        bell={
          hasAttention(user) && (
            // Дела не держат шапку: она приходит сразу, они — следом.
            <Suspense fallback={<span className="w-10" />}>
              <AttentionBell />
            </Suspense>
          )
        }
      >
        {children}
      </AppShell>
    </SessionProvider>
  )
}

async function AttentionBell() {
  let items = null
  try {
    items = await attentionItems()
  } catch (err) {
    // Переход на вход и прочие сигналы Next.js — не сбой.
    unstable_rethrow(err)
    console.error('Не удалось собрать список дел', err)
  }
  return <Bell items={items} />
}
