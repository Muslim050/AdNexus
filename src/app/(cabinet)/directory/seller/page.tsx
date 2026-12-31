import { Suspense } from 'react'
import type { Metadata } from 'next'
import { FileText } from 'lucide-react'
import { PageHeader } from '@/components/PageHeader'
import { SellerForm } from '@/components/directory/SellerForm'
import { EmptyState } from '@/components/ui/EmptyState'
import { Loader } from '@/components/ui/Loader'
import { SubTabs } from '@/components/ui/SubTabs'
import { requireSection } from '@/lib/auth'
import { sellerDetails } from '@/lib/data/documents'
import { can } from '@/lib/roles'
import { DIRECTORY_TABS } from '../tabs'

export const metadata: Metadata = { title: 'Реквизиты' }

export default function Page() {
  return (
    <>
      <PageHeader
        title="Каталог и цены"
        subtitle="Реквизиты продавца для счетов, актов и спецификаций. Уже выданные документы не изменятся."
      />
      <SubTabs tabs={DIRECTORY_TABS} />
      <Suspense fallback={<Loader />}>
        <Seller />
      </Suspense>
    </>
  )
}

async function Seller() {
  const user = await requireSection('/directory')
  const seller = await sellerDetails()
  if (can(user, 'seller.write')) return <SellerForm seller={seller} />
  if (!seller) {
    return (
      <EmptyState
        icon={FileText}
        title="Реквизиты не заполнены"
        description="Их вносит администратор, директор или финансы. Без реквизитов документ не создать."
      />
    )
  }
  return (
    <div className="max-w-2xl space-y-2 rounded-xl border border-line bg-surface p-5 text-sm text-ink [overflow-wrap:anywhere]">
      <p className="font-semibold">{seller.legalName}</p>
      <p className="whitespace-pre-line text-ink-soft">{seller.requisites}</p>
      <p className="text-ink-soft">
        {[seller.signer, seller.vatNote].filter(Boolean).join(' · ')}
      </p>
    </div>
  )
}
