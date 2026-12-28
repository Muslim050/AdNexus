import { Suspense } from 'react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import { PageHeader } from '@/components/PageHeader'
import { StatementHistory } from '@/components/finance/StatementHistory'
import { StatementImport } from '@/components/finance/StatementImport'
import { Loader } from '@/components/ui/Loader'
import { requireRight } from '@/lib/auth'
import { listStatements, statementAccounts } from '@/lib/data/statements'

export const metadata: Metadata = { title: 'Импорт выписки' }

export default function Page() {
  return (
    <>
      <Link
        href="/orders/finance"
        className="mb-3 inline-flex items-center gap-1.5 text-[13px] font-semibold text-ink-soft hover:text-ink focus-ring"
      >
        <ArrowLeft size={15} aria-hidden="true" />
        Все договоры
      </Link>
      <PageHeader
        title="Импорт выписки"
        subtitle="Файл из банка: проверьте строки, и отмеченные поступления лягут авансом на договоры."
      />
      <Suspense fallback={<Loader />}>
        <Statements />
      </Suspense>
    </>
  )
}

async function Statements() {
  await requireRight('statements.import')
  const [accounts, imports] = await Promise.all([
    statementAccounts(),
    listStatements(),
  ])
  return (
    <div className="space-y-10">
      <StatementImport accounts={accounts} />
      <StatementHistory imports={imports} />
    </div>
  )
}
