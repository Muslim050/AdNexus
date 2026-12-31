import { Suspense } from 'react'
import type { Metadata } from 'next'
import { JournalView } from '@/components/journal/JournalView'
import { PageHeader } from '@/components/PageHeader'
import { Loader } from '@/components/ui/Loader'
import { SubTabs } from '@/components/ui/SubTabs'
import { auditFilters } from '@/lib/audit'
import { requireSection } from '@/lib/auth'
import { AUDIT_PAGE_SIZE, listAudit } from '@/lib/data/audit'
import { SETTINGS_TABS } from '@/lib/nav'

export const metadata: Metadata = { title: 'Журнал изменений' }

/** Фильтры живут в адресе: ?section=orders&actor=…&from=2026-12-01&to=…&q=…&page=2 */
export default function Page({ searchParams }: PageProps<'/journal'>) {
  return (
    <>
      <PageHeader
        title="Настройки"
        subtitle="Журнал: кто и когда менял цены, договоры, заказы, оплаты и права. Записи нельзя изменить или удалить."
      />
      <SubTabs tabs={SETTINGS_TABS} />
      <Suspense fallback={<Loader />}>
        <Journal searchParams={searchParams} />
      </Suspense>
    </>
  )
}

async function Journal({
  searchParams,
}: Pick<PageProps<'/journal'>, 'searchParams'>) {
  await requireSection('/journal')
  const { page: asked, ...filters } = auditFilters(await searchParams)
  const { events, total, page, people } = await listAudit({
    ...filters,
    page: asked,
  })
  return (
    <JournalView
      events={events}
      total={total}
      page={page}
      pageSize={AUDIT_PAGE_SIZE}
      people={people}
      filters={filters}
    />
  )
}
