'use client'

import { useRef, useTransition } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { ClipboardList } from 'lucide-react'
import { linkButton } from '@/components/errors/ErrorScreen'
import { Pager } from '@/components/orders/Pager'
import { ReportsBlock } from '@/components/reports/ReportsBlock'
import { Badge } from '@/components/ui/Badge'
import { useConfirm } from '@/components/ui/Confirm'
import { EmptyState } from '@/components/ui/EmptyState'
import { SelectField } from '@/components/ui/SelectField'
import { cn } from '@/lib/cn'
import type { ReportRow } from '@/lib/data/clientReports'
import type { Delivery, DeliveryOption } from '@/lib/data/deliveries'
import { draftWithin } from '@/lib/draft'
import { formatSum } from '@/lib/forms'
import { can, grantOf, type Role } from '@/lib/roles'
import { useLeaveGuard } from '@/lib/useLeaveGuard'
import { useNow } from '@/lib/useNow'
import { ObligationCard } from './ObligationCard'

const UNSAVED = 'Введённое в карточках не сохранено и пропадёт.'

interface Props {
  options: DeliveryOption[]
  /** Что просили открыть; null — такого заказа нет. */
  delivery: Delivery | null
  pageSize: number
  /** null — у одиночных броней и у тех, кому отчёты не видны. */
  reports: ReportRow[] | null
  role: Role
}

/** «Размещения»: заказ, его обязательства и отчёт клиенту. */
export function DeliveryView({
  options,
  delivery: d,
  pageSize,
  reports,
  role,
}: Props) {
  const router = useRouter()
  const pathname = usePathname()
  const confirm = useConfirm()
  const now = useNow()
  const cards = useRef<HTMLDivElement>(null)
  const picker = useRef<HTMLDivElement>(null)
  const [pending, start] = useTransition()
  useLeaveGuard(cards, { off: false, body: UNSAVED })

  const go = async (key: string, page = 1) => {
    if (
      draftWithin(cards.current) &&
      !(await confirm({
        title: 'Уйти без сохранения?',
        body: UNSAVED,
        confirmText: 'Уйти',
      }))
    ) {
      return false
    }
    const params = new URLSearchParams({ order: key })
    if (page > 1) params.set('page', String(page))
    start(() => router.push(`${pathname}?${params}`, { scroll: page > 1 }))
    return true
  }

  const choose = async (key: string) => {
    if (await go(key)) return
    // Пункт списка, с которого спросили, уже исчез: фокус — на сам список.
    requestAnimationFrame(() =>
      picker.current?.querySelector<HTMLElement>('button')?.focus(),
    )
  }

  if (!options.length && !d) {
    return (
      <EmptyState
        icon={ClipboardList}
        title="Размещений пока нет"
        description="Здесь появятся заказы и брони: материал, согласование и факт выхода."
      />
    )
  }

  // Старый заказ открыт по ссылке, а в списке его уже нет.
  const listed =
    !d || options.some((o) => o.key === d.key) ? options : [d, ...options]
  // Отчёт по броням без заказа собирают в договоре.
  const contracts = d?.single
    ? [
        ...new Map(
          d.obligations.flatMap((o) =>
            o.kind === 'slot' && o.slot.contractId
              ? [[o.slot.contractId, o.slot.contractNumber] as const]
              : [],
          ),
        ),
      ]
    : []

  return (
    <div
      className={cn('space-y-5 transition-opacity', pending && 'opacity-60')}
    >
      <section className="grid gap-4 rounded-xl border border-line bg-surface p-4 sm:p-5 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-end">
        <div ref={picker} className="min-w-0">
          <p className="mb-1.5 text-[13px] font-semibold text-ink">
            Выбранный заказ
          </p>
          <SelectField
            name="order"
            label="Выбранный заказ"
            value={d?.key ?? ''}
            placeholder="Выберите заказ"
            onChange={(key) => key && key !== d?.key && choose(key)}
            options={listed.map((o) => ({
              value: o.key,
              label: o.label,
              hint: o.waiting
                ? `ждут факта: ${o.waiting}`
                : `исполнено ${o.done} из ${o.total}`,
            }))}
          />
        </div>
        {d && (
          <div className="flex flex-wrap items-center gap-2 lg:min-h-11">
            <Badge tone={d.done === d.total ? 'success' : 'info'}>
              Исполнено {d.done} из {d.total}
            </Badge>
            {d.money && (
              <Badge
                tone={d.money.paid >= d.money.total ? 'success' : 'warning'}
              >
                Оплачено {formatSum(d.money.paid)} из {formatSum(d.money.total)}
              </Badge>
            )}
            {d.orderId && (
              <Link
                href={`/orders/plans/${d.orderId}`}
                className="text-[13px] font-semibold text-indigo-600 underline-offset-2 hover:underline focus-ring"
              >
                Карточка заказа
              </Link>
            )}
          </div>
        )}
      </section>

      {d ? (
        <>
          {/* Другой заказ или страница — карточки заново. */}
          <div key={`${d.key}-${d.page}`} ref={cards} className="space-y-5">
            {d.obligations.map((o) => (
              <ObligationCard
                key={o.kind === 'slot' ? o.slot.id : o.service.id}
                obligation={o}
                total={d.total}
                orderVisible={d.orderId !== null}
                role={role}
                now={now}
              />
            ))}
          </div>
          <Pager
            page={d.page}
            pageSize={pageSize}
            total={d.total}
            onPage={(page) => go(d.key, page)}
          />
          {d.orderId && reports && (
            <ReportsBlock
              key={d.orderId}
              target={{ orderId: d.orderId }}
              agencyName={d.money?.agencyName}
              reports={reports}
              canEdit={can({ role }, 'reports.write')}
              createLabel="Сформировать отчёт"
            />
          )}
          {!d.single &&
            !d.orderId &&
            grantOf(role, 'reports.preview') === 'all' && (
              <Link
                href={`/reports?${new URLSearchParams({ order: d.key })}`}
                className={linkButton(true)}
              >
                Сформировать отчёт
              </Link>
            )}
          {contracts.length > 0 && can({ role }, 'reports.read') && (
            <p className="flex flex-wrap gap-x-3 gap-y-1 text-sm text-ink-soft">
              Отчёт по броням без заказа формируют в договоре:
              {contracts.map(([id, number]) => (
                <Link
                  key={id}
                  href={`/orders/finance/${id}`}
                  className="font-semibold text-indigo-600 underline-offset-2 hover:underline focus-ring"
                >
                  № {number}
                </Link>
              ))}
            </p>
          )}
        </>
      ) : (
        <EmptyState
          icon={ClipboardList}
          title="Заказ не найден"
          description="Возможно, его отменили или ссылка неверная. Выберите другой в списке."
        />
      )}
    </div>
  )
}
