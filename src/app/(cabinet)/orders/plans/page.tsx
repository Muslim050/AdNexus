import { Suspense } from 'react'
import type { Metadata } from 'next'
import { PageHeader } from '@/components/PageHeader'
import { PlansView } from '@/components/orders/PlansView'
import { Loader } from '@/components/ui/Loader'
import { SubTabs } from '@/components/ui/SubTabs'
import { requireSection } from '@/lib/auth'
import { PLANS_PAGE_SIZE, listPlans } from '@/lib/data/plans'
import { planFilter } from '@/lib/orderPlan'
import { can } from '@/lib/roles'
import { NewOrderAction } from '../NewOrderAction'
import { ORDERS_TABS } from '../tabs'

export const metadata: Metadata = { title: 'Заказы' }

/** Реестр заказов. Фильтры живут в адресе: ?state=open&q=…&page=2 */
export default function Page({ searchParams }: PageProps<'/orders/plans'>) {
  return (
    <>
      <PageHeader
        title="Заказы"
        subtitle="Коммерческие позиции, оплата и исполнение — раздельно."
      >
        <Suspense>
          <NewOrderAction />
        </Suspense>
      </PageHeader>
      <SubTabs tabs={ORDERS_TABS} />
      <Suspense fallback={<Loader />}>
        <Plans searchParams={searchParams} />
      </Suspense>
    </>
  )
}

async function Plans({
  searchParams,
}: Pick<PageProps<'/orders/plans'>, 'searchParams'>) {
  const user = await requireSection('/orders')
  const sp = await searchParams
  const one = (k: string) => {
    const v = sp[k]
    return (Array.isArray(v) ? v[0] : v) ?? ''
  }
  const q = one('q').trim().slice(0, 100)
  const state = planFilter(one('state'))
  const asked = Number(one('page'))
  const { rows, total, page } = await listPlans({
    q: q || undefined,
    state,
    page: Number.isSafeInteger(asked) && asked > 0 ? asked : 1,
  })
  return (
    <PlansView
      rows={rows}
      total={total}
      page={page}
      pageSize={PLANS_PAGE_SIZE}
      query={q}
      filter={state}
      canCreate={can(user, 'orders.write')}
    />
  )
}
