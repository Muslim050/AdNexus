'use client'

import { useState } from 'react'
import Link from 'next/link'
import { FileChartColumn } from 'lucide-react'
import { linkButton } from '@/components/errors/ErrorScreen'
import { EmptyState } from '@/components/ui/EmptyState'
import { SelectField } from '@/components/ui/SelectField'
import { SwitchRow } from '@/components/ui/Switch'
import { cn } from '@/lib/cn'
import { MAX_REPORT_ROWS, hideMoney } from '@/lib/clientReport'
import type { Preview, ReportOrder } from '@/lib/data/clientReports'
import { formatDay } from '@/lib/dates'
import { fileHref } from '@/lib/files'
import { ReportSheet } from './ClientReport'
import { PrintButton } from './PrintButton'
import { useReportsNav } from './ReportsNav'

interface Props {
  options: ReportOrder[]
  /** null — заказов нет или просили тот, которого нет. */
  order: ReportOrder | null
  preview: Preview | null
  /** Видит суммы и карточку заказа. */
  deals: boolean
  /** Вправе оформить заказ. */
  canOrder: boolean
}

/** Отчёт по заказу, каким его увидит клиент: посмотреть и напечатать. */
export function ReportPreview({
  options,
  order,
  preview,
  deals,
  canOrder,
}: Props) {
  const { pending, go } = useReportsNav()
  const [withMoney, setWithMoney] = useState(false)

  if (!options.length) {
    return (
      <EmptyState
        icon={FileChartColumn}
        title="Заказов пока нет"
        description="Когда появится заказ, здесь можно будет посмотреть и напечатать отчёт по нему."
        action={
          canOrder && (
            <Link href="/orders/new" className={linkButton(true)}>
              Новый заказ
            </Link>
          )
        }
      />
    )
  }

  // Старый заказ открыт по ссылке, а в списке его уже нет.
  const listed =
    !order || options.some((o) => o.id === order.id)
      ? options
      : [order, ...options]
  const data = preview?.state === 'ready' ? preview.data : null

  return (
    <div className="space-y-5">
      <section className="space-y-4 rounded-xl border border-line bg-surface p-4 sm:p-5 print:hidden">
        <div className="min-w-0">
          <p className="mb-1.5 text-[13px] font-semibold text-ink">Заказ</p>
          <SelectField
            name="order"
            label="Заказ отчёта"
            value={order?.id ?? ''}
            placeholder="Выберите заказ"
            onChange={(id) =>
              id && id !== order?.id && go({ order: id }, 'push')
            }
            options={listed.map((o) => ({
              value: o.id,
              ...(o.number === null
                ? {
                    label: [
                      o.brand,
                      o.campaign,
                      o.from && `с ${formatDay(o.from)}`,
                    ]
                      .filter(Boolean)
                      .join(' · '),
                  }
                : { label: `№ ${o.number} · ${o.brand}`, hint: o.campaign }),
            }))}
          />
        </div>
        {order && (
          <>
            {data && deals && (
              <SwitchRow
                name="withMoney"
                label="Показывать стоимость"
                hint={
                  data.agency &&
                  `Это условия агентства ${data.agency}: бренду отчёт с суммами не отправляйте.`
                }
                checked={withMoney}
                onChange={setWithMoney}
              />
            )}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              {data && (
                // Пока грузится другой заказ, на экране ещё прежний.
                <PrintButton
                  key={order.id}
                  label="Печать / PDF"
                  disabled={pending}
                />
              )}
              {deals && (
                <Link
                  href={`/orders/plans/${order.id}`}
                  className="text-[13px] font-semibold text-indigo-600 underline-offset-2 hover:underline focus-ring"
                >
                  Карточка заказа
                </Link>
              )}
            </div>
          </>
        )}
      </section>
      <div
        aria-busy={pending}
        className={cn('transition-opacity', pending && 'opacity-60')}
      >
        {data ? (
          <ReportSheet
            data={withMoney ? data : hideMoney(data)}
            version={null}
            shotHref={(shot) => fileHref(shot)}
          />
        ) : (
          <EmptyState icon={FileChartColumn} {...refusal(preview)} />
        )}
      </div>
    </div>
  )
}

function refusal(preview: Preview | null) {
  if (preview?.state === 'long') {
    return {
      title: 'Отчёт слишком длинный',
      description: `В заказе ${preview.rows} строк, а в отчёт помещается ${MAX_REPORT_ROWS}. Сделайте отчёт по договору за период.`,
    }
  }
  return preview
    ? {
        title: 'Показывать пока нечего',
        description: 'В заказе нет публикаций и услуг.',
      }
    : {
        title: 'Заказ не найден',
        description: 'Его отменили или ведёт другой менеджер. Выберите другой.',
      }
}
