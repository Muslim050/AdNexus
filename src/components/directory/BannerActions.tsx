'use client'

import { useRef, useState } from 'react'
import { CalendarRange, PanelsTopLeft, Pencil } from 'lucide-react'
import {
  createPool,
  removeCapacity,
  saveCapacity,
  updatePool,
} from '@/app/actions/banners'
import { CheckRow } from '@/components/forms/CheckRow'
import { CreateDrawer, FormDrawer } from '@/components/forms/CreateDrawer'
import { Button } from '@/components/ui/Button'
import { useConfirm } from '@/components/ui/Confirm'
import { DatePicker } from '@/components/ui/DatePicker'
import { Field, Input, Textarea } from '@/components/ui/Field'
import { MoneyInput } from '@/components/ui/MoneyInput'
import { SelectField } from '@/components/ui/SelectField'
import { useToast } from '@/components/ui/Toast'
import {
  BANNER_DEVICES,
  DEVICE,
  MEASURE,
  periodsText,
  poolName,
  poolTotals,
  soldWithoutCapacity,
} from '@/lib/banners'
import type { BannerFormat, PoolRow } from '@/lib/data/banners'
import { formatDay, formatPeriod } from '@/lib/dates'
import type { FormState } from '@/lib/forms'
import { safeAction } from '@/lib/safeAction'
import { addDays, addMonths } from '@/lib/week'

type Capacity = PoolRow['capacity'][number]

/* --------------------------------- место --------------------------------- */

export function NewPool({ formats }: { formats: BannerFormat[] }) {
  return (
    <CreateDrawer
      label="Добавить место"
      title="Новое место"
      description="Место на сайте и устройство: у каждого своя ёмкость."
      icon={PanelsTopLeft}
      action={createPool}
      submitLabel="Добавить место"
    >
      {({ errors }) => <PoolFields formats={formats} errors={errors} />}
    </CreateDrawer>
  )
}

export function EditPool({
  pool,
  formats,
}: {
  pool: PoolRow
  formats: BannerFormat[]
}) {
  const [open, setOpen] = useState(false)
  const [round, setRound] = useState(0)
  return (
    <>
      <Button
        size="sm"
        variant="secondary"
        aria-label={`Изменить место ${poolName(pool)}`}
        onClick={() => {
          setRound((r) => r + 1)
          setOpen(true)
        }}
      >
        <Pencil size={14} />
        Изменить
      </Button>
      <FormDrawer
        open={open}
        onClose={() => setOpen(false)}
        round={round}
        title="Изменить место"
        description={poolName(pool)}
        icon={Pencil}
        action={updatePool}
        submitLabel="Сохранить"
      >
        {({ errors }) => (
          <PoolFields pool={pool} formats={formats} errors={errors} />
        )}
      </FormDrawer>
    </>
  )
}

function PoolFields({
  pool,
  formats,
  errors,
}: {
  pool?: PoolRow
  formats: BannerFormat[]
  errors: FormState['errors']
}) {
  const stays = (id: string) => !!pool?.formatIds.includes(id)
  // Отключённый новому месту не предложить, а стоящий — можно оставить.
  const offered = formats.filter((f) => f.isActive || stays(f.id))
  return (
    <>
      {pool && <input type="hidden" name="id" value={pool.id} />}
      <Field
        label="Место на сайте"
        required
        hint="Например: Главная, верх."
        error={errors?.place}
      >
        <Input name="place" defaultValue={pool?.place} maxLength={120} />
      </Field>
      <Field
        label="Устройство"
        required={!pool}
        group={!!pool}
        hint={
          pool && 'Не меняется: для другого устройства заведите своё место.'
        }
        error={errors?.device}
      >
        {pool ? (
          <p className="flex min-h-11 items-center rounded-md border border-line bg-paper/70 px-3.5 py-2 text-sm font-semibold text-ink">
            {DEVICE[pool.device]}
          </p>
        ) : (
          <SelectField
            name="device"
            options={BANNER_DEVICES.map((d) => ({
              value: d,
              label: DEVICE[d],
            }))}
          />
        )}
      </Field>
      <Field
        label="Доля видимых показов, %"
        required
        hint="Видимый показ (vCPM) занимает больше одного обычного: при 70 % — 300 000 видимых займут 428 572. 100 — один к одному. Уже проданное не пересчитываем."
        error={errors?.viewability}
      >
        <Input
          name="viewability"
          inputMode="numeric"
          maxLength={3}
          defaultValue={pool?.viewability ?? 100}
        />
      </Field>
      <Field
        group
        label="Продукты"
        hint="Что продаём на этом месте. Все они тратят одну ёмкость."
        error={errors?.formats}
      >
        {offered.length === 0 ? (
          <p className="text-sm text-ink-soft">
            Нет услуг, которые считаются показами. Отметьте это в форме услуги
            на вкладке «Форматы».
          </p>
        ) : (
          <ul className="divide-y divide-line rounded-xl border border-line">
            {offered.map((f) => (
              <li key={f.id}>
                <label className="flex cursor-pointer items-start gap-3 px-4 py-3 text-sm">
                  <input
                    type="checkbox"
                    name="formats"
                    value={f.id}
                    defaultChecked={stays(f.id)}
                    className="mt-0.5 h-4 w-4 accent-[var(--color-indigo-500)]"
                  />
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    <span className="font-semibold text-ink">{f.name}</span>{' '}
                    <span className="text-ink-muted">
                      {MEASURE[f.banner]}
                      {!f.isActive && ' · отключён'}
                    </span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        )}
      </Field>
      {pool && (
        <CheckRow
          name="isActive"
          defaultChecked={pool.isActive}
          label="Доступно для продажи"
          hint="Отключённое место не выбрать в новом заказе; проданное остаётся."
        />
      )}
    </>
  )
}

/* -------------------------------- ёмкость -------------------------------- */

const number = (n: number) => n.toLocaleString('ru-RU')

/** Ёмкость места по периодам: сколько продано и свободно. */
export function PoolCapacity({
  pool,
  today,
  canManage,
}: {
  pool: PoolRow
  today: string
  canManage: boolean
}) {
  const toast = useToast()
  const confirm = useConfirm()
  const heading = useRef<HTMLParagraphElement>(null)
  const [pending, setPending] = useState<string | null>(null)
  // Форма замены одна на список: строка с кнопкой после ответа сменится.
  const [replaced, setReplaced] = useState<Capacity | null>(null)
  const [open, setOpen] = useState(false)
  const [round, setRound] = useState(0)

  const past = pool.capacity.filter((c) => c.endDate < today)
  const current = pool.capacity.filter((c) => c.endDate >= today)
  const uncovered = soldWithoutCapacity(pool)

  const remove = async (c: Capacity) => {
    const period = formatPeriod(c.startDate, c.endDate)
    const { sold } = poolTotals(pool, c.startDate, c.endDate)
    const sure = await confirm({
      title: 'Убрать ёмкость?',
      description: `${poolName(pool)}, ${period}`,
      body:
        'Новые показы на эти дни продать будет нельзя.' +
        (sold ? ` Уже продано ${number(sold)} — продажи останутся.` : ''),
      confirmText: 'Убрать',
    })
    if (!sure) return
    setPending(c.id)
    const result = await safeAction(
      removeCapacity(c.id),
      'Не удалось убрать ёмкость. Проверьте связь и попробуйте ещё раз.',
    )
    setPending(null)
    if (result.error) {
      toast.error(result.error)
      return
    }
    toast.success(result.message ?? 'Ёмкость убрана')
    // Строка исчезнет вместе с кнопкой.
    heading.current?.focus()
  }

  const list = {
    pool,
    canManage,
    pending,
    onReplace: (c: Capacity) => {
      setReplaced(c)
      setRound((r) => r + 1)
      setOpen(true)
    },
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <p
          ref={heading}
          tabIndex={-1}
          className="eyebrow text-ink-muted outline-none"
        >
          Ёмкость, показов
        </p>
        {canManage && (
          <CreateDrawer
            size="sm"
            variant="secondary"
            label="Внести"
            title="Внести ёмкость"
            description={poolName(pool)}
            icon={CalendarRange}
            action={saveCapacity}
            submitLabel="Внести"
            dialog
          >
            {({ errors }) => (
              <CapacityFields pool={pool} today={today} errors={errors} />
            )}
          </CreateDrawer>
        )}
      </div>
      {current.length > 0 ? (
        <CapacityList {...list} capacity={current} onRemove={remove} />
      ) : (
        <p className="text-sm text-ink-soft">
          {past.length ? 'На сегодня и дальше не внесена' : 'Не внесена'} —
          продать это место нельзя.
          {!canManage && ' Вносит её директор или администратор.'}
        </p>
      )}
      {uncovered.length > 0 && (
        <p className="border-l-2 border-warning bg-warning/8 px-3 py-2 text-xs font-semibold text-warning">
          Проданы дни без ёмкости: {periodsText(uncovered)}
        </p>
      )}
      {past.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer py-1 font-semibold text-ink-soft hover:text-ink focus-ring">
            Прошедшие периоды · {past.length}
          </summary>
          <div className="mt-2">
            <CapacityList {...list} capacity={past} onRemove={remove} />
          </div>
        </details>
      )}
      <FormDrawer
        open={open}
        onClose={() => setOpen(false)}
        round={round}
        title="Заменить ёмкость"
        description={poolName(pool)}
        icon={CalendarRange}
        action={saveCapacity}
        submitLabel="Заменить"
        dialog
      >
        {({ errors }) => (
          <CapacityFields
            pool={pool}
            today={today}
            replaced={replaced ?? undefined}
            errors={errors}
          />
        )}
      </FormDrawer>
    </div>
  )
}

const action =
  'text-xs font-semibold text-indigo-600 underline-offset-2 hover:underline focus-ring disabled:opacity-60'

interface ListProps {
  pool: PoolRow
  canManage: boolean
  /** Id записи, которую сейчас убирают. */
  pending: string | null
  onReplace: (capacity: Capacity) => void
  onRemove: (capacity: Capacity) => void
}

function CapacityList({
  capacity,
  ...row
}: ListProps & { capacity: Capacity[] }) {
  return (
    <ul className="divide-y divide-line border-y border-line">
      {/* Ключ — номер строки: замена не меняет их число, и фокус из закрытой
          формы вернётся на ту же кнопку. */}
      {capacity.map((c, i) => (
        <CapacityRow key={i} {...row} capacity={c} />
      ))}
    </ul>
  )
}

function CapacityRow({
  pool,
  capacity: c,
  canManage,
  pending,
  onReplace,
  onRemove,
}: ListProps & { capacity: Capacity }) {
  const { sold, free, over } = poolTotals(pool, c.startDate, c.endDate)
  const period = formatPeriod(c.startDate, c.endDate)
  return (
    <li className="space-y-1 py-2 text-sm">
      <p className="font-semibold text-ink tnum">{period}</p>
      <p className="text-ink-soft tnum">
        {number(c.impressions)}, продано {sold ? number(sold) : 'ничего'}
      </p>
      {over > 0 && (
        <p className="font-semibold text-warning tnum">
          Перепродано на {number(over)}
        </p>
      )}
      {free > 0 ? (
        <p className="font-semibold text-ink tnum">
          Свободно {number(free)}
          {/* Перепродан один день — свободны могут быть другие. */}
          {over > 0 && ' в остальные дни'}
        </p>
      ) : (
        !over && <p className="font-semibold text-ink">Свободных показов нет</p>
      )}
      <p className="whitespace-pre-line text-xs text-ink-muted [overflow-wrap:anywhere]">
        Прогноз на {formatDay(c.measuredOn)}: {c.source}
      </p>
      <p className="text-xs text-ink-muted">{c.createdBy}</p>
      {canManage && (
        <div className="flex gap-4 pt-0.5">
          <button
            type="button"
            disabled={pending !== null}
            onClick={() => onReplace(c)}
            aria-label={`Заменить ёмкость ${poolName(pool)}: ${period}`}
            className={action}
          >
            Заменить
          </button>
          <button
            type="button"
            disabled={pending !== null}
            onClick={() => onRemove(c)}
            aria-label={`Убрать ёмкость ${poolName(pool)}: ${period}`}
            className={action}
          >
            {pending === c.id ? 'Убираем…' : 'Убрать'}
          </button>
        </div>
      )}
    </li>
  )
}

const endOfMonth = (day: string) =>
  addDays(addMonths(`${day.slice(0, 8)}01`, 1), -1)

function CapacityFields({
  pool,
  today,
  replaced,
  errors,
}: {
  pool: PoolRow
  today: string
  replaced?: Capacity
  errors: FormState['errors']
}) {
  // Новая ёмкость — со следующего дня после внесённой и до конца месяца.
  const [start, setStart] = useState(() => {
    if (replaced) return replaced.startDate
    const last = pool.capacity.at(-1)
    const next = last && addDays(last.endDate, 1)
    return next && next > today ? next : today
  })
  const [end, setEnd] = useState(replaced?.endDate ?? endOfMonth(start))
  return (
    <>
      <input type="hidden" name="poolId" value={pool.id} />
      {replaced && <input type="hidden" name="id" value={replaced.id} />}
      <div className="grid gap-5 sm:grid-cols-2">
        <Field label="Первый день" required error={errors?.startDate}>
          <DatePicker
            name="startDate"
            value={start}
            onChange={(day) => {
              setStart(day)
              if (end < day) setEnd(endOfMonth(day))
            }}
          />
        </Field>
        <Field label="Последний день" required error={errors?.endDate}>
          <DatePicker
            name="endDate"
            value={end}
            onChange={setEnd}
            min={start}
          />
        </Field>
      </div>
      <Field
        label="Показов за весь период"
        required
        hint="Обычных, не видимых. По дням делим поровну."
        error={errors?.impressions}
      >
        <MoneyInput
          name="impressions"
          decimals={0}
          defaultValue={replaced && String(replaced.impressions)}
          placeholder=""
        />
      </Field>
      <Field label="Дата прогноза" required error={errors?.measuredOn}>
        <DatePicker name="measuredOn" defaultValue={today} max={today} />
      </Field>
      <Field
        label="Источник"
        required
        hint={
          replaced
            ? `Сейчас: ${replaced.source}. Прежняя запись останется в базе с отметкой о замене.`
            : 'Откуда число: отчёт, система, чей прогноз.'
        }
        error={errors?.source}
      >
        <Textarea name="source" rows={2} maxLength={300} />
      </Field>
    </>
  )
}
