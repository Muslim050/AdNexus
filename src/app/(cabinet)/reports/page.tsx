import { Suspense } from 'react'
import type { Metadata } from 'next'
import { PageHeader } from '@/components/PageHeader'
import { ReportsView } from '@/components/reports/ReportsView'
import { Loader } from '@/components/ui/Loader'
import { requireSection } from '@/lib/auth'
import { REPORTS_PAGE_SIZE, listReports } from '@/lib/data/clientReports'
import { can } from '@/lib/roles'

export const metadata: Metadata = { title: 'Отчёты' }

/** Отчёты по всем клиентам. Поиск и страница живут в адресе: ?q=…&page=2 */
export default function Page({ searchParams }: PageProps<'/reports'>) {
  return (
    <>
      <PageHeader
        title="Отчёты"
        subtitle="Отчёты клиентам: версии, ссылки и срок. Новый создают в карточке договора или заказа."
      />
      <Suspense fallback={<Loader />}>
        <Reports searchParams={searchParams} />
      </Suspense>
    </>
  )
}

async function Reports({
  searchParams,
}: Pick<PageProps<'/reports'>, 'searchParams'>) {
  const user = await requireSection('/reports')
  const sp = await searchParams
  const one = (k: string) => {
    const v = sp[k]
    return (Array.isArray(v) ? v[0] : v) ?? ''
  }
  const q = one('q').trim().slice(0, 100)
  const asked = Number(one('page'))
  const { rows, total, page } = await listReports({
    q: q || undefined,
    page: Number.isSafeInteger(asked) && asked > 0 ? asked : 1,
  })
  return (
    <ReportsView
      rows={rows}
      total={total}
      page={page}
      pageSize={REPORTS_PAGE_SIZE}
      query={q}
      canEdit={can(user, 'reports.write')}
    />
  )
}
