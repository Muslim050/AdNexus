import { Suspense } from 'react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { FileSpreadsheet } from 'lucide-react'
import { PageHeader } from '@/components/PageHeader'
import { FinanceView } from '@/components/finance/FinanceView'
import { Loader } from '@/components/ui/Loader'
import { SubTabs } from '@/components/ui/SubTabs'
import { getCurrentUser, requireSection } from '@/lib/auth'
import { financeRows } from '@/lib/data/finance'
import { can } from '@/lib/roles'
import { ORDERS_TABS } from '../tabs'

export const metadata: Metadata = { title: 'Финансы' }

export default function Page() {
  return (
    <>
      <PageHeader
        title="Заказы и медиапланы"
        subtitle="Финансы: сколько начислено, оплачено и осталось по каждому договору."
      >
        <Suspense>
          <ImportLink />
        </Suspense>
      </PageHeader>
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

/** Кнопка — тем, кому открыта сама страница импорта. */
async function ImportLink() {
  if (!can(await getCurrentUser(), 'statements.import')) return null
  return (
    <Link
      href="/orders/finance/import"
      className="flex h-9 items-center gap-2 border border-ink/20 px-3.5 text-[13px] font-semibold text-ink transition-colors hover:border-ink focus-ring"
    >
      <FileSpreadsheet size={15} aria-hidden="true" />
      Импорт выписки
    </Link>
  )
}
