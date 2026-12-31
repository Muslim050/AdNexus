import { Suspense } from 'react'
import { redirect } from 'next/navigation'
import { Loader } from '@/components/ui/Loader'
import { requireUser } from '@/lib/auth'
import { homeOf } from '@/lib/nav'

/** Вход в кабинет: у каждой роли свой первый раздел. */
export default function Index() {
  return (
    <Suspense fallback={<Loader full />}>
      <ToSection />
    </Suspense>
  )
}

async function ToSection(): Promise<never> {
  redirect(homeOf((await requireUser()).role))
}
