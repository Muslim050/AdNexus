import type { Right } from '@/lib/roles'

export const ORDERS_TABS: { href: string; label: string; right?: Right }[] = [
  { href: '/orders/plans', label: 'Заказы' },
  { href: '/orders', label: 'Публикации' },
  { href: '/orders/offers', label: 'КП', right: 'offers.read' },
]
