import { Suspense } from 'react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { FileSpreadsheet, FileText } from 'lucide-react'
import { PageHeader } from '@/components/PageHeader'
import { FinanceView } from '@/components/finance/FinanceView'
import { OrderMoney, Settlements } from '@/components/finance/Settlements'
import { Loader } from '@/components/ui/Loader'
import { getCurrentUser, requireSection } from '@/lib/auth'
import { costsTotal } from '@/lib/data/costs'
import { financeRows } from '@/lib/data/finance'
import { PLANS_PAGE_SIZE, listPlans, ordersMoney } from '@/lib/data/plans'
import { can } from '@/lib/roles'

export const metadata: Metadata = { title: 'Финансы' }

/** Страница взаиморасчётов живёт в адресе: ?page=2 */
export default function Page({ searchParams }: PageProps<'/orders/finance'>) {
  return (
    <>
      <PageHeader
        title="Финансы"
        subtitle="Продажи, оплаты и неоплаченная часть — отдельно."
      >
        <Suspense>
          <Links />
        </Suspense>
      </PageHeader>
      <Suspense fallback={<Loader />}>
        <Finance searchParams={searchParams} />
      </Suspense>
    </>
  )
}

async function Finance({
  searchParams,
}: Pick<PageProps<'/orders/finance'>, 'searchParams'>) {
  const user = await requireSection('/orders/finance')
  const asked = Number((await searchParams).page)
  const [money, costs, plans, rows] = await Promise.all([
    ordersMoney(),
    can(user, 'costs.read') ? costsTotal() : null,
    listPlans({ page: Number.isSafeInteger(asked) && asked > 0 ? asked : 1 }),
    financeRows(),
  ])
  return (
    <div className="space-y-7">
      <OrderMoney money={money} costs={costs} />
      <Settlements {...plans} pageSize={PLANS_PAGE_SIZE} />
      <FinanceView rows={rows} />
    </div>
  )
}

const LINK =
  'flex h-9 items-center gap-2 rounded-md border border-input px-3.5 text-[13px] font-semibold text-ink transition-colors hover:border-ink focus-ring'

/**
 * Кнопки — тем, кому открыты сами страницы. Реквизиты лежат в «Каталоге», а у
 * финансов его в меню нет.
 */
async function Links() {
  const user = await getCurrentUser()
  return (
    <>
      {can(user, 'seller.write') && (
        <Link href="/directory/seller" className={LINK}>
          <FileText size={15} aria-hidden="true" />
          Реквизиты
        </Link>
      )}
      {can(user, 'statements.import') && (
        <Link href="/orders/finance/import" className={LINK}>
          <FileSpreadsheet size={15} aria-hidden="true" />
          Импорт выписки
        </Link>
      )}
    </>
  )
}
