import { Suspense } from 'react'
import type { Metadata } from 'next'
import { PageHeader } from '@/components/PageHeader'
import { FinanceView } from '@/components/finance/FinanceView'
import { Loader } from '@/components/ui/Loader'
import { SubTabs } from '@/components/ui/SubTabs'
import { requireSection } from '@/lib/auth'
import { financeRows } from '@/lib/data/finance'
import { ORDERS_TABS } from '../tabs'

export const metadata: Metadata = { title: 'Финансы' }

export default function Page() {
  return (
    <>
      <PageHeader
        title="Заказы и медиапланы"
        subtitle="Финансы: сколько начислено, оплачено и осталось по каждому договору."
      />
      <SubTabs tabs={ORDERS_TABS} />
      <Suspense fallback={<Loader />}>
        <Finance />
      </Suspense>
    </>
  )
}

async function Finance() {
  await requireSection('/orders')
  return <FinanceView rows={await financeRows()} />
}
