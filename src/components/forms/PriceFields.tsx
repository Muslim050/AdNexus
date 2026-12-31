import { DatePicker } from '@/components/ui/DatePicker'
import { Field } from '@/components/ui/Field'
import { MoneyInput } from '@/components/ui/MoneyInput'
import { formatDay } from '@/lib/dates'
import { formatSum } from '@/lib/forms'
import { priceOn, type PriceRow } from '@/lib/pricing'

/** Новая цена с датой начала и история прежних — у формата и у пакета. */
export function PriceFields({
  prices,
  today,
  firstHint,
  errors,
}: {
  prices: PriceRow[]
  /** Сегодня по Ташкенту — для «Сейчас: …». */
  today: string
  /** Подсказка, пока цен ещё нет: за что цена. */
  firstHint: string
  errors?: Record<string, string>
}) {
  const current = priceOn(prices, today)
  const next = prices.find((p) => p.validFrom > today)
  const nextPrice = next && priceOn(prices, next.validFrom)
  const priceNow = [
    current !== null || !nextPrice
      ? `Сейчас: ${current === null ? 'не задана' : formatSum(current)}.`
      : '',
    next && nextPrice
      ? `С ${formatDay(next.validFrom)}: ${formatSum(nextPrice)}.`
      : '',
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <>
      <div className="grid gap-5 sm:grid-cols-2">
        <Field
          label={prices.length ? 'Новая цена, сум' : 'Цена, сум'}
          hint={
            prices.length ? `${priceNow} Пусто — прайс не меняется.` : firstHint
          }
          error={errors?.price}
        >
          <MoneyInput name="price" placeholder="" />
        </Field>
        <Field
          label="Действует с"
          hint="По дате публикации. Прежние цены останутся в истории."
          error={errors?.validFrom}
        >
          <DatePicker name="validFrom" clearable />
        </Field>
      </div>
      {prices.length > 0 && <PriceHistory prices={prices} />}
    </>
  )
}

/** Цены формата или пакета, новые сверху. Исправленная той же датой — зачёркнута. */
export function PriceHistory({ prices }: { prices: PriceRow[] }) {
  return (
    <ul className="divide-y divide-line rounded-xl border border-line text-sm">
      {prices.toReversed().map((p, i, list) => (
        <li
          key={i}
          className="flex flex-wrap items-baseline justify-between gap-x-4 px-3 py-2"
        >
          <span className="text-ink-muted tnum">
            с {formatDay(p.validFrom)}
          </span>
          {i > 0 && list[i - 1].validFrom === p.validFrom ? (
            <span className="text-ink-muted tnum">
              <s>{formatSum(p.price)}</s> · заменена
            </span>
          ) : (
            <span className="font-semibold text-ink tnum">
              {formatSum(p.price)}
            </span>
          )}
        </li>
      ))}
    </ul>
  )
}
