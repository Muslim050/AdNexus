'use client'

import { useId, useState } from 'react'
import { DatePicker } from '@/components/ui/DatePicker'
import { Field, Input, Textarea } from '@/components/ui/Field'
import { MoneyInput } from '@/components/ui/MoneyInput'
import { MediaUpload } from '@/components/ui/MediaUpload'
import { SelectField } from '@/components/ui/SelectField'
import { formatDay } from '@/lib/dates'
import type { AttachedFile } from '@/lib/files'
import { FORMAT_KIND, type FormatKind } from '@/lib/formats'
import { formatSum, type FormState } from '@/lib/forms'
import { FORMAT_COLORS, textOn } from '@/lib/palette'
import { priceOn, type PriceRow } from '@/lib/pricing'

export interface FormatInitial {
  id: string
  name: string
  category: string
  channel: string | null
  kind: FormatKind
  unit: string
  slotsPerUnit: number
  minQuantity: number
  prices: PriceRow[]
  /** С бронями канал, вид и число выходов не меняются. */
  hasBookings: boolean
  color: string
  description: string
  includes: string
  impressions: number
  pricePerImpression: string
  media: AttachedFile[]
  isActive: boolean
}

/** Что уже есть в справочнике — подсказки и занятые цвета. */
export interface FormatLists {
  takenColors: string[]
  categories: string[]
  channels: string[]
  /** Сегодня по Ташкенту — для «Сейчас: …» у цены. */
  today: string
}

const toNumber = (v: string) =>
  Number(v.replace(/[\s ]/g, '').replace(',', '.')) || 0

/** Поля формата публикации — для создания и правки. */
export function FormatFields({
  state,
  initial,
  lists: { takenColors, categories, channels, today },
}: {
  state: FormState
  initial?: FormatInitial
  lists: FormatLists
}) {
  const { errors } = state
  const listId = useId()
  const [kind, setKind] = useState<FormatKind>(initial?.kind ?? 'slot')
  const locked = !!initial?.hasBookings
  const lockedHint = locked ? 'Не меняется: у формата есть брони.' : undefined
  const anyColorFree = FORMAT_COLORS.some((c) => !takenColors.includes(c.value))
  // Новому формату — первый свободный цвет, чтобы форматы различались.
  const defaultColor =
    initial?.color ??
    FORMAT_COLORS.find((c) => !takenColors.includes(c.value))?.value ??
    FORMAT_COLORS[0].value
  const [impressions, setImpressions] = useState(
    initial?.impressions ? String(initial.impressions) : '',
  )
  const [price, setPrice] = useState(
    initial && Number(initial.pricePerImpression)
      ? String(Number(initial.pricePerImpression))
      : '',
  )
  const total = toNumber(impressions) * toNumber(price)
  const current = priceOn(initial?.prices ?? [], today)
  const next = initial?.prices.find((p) => p.validFrom > today)
  const nextPrice = next && priceOn(initial?.prices ?? [], next.validFrom)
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
      {initial && <input type="hidden" name="id" value={initial.id} />}

      <Field
        label="Название"
        required
        hint="Например: Post Instagram uzb, Anons Tg uzb, PR maqola uzb."
        error={errors?.name}
      >
        <Input name="name" defaultValue={initial?.name} autoFocus={!initial} />
      </Field>

      <Field
        label="Что это"
        required
        hint={
          lockedHint ??
          (kind === 'service'
            ? 'В календаре и форме брони услуги нет.'
            : undefined)
        }
        error={errors?.kind}
      >
        {locked ? (
          <Fixed name="kind" value={kind} text={FORMAT_KIND[kind]} />
        ) : (
          <SelectField
            name="kind"
            value={kind}
            onChange={(v) => setKind(v === 'service' ? 'service' : 'slot')}
            options={Object.entries(FORMAT_KIND).map(([value, label]) => ({
              value,
              label,
            }))}
          />
        )}
      </Field>

      <div className="grid gap-5 sm:grid-cols-2">
        <Field
          label="Раздел прайса"
          hint="Например: Сайт, Telegram, Производство."
          error={errors?.category}
        >
          <Input
            name="category"
            defaultValue={initial?.category}
            maxLength={60}
            list={`${listId}-categories`}
          />
        </Field>
        {kind === 'slot' && (
          <Field
            label="Канал"
            hint={
              lockedHint ??
              'В одну минуту в канале выходит одна публикация. Пусто — можно одновременно.'
            }
            error={errors?.channel}
          >
            {locked ? (
              <Fixed
                name="channel"
                value={initial.channel ?? ''}
                text={initial.channel ?? 'Без канала'}
              />
            ) : (
              <Input
                name="channel"
                defaultValue={initial?.channel ?? ''}
                maxLength={60}
                list={`${listId}-channels`}
              />
            )}
          </Field>
        )}
      </div>
      <datalist id={`${listId}-categories`}>
        {categories.map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>
      <datalist id={`${listId}-channels`}>
        {channels.map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>

      <Field label="Описание" error={errors?.description}>
        <Textarea
          name="description"
          rows={3}
          defaultValue={initial?.description}
          placeholder="Коротко: где и как выходит публикация"
        />
      </Field>

      <Field
        label="Что входит"
        hint="По пункту на строку: пост, сторис, ссылка в шапке…"
        error={errors?.includes}
      >
        <Textarea
          name="includes"
          rows={4}
          defaultValue={initial?.includes}
          placeholder={'Пост в ленте\nСторис 24 часа\nСсылка в шапке'}
        />
      </Field>

      <div className="grid gap-5 sm:grid-cols-3">
        <Field
          label="Единица"
          hint="1 пост, 10 выходов, 1000 CPM."
          error={errors?.unit}
        >
          <Input name="unit" defaultValue={initial?.unit} maxLength={60} />
        </Field>
        {kind === 'slot' && (
          <Field
            label="Выходов в единице"
            hint={
              lockedHint ?? 'Больше одного — серия, одним слотом не продать.'
            }
            error={errors?.slotsPerUnit}
          >
            {locked ? (
              <Fixed
                name="slotsPerUnit"
                value={String(initial.slotsPerUnit)}
                text={String(initial.slotsPerUnit)}
              />
            ) : (
              <MoneyInput
                name="slotsPerUnit"
                decimals={0}
                defaultValue={String(initial?.slotsPerUnit ?? 1)}
              />
            )}
          </Field>
        )}
        <Field
          label="Минимум единиц"
          hint="Меньше отдельно не продаём."
          error={errors?.minQuantity}
        >
          <MoneyInput
            name="minQuantity"
            decimals={0}
            defaultValue={String(initial?.minQuantity ?? 1)}
          />
        </Field>
      </div>

      <div className="grid gap-5 sm:grid-cols-2">
        <Field
          label={initial?.prices.length ? 'Новая цена, сум' : 'Цена, сум'}
          hint={
            initial?.prices.length
              ? `${priceNow} Пусто — прайс не меняется.`
              : 'За единицу, до скидки по договору.'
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
      {!!initial?.prices.length && <PriceHistory prices={initial.prices} />}

      <div className="grid gap-5 sm:grid-cols-2">
        <Field label="Сумма показов" error={errors?.impressions}>
          <MoneyInput
            name="impressions"
            decimals={0}
            value={impressions}
            onChange={setImpressions}
            invalid={!!errors?.impressions}
          />
        </Field>
        <Field
          label="Стоимость одного показа, сум"
          error={errors?.pricePerImpression}
        >
          <MoneyInput
            name="pricePerImpression"
            value={price}
            onChange={setPrice}
            invalid={!!errors?.pricePerImpression}
          />
        </Field>
      </div>
      <div className="flex items-center justify-between gap-4 border border-line bg-paper/70 px-4 py-3">
        <span>
          <span className="eyebrow block text-ink-muted">
            Стоимость по показам
          </span>
          <span className="text-xs text-ink-muted">
            Берётся, пока на дату публикации нет цены
          </span>
        </span>
        <span className="shrink-0 font-display text-lg font-bold text-ink tnum">
          {total ? formatSum(total) : '—'}
        </span>
      </div>

      <fieldset className="space-y-2">
        <legend className="text-[11.5px] font-bold uppercase tracking-[0.06em] text-ink-soft">
          Цвет в календаре <span className="text-danger">*</span>
        </legend>
        <div className="grid grid-cols-5 gap-2">
          {FORMAT_COLORS.map((c) => (
            <label
              key={c.value}
              title={c.label}
              className="block cursor-pointer"
            >
              <input
                type="radio"
                name="color"
                value={c.value}
                defaultChecked={c.value === defaultColor}
                className="peer sr-only"
              />
              <span
                className="flex h-10 items-center justify-center text-[11px] font-semibold ring-offset-2 transition-shadow peer-checked:ring-2 peer-checked:ring-ink peer-focus-visible:ring-2 peer-focus-visible:ring-indigo-500"
                style={{ background: c.value, color: textOn(c.value) }}
              >
                {anyColorFree &&
                c.value !== initial?.color &&
                takenColors.includes(c.value)
                  ? 'занят'
                  : ''}
              </span>
            </label>
          ))}
        </div>
        {errors?.color && <p className="text-xs text-danger">{errors.color}</p>}
      </fieldset>

      <Field
        group
        label="Превью: фото и видео"
        hint="До 10 файлов. Первый — обложка в справочнике."
      >
        <MediaUpload
          name="media"
          folder="formats"
          defaultValue={initial?.media ?? []}
        />
      </Field>

      {initial && (
        <label className="flex cursor-pointer items-start gap-3 border border-line px-4 py-3">
          <input
            type="checkbox"
            name="isActive"
            defaultChecked={initial.isActive}
            className="mt-0.5 h-4 w-4 accent-[var(--color-indigo-500)]"
          />
          <span>
            <span className="block text-sm font-semibold text-ink">
              Доступен для бронирования
            </span>
            <span className="block text-xs text-ink-muted">
              Отключённый формат не выбрать в новой брони; старые брони на нём
              остаются.
            </span>
          </span>
        </label>
      )}
    </>
  )
}

/** Значение, которое уже не поменять: в форму уходит прежним. */
function Fixed({
  name,
  value,
  text,
}: {
  name: string
  value: string
  text: string
}) {
  return (
    <>
      <input type="hidden" name={name} value={value} />
      <p className="flex min-h-11 items-center border border-line bg-paper/70 px-3.5 py-2 text-sm font-semibold text-ink">
        {text}
      </p>
    </>
  )
}

/** Цены формата, новые сверху. Исправленная той же датой — зачёркнута. */
export function PriceHistory({ prices }: { prices: PriceRow[] }) {
  return (
    <ul className="divide-y divide-line border border-line text-sm">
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
