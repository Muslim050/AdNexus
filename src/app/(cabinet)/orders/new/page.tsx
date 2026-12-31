import { Suspense } from 'react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { ClipboardList } from 'lucide-react'
import { PageHeader } from '@/components/PageHeader'
import { linkButton } from '@/components/errors/ErrorScreen'
import { NewOrderPage } from '@/components/orders/NewOrderPage'
import { EmptyState } from '@/components/ui/EmptyState'
import { Loader } from '@/components/ui/Loader'
import { placeable } from '@/lib/agencies'
import { requireRight } from '@/lib/auth'
import { advertiserOptions } from '@/lib/data/advertisers'
import { managerOptions } from '@/lib/data/bookings'
import { contractOptions } from '@/lib/data/contracts'
import { offerToOrder } from '@/lib/data/offers'
import { orderCatalog } from '@/lib/data/orderCatalog'

export const metadata: Metadata = { title: 'Новый заказ' }

/**
 * Новый заказ. Клиента, продукт, время первой публикации или принятое КП можно
 * передать в адресе:
 * ?client=<id>&product=format:<id>|package:<id>&date=2027-01-05&time=10:00&offer=<id>
 */
export default function Page({ searchParams }: PageProps<'/orders/new'>) {
  return (
    <Suspense fallback={<Loader />}>
      <NewOrder searchParams={searchParams} />
    </Suspense>
  )
}

async function NewOrder({
  searchParams,
}: Pick<PageProps<'/orders/new'>, 'searchParams'>) {
  const user = await requireRight('orders.write')
  const sp = await searchParams
  const one = (k: string) => {
    const v = sp[k]
    return ((Array.isArray(v) ? v[0] : v) ?? '').slice(0, 100)
  }
  const client = one('client')
  const product = one('product')
  const date = one('date')
  const time = one('time')
  const offerId = one('offer')
  const [catalog, managers, advertisers, contracts, found] = await Promise.all([
    orderCatalog(),
    managerOptions(),
    advertiserOptions(),
    contractOptions(),
    offerId ? offerToOrder(offerId) : null,
  ])
  const offer = found?.offer ?? null

  return (
    <>
      <PageHeader
        title={
          offer ? `Заказ по КП № ${offer.number}` : 'Новый рекламный заказ'
        }
        subtitle="Публикации, пакеты и услуги одного клиента — без обязательного медиаплана."
      >
        <Link
          href={offerId ? '/orders/offers' : '/orders/plans'}
          className={linkButton()}
        >
          {offerId ? 'К предложениям' : 'К заказам'}
        </Link>
      </PageHeader>
      {contracts.length === 0 ? (
        <EmptyState
          icon={ClipboardList}
          title="Для заказа нужен договор"
          description="Заведите клиента и договор с ним, затем вернитесь к заказу."
          action={
            <Link href="/advertisers/contracts" className={linkButton(true)}>
              К договорам
            </Link>
          }
        />
      ) : (
        <NewOrderPage
          // Другой человек или другая ссылка — форма с начала.
          key={JSON.stringify([user.id, client, product, date, time, offerId])}
          catalog={catalog}
          managers={managers}
          advertisers={placeable(advertisers, contracts)}
          contracts={contracts}
          currentUserId={user.id}
          client={client}
          product={product}
          date={date}
          time={time}
          offer={offer}
          offerRefusal={found?.refusal ?? ''}
        />
      )}
    </>
  )
}
