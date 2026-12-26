import { Suspense } from 'react'
import type { Metadata } from 'next'
import { JournalView } from '@/components/journal/JournalView'
import { PageHeader } from '@/components/PageHeader'
import { Loader } from '@/components/ui/Loader'
import { isAuditSection } from '@/lib/audit'
import { requireSection } from '@/lib/auth'
import { AUDIT_PAGE_SIZE, NO_ACTOR, listAudit } from '@/lib/data/audit'
import { isUuid } from '@/lib/packages'
import { isIsoDate } from '@/lib/week'

export const metadata: Metadata = { title: 'Журнал изменений' }

/** Фильтры живут в адресе: ?section=orders&actor=…&from=2026-12-01&to=…&q=…&page=2 */
export default function Page({ searchParams }: PageProps<'/journal'>) {
  return (
    <>
      <PageHeader
        title="Журнал изменений"
        subtitle="Кто и когда менял цены, договоры, заказы, оплаты и права. Записи нельзя изменить или удалить."
      />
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
  const sp = await searchParams
  const one = (k: string) => {
    const v = sp[k]
    return (Array.isArray(v) ? v[0] : v) ?? ''
  }
  const day = (k: string) => (isIsoDate(one(k)) ? one(k) : '')
  const [section, actor, asked] = [
    one('section'),
    one('actor'),
    Number(one('page')),
  ]
  const query = {
    section: isAuditSection(section) ? section : ('' as const),
    actor: actor === NO_ACTOR || isUuid(actor) ? actor : '',
    from: day('from'),
    to: day('to'),
    q: one('q').trim().slice(0, 100),
  }
  const { events, total, page, people } = await listAudit({
    section: query.section || undefined,
    actor: query.actor || undefined,
    from: query.from || undefined,
    to: query.to || undefined,
    q: query.q || undefined,
    page: Number.isSafeInteger(asked) && asked > 0 ? asked : 1,
  })
  return (
    <JournalView
      events={events}
      total={total}
      page={page}
      pageSize={AUDIT_PAGE_SIZE}
      people={people}
      query={query}
    />
  )
}
