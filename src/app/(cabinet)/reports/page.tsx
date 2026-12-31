import { Suspense } from 'react'
import type { Metadata } from 'next'
import { PageHeader } from '@/components/PageHeader'
import { ReportPreview } from '@/components/reports/ReportPreview'
import { ReportsNav } from '@/components/reports/ReportsNav'
import { ReportsView } from '@/components/reports/ReportsView'
import { Loader } from '@/components/ui/Loader'
import { requireSection } from '@/lib/auth'
import {
  REPORTS_PAGE_SIZE,
  listReports,
  reportPreview,
} from '@/lib/data/clientReports'
import { can } from '@/lib/roles'

export const metadata: Metadata = { title: 'Отчёты' }

type Search = Pick<PageProps<'/reports'>, 'searchParams'>

/**
 * Предпросмотр отчёта по заказу и ссылки, созданные для клиентов. Выбор, поиск
 * и страница живут в адресе: ?order=…&q=…&page=2
 */
export default function Page({ searchParams }: PageProps<'/reports'>) {
  return (
    <>
      <div className="print:hidden">
        <PageHeader
          title="Клиентские отчёты"
          subtitle="Отчёт по заказу, каким его увидит клиент."
        />
      </div>
      <ReportsNav>
        <Suspense fallback={<Loader />}>
          <Preview searchParams={searchParams} />
        </Suspense>
        <Suspense>
          <Links searchParams={searchParams} />
        </Suspense>
      </ReportsNav>
    </>
  )
}

/** Одно значение параметра адреса. */
async function param(searchParams: Search['searchParams'], key: string) {
  const v = (await searchParams)[key]
  return (Array.isArray(v) ? v[0] : v) ?? ''
}

async function Preview({ searchParams }: Search) {
  const user = await requireSection('/reports')
  const found = await reportPreview(await param(searchParams, 'order'))
  return (
    <ReportPreview
      {...found}
      deals={can(user, 'money.read')}
      canOrder={can(user, 'orders.write')}
    />
  )
}

/** Ссылки ведут на отчёты с суммами: кому они закрыты, раздела не видит. */
async function Links({ searchParams }: Search) {
  if (!can(await requireSection('/reports'), 'reports.read')) return null
  return (
    <section className="mt-8 print:hidden">
      <h2 className="font-display text-lg font-bold text-ink">
        Ссылки для клиентов
      </h2>
      <p className="mb-3 mt-1 text-sm text-ink-soft">
        Ссылку создают в карточке заказа или договора.
      </p>
      <Suspense fallback={<Loader />}>
        <Reports searchParams={searchParams} />
      </Suspense>
    </section>
  )
}

async function Reports({ searchParams }: Search) {
  const user = await requireSection('/reports')
  const q = (await param(searchParams, 'q')).trim().slice(0, 100)
  const asked = Number(await param(searchParams, 'page'))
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
