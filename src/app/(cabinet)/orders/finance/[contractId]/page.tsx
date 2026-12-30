import { Suspense } from 'react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { FileText } from 'lucide-react'
import { ContractFinanceView } from '@/components/finance/ContractFinanceView'
import { EmptyState } from '@/components/ui/EmptyState'
import { Loader } from '@/components/ui/Loader'
import { requireSection } from '@/lib/auth'
import { reportsOf } from '@/lib/data/clientReports'
import { costsOf } from '@/lib/data/costs'
import { documentsOf } from '@/lib/data/documents'
import { contractFinance } from '@/lib/data/finance'
import { isUuid } from '@/lib/packages'
import { can } from '@/lib/roles'

export const metadata: Metadata = { title: 'Финансы договора' }

export default function Page({
  params,
}: PageProps<'/orders/finance/[contractId]'>) {
  return (
    <Suspense fallback={<Loader />}>
      <Contract params={params} />
    </Suspense>
  )
}

async function Contract({
  params,
}: Pick<PageProps<'/orders/finance/[contractId]'>, 'params'>) {
  const user = await requireSection('/orders/finance')
  const { contractId } = await params
  const [finance, reports, costs, documents] = await Promise.all([
    contractFinance(contractId),
    can(user, 'reports.read') && isUuid(contractId)
      ? reportsOf({ contractId })
      : null,
    can(user, 'costs.read') ? costsOf({ contractId }) : null,
    can(user, 'documents.read') && isUuid(contractId)
      ? documentsOf({ contractId })
      : null,
  ])
  if (!finance) {
    return (
      <EmptyState
        icon={FileText}
        title="Договор не найден"
        description="Возможно, ссылка неверная."
        action={
          <Link
            href="/orders/finance"
            className="text-sm font-semibold text-indigo-600 underline-offset-2 hover:underline focus-ring"
          >
            Все договоры
          </Link>
        }
      />
    )
  }
  return (
    <ContractFinanceView
      finance={finance}
      reports={reports}
      costs={costs}
      documents={documents}
      role={user.role}
    />
  )
}
