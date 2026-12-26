import { Suspense } from 'react'
import type { Metadata } from 'next'
import { PageHeader } from '@/components/PageHeader'
import { NewOffer, OffersView } from '@/components/offers/OffersView'
import { Loader } from '@/components/ui/Loader'
import { SubTabs } from '@/components/ui/SubTabs'
import { placeable } from '@/lib/agencies'
import { requireRight } from '@/lib/auth'
import { advertiserOptions } from '@/lib/data/advertisers'
import { managerOptions } from '@/lib/data/bookings'
import { contractOptions } from '@/lib/data/contracts'
import { OFFERS_LIMIT, listOffers } from '@/lib/data/offers'
import { orderCatalog } from '@/lib/data/orderCatalog'
import { can, type SessionUser } from '@/lib/roles'
import { ORDERS_TABS } from '../tabs'

export const metadata: Metadata = { title: 'Коммерческие предложения' }

export default function Page() {
  return (
    <>
      <PageHeader
        title="Коммерческие предложения"
        subtitle="Предложение из прайса до договора. Дат не бронирует, после согласия клиента становится заказом."
      >
        <Suspense>
          <CreateAction />
        </Suspense>
      </PageHeader>
      <SubTabs tabs={ORDERS_TABS} />
      <Suspense fallback={<Loader />}>
        <Offers />
      </Suspense>
    </>
  )
}

/** Клиенты для КП: только те, за кого человек отвечает. */
async function offerFields() {
  const [catalog, advertisers] = await Promise.all([
    orderCatalog(),
    advertiserOptions(),
  ])
  return {
    catalog,
    clients: advertisers
      .filter((a) => a.own && a.status === 'active')
      .map(({ id, name, kind }) => ({ id, name, kind })),
  }
}

const canEdit = (user: SessionUser) =>
  can(user, 'offers.write') && can(user, 'orders.write')

async function CreateAction() {
  const user = await requireRight('offers.read')
  return canEdit(user) ? <NewOffer {...await offerFields()} /> : null
}

async function Offers() {
  const user = await requireRight('offers.read')
  const offers = await listOffers()
  if (!canEdit(user))
    return <OffersView offers={offers} limit={OFFERS_LIMIT} editing={null} />
  const [fields, managers, advertisers, contracts] = await Promise.all([
    offerFields(),
    managerOptions(),
    advertiserOptions(),
    contractOptions(),
  ])
  return (
    <OffersView
      offers={offers}
      limit={OFFERS_LIMIT}
      editing={{
        fields,
        ordering: {
          catalog: fields.catalog,
          managers,
          advertisers: placeable(advertisers, contracts),
          contracts,
          currentUserId: user.id,
        },
      }}
    />
  )
}
