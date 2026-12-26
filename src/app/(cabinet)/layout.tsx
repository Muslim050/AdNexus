import { Suspense } from 'react'
import { AppShell } from '@/components/layout/AppShell'
import { Bell } from '@/components/layout/Bell'
import { SessionProvider } from '@/components/session/SessionProvider'
import { Loader } from '@/components/ui/Loader'
import { requireUser } from '@/lib/auth'
import { attentionItems } from '@/lib/data/attention'
import { can } from '@/lib/roles'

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

/** Без этих прав считать в колокольчике нечего. */
const HAS_BELL = ['bookings.status', 'materials.review', 'facts.write'] as const

async function SignedIn({ children }: { children: React.ReactNode }) {
  const user = await requireUser()
  return (
    <SessionProvider user={user}>
      <AppShell
        bell={
          HAS_BELL.some((right) => can(user, right)) && (
            // Счётчики не держат шапку: она приходит сразу, они — следом.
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
  return <Bell items={await attentionItems()} />
}
