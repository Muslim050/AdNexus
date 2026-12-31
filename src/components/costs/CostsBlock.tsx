'use client'

import { useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import Link from 'next/link'
import { Receipt } from 'lucide-react'
import { deleteCost, setCostApproved } from '@/app/actions/costs'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { useConfirm } from '@/components/ui/Confirm'
import { FileLink } from '@/components/ui/FileDrop'
import { useToast } from '@/components/ui/Toast'
import { COST_CATEGORIES, costResult, isCostCategory } from '@/lib/costs'
import type { CostRow } from '@/lib/data/costs'
import { formatDay } from '@/lib/dates'
import { formatSum, type FormState } from '@/lib/forms'
import { can, type Role } from '@/lib/roles'
import { safeAction } from '@/lib/safeAction'
import { CostForm } from './CostForm'

/** «Затраты» заказа или договора: записи и начислено минус затраты. */
export function CostsBlock({
  costs,
  orders,
  adding,
  role,
}: {
  costs: CostRow[]
  /** Заказы, к которым относятся затраты, и сколько по ним начислено. */
  orders: { id: string; total: number }[]
  /** Заказ, в который вносят; без него — только список (страница договора). */
  adding?: { orderId: string; items: { id: string; name: string }[] }
  role: Role
}) {
  const [open, setOpen] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const addButton = useRef<HTMLButtonElement>(null)
  const canAdd = !!adding && can({ role }, 'costs.write')
  const money = costResult(orders, costs)
  const close = () => {
    flushSync(() => setOpen(false))
    addButton.current?.focus()
  }

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2
          ref={heading}
          tabIndex={-1}
          className="font-display text-lg font-bold text-ink outline-none"
        >
          Затраты{costs.length > 0 && `: ${costs.length}`}
        </h2>
        {canAdd && !open && (
          <Button
            ref={addButton}
            size="sm"
            variant="secondary"
            onClick={() => setOpen(true)}
          >
            <Receipt size={15} />
            Внести затрату
          </Button>
        )}
      </div>
      {canAdd && open && <CostForm {...adding} onDone={close} />}
      {money ? (
        <>
          <div className="border-l-2 border-info bg-info/8 px-3 py-2 text-sm text-ink-soft">
            <p>
              Начислено минус затраты:{' '}
              <b className="text-ink tnum">{formatSum(money.result)}</b>
            </p>
            <p className="text-xs tnum">
              {[
                `начислено ${formatSum(money.charged)}`,
                `затраты ${formatSum(money.spent)}`,
                money.pending > 0 &&
                  `из них не подтверждены ${formatSum(money.pending)}`,
                money.unknown > 0 &&
                  `заказов без внесённых затрат: ${money.unknown}, в расчёт не вошли`,
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          </div>
          <ul className="divide-y divide-line rounded-xl border border-line bg-surface">
            {costs.map((c) => (
              <Cost
                key={c.id}
                cost={c}
                withOrder={!adding}
                role={role}
                onDeleted={() => heading.current?.focus()}
              />
            ))}
          </ul>
        </>
      ) : (
        <p className="bg-hatch px-4 py-5 text-center text-sm text-ink-muted">
          Затраты не внесены
        </p>
      )}
    </section>
  )
}

function Cost({
  cost: c,
  withOrder,
  role,
  onDeleted,
}: {
  cost: CostRow
  withOrder: boolean
  role: Role
  /** Строка исчезает — фокус переводит список. */
  onDeleted: () => void
}) {
  const toast = useToast()
  const confirm = useConfirm()
  const [pending, setPending] = useState(false)
  const approved = c.approvedAt !== null
  const canApprove = can({ role }, 'costs.approve')
  const label = isCostCategory(c.category)
    ? COST_CATEGORIES[c.category]
    : c.category

  const run = async (action: () => Promise<FormState>, failed: string) => {
    setPending(true)
    const result = await safeAction(action(), failed)
    setPending(false)
    if (result.ok) toast.success(result.message ?? 'Готово')
    else toast.error(result.error ?? failed)
    return !!result.ok
  }
  const remove = async () => {
    const sure = await confirm({
      title: 'Удалить затрату?',
      description: `${label}, ${formatSum(c.amount)}`,
      body: 'Запись и её документ удалятся. Вернуть нельзя.',
      confirmText: 'Удалить',
    })
    if (
      sure &&
      (await run(
        () => deleteCost(c.id),
        'Не удалось удалить затрату. Попробуйте ещё раз.',
      ))
    ) {
      onDeleted()
    }
  }

  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 text-sm">
      <div className="min-w-0 flex-1 basis-60 space-y-1">
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 font-semibold text-ink tnum">
          {formatSum(c.amount)}
          <Badge tone={approved ? 'success' : 'warning'}>
            {approved ? 'Подтверждена' : 'Не подтверждена'}
          </Badge>
        </p>
        <p className="text-xs text-ink-muted [overflow-wrap:anywhere]">
          {[
            label,
            formatDay(c.spentOn),
            c.itemName ? `позиция «${c.itemName}»` : 'весь заказ',
            c.supplier,
            c.basis,
            `внёс(ла) ${c.createdBy}`,
            approved && `подтвердил(а) ${c.approvedBy}`,
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
        {withOrder && (
          <Link
            href={`/orders/plans/${c.orderId}`}
            className="inline-block text-xs font-semibold text-indigo-600 underline-offset-2 hover:underline focus-ring"
          >
            Заказ № {c.orderNumber}
          </Link>
        )}
        {c.file && <FileLink file={c.file} />}
      </div>
      {canApprove && (
        // Одна кнопка на оба состояния: фокус остаётся на месте.
        <Button
          size="sm"
          variant="secondary"
          onClick={() =>
            run(
              () => setCostApproved(c.id, !approved),
              'Не удалось сохранить. Попробуйте ещё раз.',
            )
          }
          disabled={pending}
        >
          {approved ? 'Снять подтверждение' : 'Подтвердить'}
        </Button>
      )}
      {can({ role }, 'costs.write') && (canApprove || !approved) && (
        <Button size="sm" variant="ghost" onClick={remove} disabled={pending}>
          Удалить
        </Button>
      )}
    </li>
  )
}
