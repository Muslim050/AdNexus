import { Suspense } from 'react'
import type { Metadata } from 'next'
import { PageHeader } from '@/components/PageHeader'
import { Loader } from '@/components/ui/Loader'
import { SubTabs } from '@/components/ui/SubTabs'
import { requireSection } from '@/lib/auth'
import { SETTINGS_TABS } from '@/lib/nav'
import { RULES } from '@/lib/rules'

export const metadata: Metadata = { title: 'Правила' }

export default function Page() {
  return (
    <>
      <PageHeader
        title="Настройки"
        subtitle="Правила, по которым работает площадка. Они одни для всех, менять их здесь нельзя."
      />
      <SubTabs tabs={SETTINGS_TABS} />
      <Suspense fallback={<Loader />}>
        <Rules />
      </Suspense>
    </>
  )
}

async function Rules() {
  await requireSection('/settings')
  return (
    <dl className="divide-y divide-line rounded-xl border border-line bg-surface">
      {RULES.map((r) => (
        <div
          key={r.label}
          className="grid gap-x-6 gap-y-1 px-4 py-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] sm:px-5"
        >
          <dt className="text-sm text-ink-soft">{r.label}</dt>
          <dd className="text-sm">
            <span className="block font-semibold text-ink">{r.value}</span>
            <span className="mt-1 block text-[13px] text-ink-muted">
              {r.note}
            </span>
          </dd>
        </div>
      ))}
    </dl>
  )
}
