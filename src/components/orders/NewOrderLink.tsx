import Link from 'next/link'
import { Plus } from 'lucide-react'
import { linkButton } from '@/components/errors/ErrorScreen'
import { cn } from '@/lib/cn'

/** Кнопка «Новый заказ» — ссылка на страницу заказа. */
export function NewOrderLink({ primary }: { primary?: boolean }) {
  return (
    <Link href="/orders/new" className={cn(linkButton(primary), 'h-[42px]')}>
      <Plus size={17} aria-hidden="true" />
      Новый заказ
    </Link>
  )
}

/** Кнопка в карточке клиента или продукта: новый заказ с ним. */
export function OrderLink({
  href,
  label,
  onClick,
  children,
}: {
  href: string
  /** Для экранного диктора: о ком или о чём заказ. */
  label: string
  onClick?: () => void
  children: string
}) {
  return (
    <Link
      href={href}
      aria-label={label}
      onClick={onClick}
      className={cn(linkButton(), 'h-9 shrink-0 px-3.5 text-[13px]')}
    >
      {children}
    </Link>
  )
}
