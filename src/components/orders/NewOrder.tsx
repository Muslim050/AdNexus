'use client'

import { ClipboardList } from 'lucide-react'
import { createOrder } from '@/app/actions/orders'
import { CreateDrawer } from '@/components/forms/CreateDrawer'
import { OrderFields, type OrderFieldsProps } from './OrderFields'

/** Кнопка «Новый заказ» и широкая панель с формой — для сотрудников. */
export function NewOrder(props: Omit<OrderFieldsProps, 'state'>) {
  return (
    <CreateDrawer
      label="Новый заказ"
      title="Новый заказ"
      description="Публикации, пакеты и услуги одного клиента. Сохраняется целиком: если занят хоть один слот, не запишется ничего."
      icon={ClipboardList}
      action={createOrder}
      submitLabel="Оформить заказ"
      panel="xl"
      variant="secondary"
      className="h-[42px]"
      disabled={props.contracts.length === 0}
      disabledHint="Для заказа нужен договор"
    >
      {(state) => <OrderFields state={state} {...props} />}
    </CreateDrawer>
  )
}
