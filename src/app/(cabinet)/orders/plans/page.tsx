import { Suspense } from 'react'
import type { Metadata } from 'next'
import { PageHeader } from '@/components/PageHeader'
import { NewOrder } from '@/components/orders/NewOrder'
import { PlansView } from '@/components/orders/PlansView'
import { Loader } from '@/components/ui/Loader'
import { SubTabs } from '@/components/ui/SubTabs'
import { placeable } from '@/lib/agencies'
import { requireSection } from '@/lib/auth'
import { advertiserOptions } from '@/lib/data/advertisers'
import { managerOptions } from '@/lib/data/bookings'
import { contractOptions } from '@/lib/data/contracts'
import { orderCatalog } from '@/lib/data/orderCatalog'
import { PLANS_PAGE_SIZE, listPlans } from '@/lib/data/plans'
import { can } from '@/lib/roles'
import { ORDERS_TABS } from '../tabs'

export const metadata: Metadata = { title: 'Заказы' }

/** Список заказов. Поиск и страница живут в адресе: ?q=…&page=2 */
export default function Page({ searchParams }: PageProps<'/orders/plans'>) {
  return (
    <>
      <PageHeader
        title="Заказы и медиапланы"
        subtitle="Заказы из нескольких позиций: состав, сколько вышло и оплачено."
      >
        <Suspense>
          <CreateAction />
        </Suspense>
      </PageHeader>
      <SubTabs tabs={ORDERS_TABS} />
      <Suspense fallback={<Loader />}>
        <Plans searchParams={searchParams} />
      </Suspense>
    </>
  )
}

async function CreateAction() {
  const user = await requireSection('/orders')
  if (!can(user, 'orders.write')) return null
  const [catalog, managers, advertisers, contracts] = await Promise.all([
    orderCatalog(),
    managerOptions(),
    advertiserOptions(),
    contractOptions(),
  ])
  return (
    <NewOrder
      catalog={catalog}
      managers={managers}
      advertisers={placeable(advertisers, contracts)}
      contracts={contracts}
      currentUserId={user.id}
    />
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
  const asked = Number(one('page'))
  const { rows, total, page } = await listPlans({
    q: q || undefined,
    page: Number.isSafeInteger(asked) && asked > 0 ? asked : 1,
  })
  return (
    <PlansView
      rows={rows}
      total={total}
      page={page}
      pageSize={PLANS_PAGE_SIZE}
      query={q}
      canCreate={can(user, 'orders.write')}
    />
  )
}
