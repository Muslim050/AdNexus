import { Suspense } from 'react'
import type { Metadata } from 'next'
import { FactsView } from '@/components/facts/FactsView'
import { PageHeader } from '@/components/PageHeader'
import { Loader } from '@/components/ui/Loader'
import { SubTabs } from '@/components/ui/SubTabs'
import { requireSection } from '@/lib/auth'
import { advertiserOptions } from '@/lib/data/advertisers'
import { contractOptions } from '@/lib/data/contracts'
import { FACTS_PAGE_SIZE, listFacts } from '@/lib/data/facts'
import { parseFactsQuery } from '@/lib/factsQuery'
import { FACTS_TABS } from '../tabs'

export const metadata: Metadata = { title: 'Все публикации' }

/** Фильтры живут в адресе: ?month=2026-11&verdict=waiting&stat=pending&brand=…&contract=…&page=2 */
export default function Page({ searchParams }: PageProps<'/facts/list'>) {
  return (
    <>
      <PageHeader
        title="Размещения"
        subtitle="План публикаций и что вышло на самом деле. Нажмите на строку, чтобы открыть сверку."
      />
      <SubTabs tabs={FACTS_TABS} />
      <Suspense fallback={<Loader />}>
        <Facts searchParams={searchParams} />
      </Suspense>
    </>
  )
}

async function Facts({
  searchParams,
}: Pick<PageProps<'/facts/list'>, 'searchParams'>) {
  const user = await requireSection('/facts')
  const sp = await searchParams
  const one = (k: string) => {
    const v = sp[k]
    return (Array.isArray(v) ? v[0] : v) ?? ''
  }

  const {
    currentMonth,
    period,
    verdict,
    stat,
    advertiserId,
    contractId,
    page,
  } = parseFactsQuery(one)

  const [list, advertisers, contracts] = await Promise.all([
    listFacts({
      month: period === 'all' ? undefined : period,
      verdict,
      stat,
      advertiserId: advertiserId || undefined,
      contractId: contractId || undefined,
      page,
    }),
    advertiserOptions(),
    contractOptions(),
  ])

  return (
    <FactsView
      rows={list.rows}
      total={list.total}
      all={list.all}
      page={page}
      pageSize={FACTS_PAGE_SIZE}
      counts={list.counts}
      impressions={list.impressions}
      olderWaiting={list.olderWaiting}
      query={{
        period,
        verdict: verdict ?? '',
        stat: stat ?? '',
        advertiserId,
        contractId,
      }}
      currentMonth={currentMonth}
      advertisers={advertisers.map(({ id, kind, name }) => ({
        id,
        kind,
        name,
      }))}
      contracts={contracts.map(
        ({ id, advertiserId, number, agencyName, ledBrandIds }) => ({
          id,
          advertiserId,
          number,
          agencyName,
          ledBrandIds,
        }),
      )}
      role={user.role}
    />
  )
}
