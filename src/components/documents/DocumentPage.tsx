import { Logo } from '@/components/Logo'
import { PrintButton } from '@/components/reports/PrintButton'
import { Badge, type BadgeTone } from '@/components/ui/Badge'
import type { OpenedDocument } from '@/lib/data/documents'
import { formatDay } from '@/lib/dates'
import {
  dayInTashkent,
  type DocParty,
  type DocRow,
  type DocState,
} from '@/lib/documents'
import { formatSum } from '@/lib/forms'

export const DOC_STATE: Record<DocState, { label: string; tone: BadgeTone }> = {
  draft: { label: 'Проект', tone: 'info' },
  signed: { label: 'Подписан', tone: 'success' },
  old: { label: 'Заменён', tone: 'muted' },
  void: { label: 'Аннулирован', tone: 'danger' },
}

const NOTICE: Record<DocState, string> = {
  draft: 'Это проект документа. Без подписей сторон он не действует.',
  signed:
    'Документ подписан, подписанный экземпляр — у сторон. Здесь его текст.',
  old: 'Документ заменён новой версией. Попросите у менеджера свежую ссылку.',
  void: 'Документ аннулирован и не действует.',
}

/** Бланк счёта, акта и спецификации; он же уходит в PDF через печать. */
export function DocumentPage({ doc }: { doc: OpenedDocument }) {
  const { data: d, state } = doc
  return (
    <main className="min-h-dvh bg-paper px-4 py-6 [print-color-adjust:exact] sm:py-10 print:bg-white print:p-0">
      <div className="mx-auto max-w-[900px] space-y-6 rounded-xl border border-line bg-surface p-5 text-sm text-ink sm:p-8 print:max-w-none print:border-0 print:p-0">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Logo />
          <PrintButton />
        </div>
        <header className="space-y-2">
          <h1 className="font-display text-2xl font-bold sm:text-3xl">
            {doc.title}
            {doc.version > 1 && `, версия ${doc.version}`} от{' '}
            {formatDay(dayInTashkent(d.takenAt))}
          </h1>
          <p className="text-ink-soft [overflow-wrap:anywhere]">
            К договору № {d.contract.number}
            {d.contract.date && ` от ${formatDay(d.contract.date)}`}, заказ №{' '}
            {d.order}
          </p>
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-ink-soft">
            <Badge tone={DOC_STATE[state].tone}>{DOC_STATE[state].label}</Badge>
            {NOTICE[state]}
          </p>
        </header>

        <section className="grid gap-5 sm:grid-cols-2 print:grid-cols-2">
          <Party label="Исполнитель" party={d.seller} />
          <Party label="Заказчик" party={d.buyer} />
        </section>
        <p className="text-ink-soft [overflow-wrap:anywhere]">
          {[
            d.brand && `Бренд: ${d.brand}`,
            d.campaign && `Кампания: ${d.campaign}`,
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
        {doc.kind === 'act' && (
          <p>
            Исполнитель оказал, а Заказчик принял услуги
            {d.until && ` по ${formatDay(d.until)}`}:
          </p>
        )}

        <DocTable rows={d.rows} />

        <section className="ml-auto max-w-sm break-inside-avoid space-y-1 text-right">
          <p className="font-display text-lg font-bold tnum">
            Итого: {formatSum(d.total)}
          </p>
          {d.seller.vatNote && (
            <p className="text-ink-soft">{d.seller.vatNote}</p>
          )}
          {d.toPay !== undefined && (
            <p className="font-display text-lg font-bold tnum">
              К оплате: {formatSum(d.toPay)}
            </p>
          )}
          {d.payBy && (
            <p className="text-ink-soft">Оплатить до {formatDay(d.payBy)}</p>
          )}
        </section>
        {d.note && (
          <p className="whitespace-pre-line border-l-2 border-indigo-500 pl-3 text-ink-soft [overflow-wrap:anywhere]">
            {d.note}
          </p>
        )}

        <section className="grid break-inside-avoid gap-8 pt-6 sm:grid-cols-2 print:grid-cols-2">
          <Signature label="Исполнитель" name={d.seller.signer} />
          <Signature label="Заказчик" name="" />
        </section>
      </div>
    </main>
  )
}

/** Строки документа; на телефоне количество — под названием. */
export const DocTable = ({ rows }: { rows: DocRow[] }) => (
  <div className="overflow-x-auto">
    <table className="w-full border-collapse text-left [&_td]:border [&_td]:border-line [&_td]:px-2 [&_td]:py-2 sm:[&_td]:px-3 [&_td]:align-top [&_th]:border [&_th]:border-line [&_th]:px-3 [&_th]:py-2">
      <thead className="bg-paper text-xs text-ink-muted">
        <tr>
          <th scope="col">№</th>
          <th scope="col" className="w-full">
            Наименование
          </th>
          <th scope="col" className="hidden sm:table-cell print:table-cell">
            Количество
          </th>
          <th scope="col" className="text-right">
            Сумма
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i} className="break-inside-avoid">
            <td className="tnum">{i + 1}</td>
            <td className="[overflow-wrap:anywhere] sm:min-w-48">
              <p className="font-semibold">{r.name}</p>
              <p className="text-xs tnum sm:hidden print:hidden">
                {r.quantity}
              </p>
              {r.about.map((line, n) => (
                <p key={n} className="text-xs text-ink-muted">
                  {line}
                </p>
              ))}
            </td>
            <td className="hidden whitespace-nowrap tnum sm:table-cell print:table-cell">
              {r.quantity}
            </td>
            <td className="whitespace-nowrap text-right tnum">
              {r.amount === null ? 'в цене пакета' : formatSum(r.amount)}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  </div>
)

export const Party = ({ label, party }: { label: string; party: DocParty }) => (
  <div className="min-w-0 space-y-1 [overflow-wrap:anywhere]">
    <h2 className="text-xs text-ink-muted">{label}</h2>
    <p className="font-semibold">{party.name}</p>
    {party.requisites && (
      <p className="whitespace-pre-line text-ink-soft">{party.requisites}</p>
    )}
  </div>
)

const Signature = ({ label, name }: { label: string; name: string }) => (
  <div>
    <p className="text-xs text-ink-muted">{label}</p>
    <p className="mt-10 border-t border-ink pt-1 text-xs [overflow-wrap:anywhere]">
      {name || 'Подпись, имя'}
    </p>
  </div>
)
