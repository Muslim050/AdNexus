'use client'

import { useRef, useState } from 'react'
import { ClipboardList } from 'lucide-react'
import { addOrderItem } from '@/app/actions/orders'
import type {
  AdvertiserChoice,
  ContractChoice,
} from '@/components/calendar/BookingFields'
import { CreateDrawer } from '@/components/forms/CreateDrawer'
import { OverReason } from '@/components/forms/OverReason'
import { Field, Textarea } from '@/components/ui/Field'
import { FormError } from '@/components/ui/FormError'
import { contractsFor } from '@/lib/agencies'
import { CONTRACT_STATUS } from '@/lib/contracts'
import { formatPeriod } from '@/lib/dates'
import type { FormState } from '@/lib/forms'
import { orderTotal, type OrderCatalog } from '@/lib/orders'
import { OrderPositionRow } from './OrderPositionRow'
import {
  emptyPosition,
  newRequestKey,
  positionQuote,
  shownSlots,
  toRequest,
} from './orderForm'
import { useSlotChecks } from './useSlotChecks'

interface Props {
  orderId: string
  orderNumber: number
  /** Сколько позиций уже в заказе — новая встанет следующей. */
  count: number
  catalog: OrderCatalog
  brand: AdvertiserChoice | undefined
  contract: ContractChoice | undefined
}

/** Кнопка «Добавить позицию» и панель с той же строкой, что в новом заказе. */
export function AddPosition(props: Props) {
  return (
    <CreateDrawer
      label="Добавить позицию"
      title={`Новая позиция заказа № ${props.orderNumber}`}
      description="Сохраняется целиком: если занят хоть один слот, не запишется ничего."
      icon={ClipboardList}
      action={addOrderItem}
      submitLabel="Добавить в заказ"
      panel="xl"
      variant="secondary"
      size="sm"
    >
      {(state) => <PositionFields state={state} {...props} />}
    </CreateDrawer>
  )
}

function PositionFields({
  state: { errors },
  orderId,
  count,
  catalog,
  brand,
  contract,
}: Props & { state: FormState }) {
  // Один на открытую форму: по нему сервер узнаёт повтор отправки.
  const [requestKey] = useState(newRequestKey)
  const [position, setPosition] = useState(() => emptyPosition(0))
  // Поле причины то есть, то нет — смотря по датам: текст держим здесь.
  const [reason, setReason] = useState('')
  const lastKey = useRef(0)

  const discount = Number(contract?.discount ?? 0)
  const quote = positionQuote(position, catalog, discount)
  const { clock, late, outOfTerm } = useSlotChecks(
    shownSlots(position, catalog),
    contract,
  )

  // Связь с агентством закрыли или его отключили: сервер откажет — говорим заранее.
  const notLed =
    !!brand && !!contract && !contractsFor(brand.id, [contract]).length

  return (
    <>
      <input type="hidden" name="orderId" value={orderId} />
      <input type="hidden" name="requestKey" value={requestKey} />
      {/* Сервер считает сам и сверяет: не разошлось ли с тем, что видно. */}
      <input type="hidden" name="total" value={orderTotal([quote])} />
      <input
        type="hidden"
        name="positions"
        value={JSON.stringify([toRequest(position, catalog)])}
      />

      {(notLed || errors?.contractId) && (
        <div data-invalid tabIndex={-1} className="outline-none">
          <FormError>
            {errors?.contractId ??
              `Агентство ${contract?.agencyName ?? ''} сейчас не ведёт этот бренд: новую позицию по его договору не добавить.`}
          </FormError>
        </div>
      )}

      <ul>
        <OrderPositionRow
          index={count}
          position={position}
          positions={[position]}
          quote={quote}
          hasDiscount={discount > 0}
          catalog={catalog}
          errors={errors}
          now={clock}
          fileRequired={!!brand?.creativeRequired}
          brandId={brand?.id ?? ''}
          newKey={() => ++lastKey.current}
          onChange={setPosition}
        />
      </ul>
      {errors?.positions && (
        <div data-invalid tabIndex={-1} className="outline-none">
          <FormError>{errors.positions}</FormError>
        </div>
      )}

      {contract && (contract.status !== 'active' || outOfTerm) && (
        <p className="border-l-2 border-warning bg-warning/8 px-3 py-2 text-sm text-warning">
          {contract.status !== 'active'
            ? `Договор ${CONTRACT_STATUS[contract.status].label.toLowerCase()}.`
            : `Есть публикации вне срока договора: ${formatPeriod(contract.startDate, contract.endDate)}.`}
        </p>
      )}

      {(late || !!errors?.reason) && (
        <Field
          label="Почему позже дедлайна"
          required
          hint="Останется в истории каждой поздней публикации. Рекламодатель её не видит."
          error={errors?.reason}
        >
          <Textarea
            name="reason"
            rows={2}
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </Field>
      )}
      <OverReason error={errors?.overReason} />
    </>
  )
}
