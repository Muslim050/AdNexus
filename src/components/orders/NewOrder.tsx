'use client'

import { ClipboardList } from 'lucide-react'
import { createOrder } from '@/app/actions/orders'
import { CreateDrawer } from '@/components/forms/CreateDrawer'
import type { ButtonVariant } from '@/components/ui/Button'
import { OrderFields, type OrderFieldsProps } from './OrderFields'

/** Кнопка «Новый заказ» и широкая панель с формой — для сотрудников. */
export function NewOrder({
  variant = 'secondary',
  ...props
}: Omit<OrderFieldsProps, 'state'> & { variant?: ButtonVariant }) {
  const { offer } = props
  return (
    <CreateDrawer
      label={offer ? 'Оформить заказ' : 'Новый заказ'}
      title={offer ? `Заказ по КП № ${offer.number}` : 'Новый заказ'}
      description="Публикации, пакеты и услуги одного клиента. Сохраняется целиком: если занят хоть один слот, не запишется ничего."
      icon={ClipboardList}
      action={createOrder}
      submitLabel="Оформить заказ"
      panel="xl"
      size={offer && 'sm'}
      variant={offer ? 'primary' : variant}
      className={offer ? undefined : 'h-[42px]'}
      disabled={props.contracts.length === 0}
      disabledHint="Для заказа нужен договор"
    >
      {(state) => <OrderFields state={state} {...props} />}
    </CreateDrawer>
  )
}
