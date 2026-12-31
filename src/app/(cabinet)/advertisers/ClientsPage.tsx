import { Suspense } from 'react'
import { Building2, Handshake } from 'lucide-react'
import { AdvertisersView } from '@/components/advertisers/AdvertisersView'
import { NewAdvertiser } from '@/components/forms/NewAdvertiser'
import { PageHeader } from '@/components/PageHeader'
import { EmptyState } from '@/components/ui/EmptyState'
import { ViewSwitch } from '@/components/ui/ListOrGrid'
import { Loader } from '@/components/ui/Loader'
import { SubTabs } from '@/components/ui/SubTabs'
import type { AdvertiserKind } from '@/lib/advertisers'
import { placeable } from '@/lib/agencies'
import { requireSection } from '@/lib/auth'
import { advertiserOptions, listAdvertisers } from '@/lib/data/advertisers'
import { managerOptions } from '@/lib/data/bookings'
import { contractOptions, listContracts } from '@/lib/data/contracts'
import { orderClients } from '@/lib/orderLinks'
import { can } from '@/lib/roles'
import { todayTashkent } from '@/lib/week'
import { ADVERTISER_TABS } from './tabs'

const TEXT = {
  brand: {
    subtitle: 'Бренды, с которыми заключаются договоры.',
    count: 'Брендов',
    icon: Building2,
    empty: 'Рекламодателей пока нет',
    hint: 'Добавьте бренд — затем ему можно заключить договор и создать кампанию.',
  },
  agency: {
    subtitle: 'Агентства размещают бренды по своему договору.',
    count: 'Агентств',
    icon: Handshake,
    empty: 'Агентств пока нет',
    hint: 'Добавьте агентство, затем его договор и бренды, которые оно ведёт.',
  },
}

/** Вкладки «Рекламодатели» и «Агентства»: списки клиентов одного вида. */
export function ClientsPage({ kind }: { kind: AdvertiserKind }) {
  return (
    <>
      <PageHeader title="Клиенты и агентства" subtitle={TEXT[kind].subtitle}>
        <Suspense>
          <CreateAction kind={kind} />
        </Suspense>
      </PageHeader>
      <SubTabs tabs={ADVERTISER_TABS}>
        <Suspense>
          <View kind={kind} />
        </Suspense>
      </SubTabs>
      <Suspense fallback={<Loader />}>
        <Clients kind={kind} />
      </Suspense>
    </>
  )
}

async function load(kind: AdvertiserKind) {
  const user = await requireSection('/advertisers')
  const [all, managers] = await Promise.all([
    listAdvertisers(),
    can(user, 'clients.assign') ? managerOptions() : null,
  ])
  return {
    all,
    managers,
    rows: all.filter((a) => a.kind === kind),
    canCreate: can(user, 'clients.create'),
    canEdit: can(user, 'clients.write'),
    canOrder: can(user, 'orders.write'),
  }
}

/** Кому можно оформить заказ — по тем же спискам, что у страницы заказа. */
async function ordersFor() {
  const [advertisers, contracts] = await Promise.all([
    advertiserOptions(),
    contractOptions(),
  ])
  return orderClients(placeable(advertisers, contracts), contracts)
}

async function View({ kind }: { kind: AdvertiserKind }) {
  const { rows } = await load(kind)
  if (rows.length === 0) return null
  return (
    <ViewSwitch
      storageKey="advertisers-grid"
      caption={`${TEXT[kind].count}: ${rows.length}`}
    />
  )
}

async function CreateAction({ kind }: { kind: AdvertiserKind }) {
  const { rows, canCreate, managers } = await load(kind)
  return (
    canCreate &&
    rows.length > 0 && <NewAdvertiser kind={kind} managers={managers} />
  )
}

async function Clients({ kind }: { kind: AdvertiserKind }) {
  const [{ all, rows, canCreate, canEdit, canOrder, managers }, contracts] =
    await Promise.all([load(kind), listContracts()])
  if (rows.length === 0) {
    return (
      <EmptyState
        icon={TEXT[kind].icon}
        title={TEXT[kind].empty}
        description={TEXT[kind].hint}
        action={canCreate && <NewAdvertiser kind={kind} managers={managers} />}
      />
    )
  }
  return (
    <AdvertisersView
      orders={canOrder ? await ordersFor() : {}}
      kind={kind}
      rows={rows}
      brands={all
        .filter((a) => a.kind === 'brand')
        .map(({ id, name, legalName }) => ({ id, name, legalName }))}
      today={todayTashkent()}
      contracts={contracts.map(({ contract: c }) => ({
        id: c.id,
        advertiserId: c.advertiserId,
        number: c.number,
        campaignName: c.campaignName,
        startDate: c.startDate,
        endDate: c.endDate,
        status: c.status,
        discount: c.discount,
        file: c.file,
      }))}
      canEdit={canEdit}
      managers={managers}
    />
  )
}
