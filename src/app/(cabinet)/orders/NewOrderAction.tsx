import { NewOrderLink } from '@/components/orders/NewOrderLink'
import { requireUser } from '@/lib/auth'
import { can } from '@/lib/roles'

/** «Новый заказ» в заголовке раздела — тем, кто оформляет заказы. */
export async function NewOrderAction() {
  const user = await requireUser()
  return can(user, 'orders.write') ? <NewOrderLink primary /> : null
}
