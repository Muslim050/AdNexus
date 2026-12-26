import { Suspense } from 'react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { ClipboardList } from 'lucide-react'
import { PlanDetails } from '@/components/orders/PlanDetails'
import { EmptyState } from '@/components/ui/EmptyState'
import { Loader } from '@/components/ui/Loader'
import { placeable } from '@/lib/agencies'
import { requireSection } from '@/lib/auth'
import { advertiserOptions } from '@/lib/data/advertisers'
import { managerOptions } from '@/lib/data/bookings'
import { reportsOf } from '@/lib/data/clientReports'
import { costsOf } from '@/lib/data/costs'
import { documentsOf } from '@/lib/data/documents'
import { contractOptions } from '@/lib/data/contracts'
import { formatOptions } from '@/lib/data/formats'
import { orderCatalog } from '@/lib/data/orderCatalog'
import { orderPlan } from '@/lib/data/plans'
import { isUuid } from '@/lib/packages'
import { can } from '@/lib/roles'
import { todayTashkent } from '@/lib/week'

export const metadata: Metadata = { title: 'Карточка заказа' }

export default function Page({ params }: PageProps<'/orders/plans/[id]'>) {
  return (
    <Suspense fallback={<Loader />}>
      <Plan params={params} />
    </Suspense>
  )
}

async function Plan({
  params,
}: Pick<PageProps<'/orders/plans/[id]'>, 'params'>) {
  const user = await requireSection('/orders')
  const { id } = await params
  const [plan, reports, costs, documents] = await Promise.all([
    orderPlan(id),
    can(user, 'reports.read') && isUuid(id) ? reportsOf({ orderId: id }) : null,
    can(user, 'costs.read') ? costsOf({ orderId: id }) : null,
    can(user, 'documents.read') && isUuid(id)
      ? documentsOf({ orderId: id })
      : null,
  ])
  if (!plan) {
    return (
      <EmptyState
        icon={ClipboardList}
        title="Заказ не найден"
        description="Возможно, его отменили или ссылка неверная."
        action={
          <Link
            href="/orders/plans"
            className="text-sm font-semibold text-indigo-600 underline-offset-2 hover:underline focus-ring"
          >
            Все заказы
          </Link>
        }
      />
    )
  }

  const canManage = can(user, 'orders.write')
  const editing = canManage
    ? await Promise.all([
        formatOptions(),
        managerOptions(),
        advertiserOptions(),
        contractOptions(),
        orderCatalog(),
      ]).then(([formats, managers, advertisers, contracts, catalog]) => ({
        formats,
        managers,
        advertisers: placeable(advertisers, contracts),
        contracts,
        catalog,
        currentUserId: user.id,
      }))
    : null
  return (
    <PlanDetails
      plan={plan}
      reports={reports}
      costs={costs}
      documents={documents}
      role={user.role}
      today={todayTashkent()}
      editing={editing}
    />
  )
}
