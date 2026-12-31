import { NewOrder } from '@/components/orders/NewOrder'
import { placeable } from '@/lib/agencies'
import { requireUser } from '@/lib/auth'
import { advertiserOptions } from '@/lib/data/advertisers'
import { managerOptions } from '@/lib/data/bookings'
import { contractOptions } from '@/lib/data/contracts'
import { orderCatalog } from '@/lib/data/orderCatalog'
import { can } from '@/lib/roles'

/** «Новый заказ» в заголовке раздела — тем, кто оформляет заказы. */
export async function NewOrderAction() {
  const user = await requireUser()
  if (!can(user, 'orders.write')) return null
  const [catalog, managers, advertisers, contracts] = await Promise.all([
    orderCatalog(),
    managerOptions(),
    advertiserOptions(),
    contractOptions(),
  ])
  return (
    <NewOrder
      catalog={catalog}
      managers={managers}
      advertisers={placeable(advertisers, contracts)}
      contracts={contracts}
      currentUserId={user.id}
      variant="primary"
    />
  )
}
