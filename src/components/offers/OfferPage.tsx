import { Logo } from '@/components/Logo'
import { DocTable, Party } from '@/components/documents/DocumentPage'
import { PrintButton } from '@/components/reports/PrintButton'
import { Badge, type BadgeTone } from '@/components/ui/Badge'
import type { OpenedOffer } from '@/lib/data/offers'
import { formatDay } from '@/lib/dates'
import { dayInTashkent } from '@/lib/documents'
import { formatSum } from '@/lib/forms'
import type { OfferState } from '@/lib/offers'

export const OFFER_STATE: Record<
  OfferState,
  { label: string; tone: BadgeTone }
> = {
  open: { label: 'Действует', tone: 'info' },
  accepted: { label: 'Принято', tone: 'success' },
  expired: { label: 'Срок вышел', tone: 'muted' },
  old: { label: 'Заменено', tone: 'muted' },
  void: { label: 'Аннулировано', tone: 'danger' },
}

const NOTICE: Record<OfferState, string> = {
  open: 'Предложение не бронирует даты: места закрепляет только заказ.',
  accepted: 'Предложение принято. Даты закрепляет заказ.',
  expired: 'Срок предложения вышел. Попросите у менеджера новое.',
  old: 'Предложение заменено новой версией. Попросите у менеджера свежую ссылку.',
  void: 'Предложение аннулировано и не действует.',
}

/** Коммерческое предложение; оно же уходит в PDF через печать. */
export function OfferPage({ offer: o }: { offer: OpenedOffer }) {
  const d = o.data
  return (
    <main className="min-h-dvh bg-paper px-4 py-6 [print-color-adjust:exact] sm:py-10 print:bg-white print:p-0">
      <div className="mx-auto max-w-[900px] space-y-6 rounded-xl border border-line bg-surface p-5 text-sm text-ink sm:p-8 print:max-w-none print:border-0 print:p-0">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Logo />
          <PrintButton />
        </div>
        <header className="space-y-2">
          <h1 className="font-display text-2xl font-bold sm:text-3xl">
            Коммерческое предложение № {o.number} от{' '}
            {formatDay(dayInTashkent(d.takenAt))}
          </h1>
          <p className="text-ink-soft [overflow-wrap:anywhere]">
            Для {d.client}
            {d.campaign && `, кампания «${d.campaign}»`}
            {o.version > 1 && `, версия ${o.version}`}
          </p>
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-ink-soft">
            <Badge tone={OFFER_STATE[o.state].tone}>
              {OFFER_STATE[o.state].label}
            </Badge>
            {NOTICE[o.state]}
          </p>
        </header>
        <DocTable rows={d.rows} />
        <section className="ml-auto max-w-sm break-inside-avoid space-y-1 text-right">
          <p className="font-display text-lg font-bold tnum">
            Итого: {formatSum(d.total)}
          </p>
          {d.seller.vatNote && (
            <p className="text-ink-soft">{d.seller.vatNote}</p>
          )}
          <p className="text-ink-soft">
            Цены на размещение с {formatDay(d.start)}
          </p>
          <p className="font-semibold">
            Действует до {formatDay(o.validUntil)} включительно
          </p>
        </section>
        {d.note && (
          <p className="whitespace-pre-line border-l-2 border-indigo-500 pl-3 text-ink-soft [overflow-wrap:anywhere]">
            {d.note}
          </p>
        )}
        <section className="break-inside-avoid border-t border-line pt-5">
          <Party label="Исполнитель" party={d.seller} />
          {d.seller.signer && (
            <p className="mt-1 text-ink-soft">{d.seller.signer}</p>
          )}
        </section>
      </div>
    </main>
  )
}
