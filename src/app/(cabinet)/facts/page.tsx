import { Suspense } from 'react'
import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { DeliveryView } from '@/components/facts/DeliveryView'
import { PageHeader } from '@/components/PageHeader'
import { Loader } from '@/components/ui/Loader'
import { SubTabs } from '@/components/ui/SubTabs'
import { requireSection } from '@/lib/auth'
import { reportsOf } from '@/lib/data/clientReports'
import {
  DELIVERY_PAGE_SIZE,
  delivery,
  deliveryOptions,
} from '@/lib/data/deliveries'
import { defaultDelivery, oldListHref } from '@/lib/deliveries'
import { can } from '@/lib/roles'
import { FACTS_TABS } from './tabs'

export const metadata: Metadata = { title: 'Размещения' }

/** Выбор живёт в адресе: ?order=<заказ> или ?order=brand:<бренд>, &page=2 */
export default function Page({ searchParams }: PageProps<'/facts'>) {
  return (
    <>
      <PageHeader
        title="Размещения"
        subtitle="Материалы, согласования и подтверждение исполнения."
      />
      <SubTabs tabs={FACTS_TABS} />
      <Suspense fallback={<Loader />}>
        <Deliveries searchParams={searchParams} />
      </Suspense>
    </>
  )
}

async function Deliveries({
  searchParams,
}: Pick<PageProps<'/facts'>, 'searchParams'>) {
  const user = await requireSection('/facts')
  const sp = await searchParams
  const old = oldListHref(sp)
  if (old) redirect(old)
  const one = (k: string) => {
    const v = sp[k]
    return (Array.isArray(v) ? v[0] : v) ?? ''
  }
  const options = await deliveryOptions()
  const key = one('order')
  // Выбор закрепляем в адресе: иначе после последнего факта «первым, где ждут»
  // стал бы другой заказ, и введённое в соседних карточках пропало бы.
  const first = key ? null : defaultDelivery(options)
  if (first) redirect(`/facts?${new URLSearchParams({ order: first.key })}`)
  const asked = Number(one('page'))
  const found = key
    ? await delivery(key, Number.isSafeInteger(asked) ? asked : 1)
    : null
  const reports =
    found?.orderId && can(user, 'reports.read')
      ? await reportsOf({ orderId: found.orderId })
      : null
  return (
    <DeliveryView
      options={options}
      delivery={found}
      pageSize={DELIVERY_PAGE_SIZE}
      reports={reports}
      role={user.role}
    />
  )
}
