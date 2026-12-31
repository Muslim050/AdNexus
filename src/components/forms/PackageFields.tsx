'use client'

import { useEffect, useRef, useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Field, Input, Textarea } from '@/components/ui/Field'
import { FormError } from '@/components/ui/FormError'
import { MoneyInput } from '@/components/ui/MoneyInput'
import { SelectField } from '@/components/ui/SelectField'
import type { FormState } from '@/lib/forms'
import { MAX_PACKAGE_ITEMS } from '@/lib/packages'
import type { PriceRow } from '@/lib/pricing'
import { CheckRow } from './CheckRow'
import { PriceFields } from './PriceFields'

/** Позиция прайса, которую можно поставить в пакет. */
export interface PackageFormat {
  id: string
  name: string
  unit: string
  color: string
  isActive: boolean
}

export interface PackageInitial {
  id: string
  /** Версия пакета, с которой открыли форму. */
  version: string
  name: string
  description: string
  items: { formatId: string; quantity: number; note: string }[]
  prices: PriceRow[]
  isActive: boolean
}

interface Row {
  key: number
  formatId: string
  quantity: string
  note: string
}

/** Поля пакета — для создания и правки. */
export function PackageFields({
  state: { errors },
  initial,
  formats,
  today,
}: {
  state: FormState
  initial?: PackageInitial
  formats: PackageFormat[]
  /** Сегодня по Ташкенту — для «Сейчас: …» у цены. */
  today: string
}) {
  // Страница под формой обновляется, а введено всё поверх прежней версии.
  const [version] = useState(initial?.version)
  return (
    <>
      {initial && <input type="hidden" name="id" value={initial.id} />}
      {version && <input type="hidden" name="version" value={version} />}

      <Field label="Название" required error={errors?.name}>
        <Input name="name" defaultValue={initial?.name} maxLength={120} />
      </Field>

      <Field
        label="Описание"
        hint="Условия и уточнения для менеджеров."
        error={errors?.description}
      >
        <Textarea
          name="description"
          rows={3}
          maxLength={2000}
          defaultValue={initial?.description}
        />
      </Field>

      <Items errors={errors} initial={initial?.items} formats={formats} />

      <PriceFields
        prices={initial?.prices ?? []}
        today={today}
        firstHint="За весь пакет. Скидка договора на пакеты не действует."
        errors={errors}
      />

      {initial && (
        <CheckRow
          name="isActive"
          defaultChecked={initial.isActive}
          label="Доступен для заказа"
          hint="Отключённый пакет остаётся в справочнике, но в новый заказ его не добавить."
        />
      )}
    </>
  )
}

/** Состав: строки уходят на сервер одним скрытым полем, по порядку. */
function Items({
  errors,
  initial,
  formats,
}: {
  errors: FormState['errors']
  initial: PackageInitial['items'] | undefined
  formats: PackageFormat[]
}) {
  const [rows, setRows] = useState<Row[]>(() =>
    (initial ?? [{ formatId: '', quantity: 1, note: '' }]).map((r, key) => ({
      ...r,
      key,
      quantity: String(r.quantity),
    })),
  )
  const nextKey = useRef(rows.length)
  const errorOf = (key: number, field: string) =>
    errors?.[`items.${key}.${field}`]

  const list = useRef<HTMLUListElement>(null)
  const addButton = useRef<HTMLButtonElement>(null)
  // Строка, на список которой перейдёт фокус: новая или соседняя с убранной.
  const focusKey = useRef<number | 'add' | null>(null)
  useEffect(() => {
    const target = focusKey.current
    if (target === null) return
    focusKey.current = null
    if (target === 'add') addButton.current?.focus()
    else {
      list.current
        ?.querySelector<HTMLElement>(`[data-row="${target}"] button`)
        ?.focus()
    }
  }, [rows])

  const change = (key: number, patch: Partial<Row>) =>
    setRows((all) => all.map((r) => (r.key === key ? { ...r, ...patch } : r)))
  const add = () => {
    const key = nextKey.current++
    focusKey.current = key
    setRows([...rows, { key, formatId: '', quantity: '1', note: '' }])
  }
  const remove = (key: number) => {
    const at = rows.findIndex((r) => r.key === key)
    const rest = rows.filter((r) => r.key !== key)
    focusKey.current = rest[Math.min(at, rest.length - 1)]?.key ?? 'add'
    setRows(rest)
  }

  const stays = new Set(initial?.map((i) => i.formatId))
  const options = formats
    // Отключённую новую не добавить, а стоящую в пакете — можно оставить.
    .filter((f) => f.isActive || stays.has(f.id))
    .map((f) => ({
      value: f.id,
      label: f.name,
      hint: [f.unit, !f.isActive && 'отключён'].filter(Boolean).join(' · '),
      color: f.color,
    }))
  const unitOf = (id: string) => formats.find((f) => f.id === id)?.unit

  return (
    // min-w-0: иначе длинное название позиции распирает панель вбок.
    <fieldset className="min-w-0 space-y-3">
      <legend className="text-[11.5px] font-bold uppercase tracking-[0.06em] text-ink-soft">
        Состав <span className="text-danger">*</span>
      </legend>
      <input
        type="hidden"
        name="items"
        value={JSON.stringify(
          rows.map(({ key, formatId, quantity, note }) => ({
            row: key,
            formatId,
            quantity,
            note,
          })),
        )}
      />
      {rows.length > 0 && (
        <ul ref={list} className="space-y-3">
          {rows.map((r, i) => {
            const unit = unitOf(r.formatId)
            return (
              <li
                key={r.key}
                data-row={r.key}
                className="space-y-3 rounded-lg border border-line bg-paper/70 p-3"
              >
                <Field
                  label={`Позиция ${i + 1}`}
                  error={errorOf(r.key, 'formatId')}
                >
                  <SelectField
                    name={`format-${r.key}`}
                    value={r.formatId}
                    onChange={(formatId) => change(r.key, { formatId })}
                    options={options}
                    placeholder="Выберите позицию прайса"
                    emptyText="Сначала добавьте форматы"
                  />
                </Field>
                <div className="flex items-start gap-3">
                  <Field
                    label="Единиц"
                    hint={unit && `Единица: ${unit}`}
                    error={errorOf(r.key, 'quantity')}
                    className="w-28 shrink-0"
                  >
                    <MoneyInput
                      name={`quantity-${r.key}`}
                      decimals={0}
                      value={r.quantity}
                      onChange={(quantity) => change(r.key, { quantity })}
                    />
                  </Field>
                  <Field label="Пометка" className="min-w-0 flex-1">
                    <Input
                      name={`note-${r.key}`}
                      value={r.note}
                      onChange={(e) => change(r.key, { note: e.target.value })}
                      maxLength={100}
                      placeholder="Mobile, Desktop…"
                    />
                  </Field>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="mt-[23px] h-11 w-11 shrink-0"
                    aria-label={`Убрать позицию ${i + 1}`}
                    onClick={() => remove(r.key)}
                  >
                    <Trash2 size={17} />
                  </Button>
                </div>
              </li>
            )
          })}
        </ul>
      )}
      {errors?.items && (
        <div data-invalid tabIndex={-1} className="outline-none">
          <FormError>{errors.items}</FormError>
        </div>
      )}
      <Button
        ref={addButton}
        variant="secondary"
        size="sm"
        onClick={add}
        disabled={rows.length >= MAX_PACKAGE_ITEMS}
      >
        <Plus size={15} />
        Добавить позицию
      </Button>
    </fieldset>
  )
}
