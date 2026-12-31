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
