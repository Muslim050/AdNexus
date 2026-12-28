'use client'

import { useEffect, useRef, useState, type FormEvent } from 'react'
import {
  importStatement,
  previewStatement,
  type StatementPreview,
  type StatementState,
} from '@/app/actions/statements'
import { newRequestKey } from '@/components/orders/orderForm'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Field, Input } from '@/components/ui/Field'
import { FormError } from '@/components/ui/FormError'
import { SelectField, type SelectOption } from '@/components/ui/SelectField'
import { Table, Td, Th, Tr } from '@/components/ui/Table'
import { useToast } from '@/components/ui/Toast'
import { cn } from '@/lib/cn'
import { formatDay } from '@/lib/dates'
import { useFocusFirstError } from '@/lib/draft'
import { formatSum, solidSum } from '@/lib/forms'
import { sumMoney } from '@/lib/orderPlan'
import { safeAction } from '@/lib/safeAction'
import {
  COLUMN_KEYS,
  MAX_STATEMENT_BYTES,
  SAME_PAYMENT,
  STATEMENT_COLUMNS,
  STATEMENT_STATUS,
  canImport,
  looksRepeated,
  type ColumnMap,
  type StatementRow,
} from '@/lib/statement'

interface Choice {
  checked: boolean
  contractId: string
}

/** Что отмечено сразу: только строки, в которых нечего решать. */
const firstChoices = (rows: StatementRow[]) =>
  new Map<number, Choice>(
    rows
      .filter((r) => canImport(r.status))
      .map((r) => [
        r.line,
        { checked: r.status === 'ready', contractId: r.contractId ?? '' },
      ]),
  )

const LOOK_FAILED = 'Сервер не ответил, файл не прочитан. Попробуйте ещё раз'
const SAVE_FAILED =
  'Сервер не ответил. Отправьте ещё раз: если поступления уже записаны, второй раз они не внесутся'

/** Загрузка выписки: файл и счёт → столбцы → строки → внести. */
export function StatementImport({ accounts }: { accounts: string[] }) {
  const toast = useToast()
  const formRef = useRef<HTMLFormElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const accountRef = useRef<HTMLInputElement>(null)
  const rowsRef = useRef<HTMLHeadingElement>(null)
  const doneRef = useRef<HTMLParagraphElement>(null)
  const [requestKey, setRequestKey] = useState(newRequestKey)
  const [state, setState] = useState<StatementState>({})
  const [preview, setPreview] = useState<StatementPreview | null>(null)
  const [choices, setChoices] = useState(new Map<number, Choice>())
  const [busy, setBusy] = useState<'look' | 'save' | null>(null)
  const [done, setDone] = useState('')
  // Файл или столбцы сменили, пока шёл ответ, — тот ответ уже не про них.
  const asked = useRef(0)
  // Куда поставить фокус, когда новое появится на экране.
  const [focusOn, setFocusOn] = useState<'rows' | 'done' | null>(null)
  useFocusFirstError(formRef, state)
  useEffect(() => {
    if (!focusOn) return
    ;(focusOn === 'rows' ? rowsRef : doneRef).current?.focus()
    // eslint-disable-next-line react-hooks/set-state-in-effect -- просьба о фокусе выполнена
    setFocusOn(null)
  }, [focusOn])

  /** Другой файл или счёт: столбцы, строки и отметки были не про них. */
  const reset = () => {
    asked.current++
    setBusy(null)
    setState({})
    setPreview(null)
    setChoices(new Map())
    setDone('')
  }

  // Из самих полей, а не из формы: пока идёт запись, они выключены.
  const fields = () => {
    const fd = new FormData()
    const file = fileRef.current?.files?.[0]
    if (file) fd.set('file', file)
    fd.set('account', accountRef.current?.value ?? '')
    return fd
  }

  /** Прочитать файл. `after` — что сказать, если читаем заново из-за отказа. */
  const look = async (
    map?: ColumnMap,
    {
      after = {},
      focus = false,
    }: { after?: StatementState; focus?: boolean } = {},
  ) => {
    const file = fileRef.current?.files?.[0]
    if (file && file.size > MAX_STATEMENT_BYTES) {
      setState({
        errors: {
          file: 'Файл больше 900 КБ. Выгрузите выписку за меньший период',
        },
      })
      return
    }
    const fd = fields()
    if (map) fd.set('columns', JSON.stringify(map))
    const turn = ++asked.current
    setBusy('look')
    setDone('')
    const result: StatementState = await safeAction(
      previewStatement(fd),
      LOOK_FAILED,
    )
    if (turn !== asked.current) return
    setBusy(null)
    setState(result.ok ? after : result)
    if (!result.preview) return
    setPreview(result.preview)
    setChoices(firstChoices(result.preview.rows))
    if (result.ok && focus) setFocusOn('rows')
  }

  const rows = preview?.rows ?? []
  const picked = rows.filter((r) => choices.get(r.line)?.checked)
  const total = formatSum(sumMoney(picked.map((r) => Number(r.amount))))

  const save = async () => {
    if (!preview || busy) return
    const fd = fields()
    fd.set('requestKey', requestKey)
    fd.set('columns', JSON.stringify(preview.map))
    fd.set(
      'rows',
      JSON.stringify(
        picked.map((r) => {
          const contractId = choices.get(r.line)?.contractId ?? ''
          // Отметить похожую на дубль можно, только увидев предупреждение.
          return [r.line, contractId, looksRepeated(r, contractId)]
        }),
      ),
    )
    const turn = ++asked.current
    setBusy('save')
    const result: StatementState = await safeAction(
      importStatement(fd),
      SAVE_FAILED,
    )
    if (result.ok) toast.success(result.message ?? 'Внесено')
    if (turn !== asked.current) return
    if (result.ok) {
      reset()
      formRef.current?.reset()
      setRequestKey(newRequestKey())
      setDone(result.message ?? 'Внесено')
      setFocusOn('done')
      return
    }
    if (result.stale) {
      await look(preview.map, { after: { error: result.error } })
      return
    }
    setBusy(null)
    setState(result)
  }

  const setColumn = (key: keyof ColumnMap, value: string) => {
    if (!preview) return
    const map = { ...preview.map }
    if (value) map[key] = Number(value)
    else delete map[key]
    setPreview({ ...preview, map, rows: [] })
    void look(map)
  }

  const choose = (row: StatementRow, next: Partial<Choice>) => {
    const now = choices.get(row.line) ?? { checked: false, contractId: '' }
    const merged = { ...now, ...next }
    if (next.contractId !== undefined) {
      // Договор выбрали — строку вносим, кроме похожей на дубль.
      merged.checked = !!next.contractId && !looksRepeated(row, next.contractId)
    }
    setChoices(new Map(choices).set(row.line, merged))
  }

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!busy) void look(preview?.map, { focus: true })
  }

  const errors = state.errors
  const columnOptions: SelectOption[] = (preview?.columns ?? []).map((c) => ({
    value: String(c.index),
    label: c.label,
  }))
  const contractOptions: SelectOption[] = (preview?.contracts ?? []).map(
    (c) => ({ value: c.id, label: c.number, hint: c.client }),
  )

  return (
    <form ref={formRef} onSubmit={submit} noValidate className="space-y-6">
      {done && (
        <p
          ref={doneRef}
          tabIndex={-1}
          role="status"
          className="border-l-2 border-success bg-success/8 px-3 py-2 text-sm text-ink outline-none"
        >
          {done}. Зачесть их можно в карточке заказа или брони.
        </p>
      )}
      <fieldset
        disabled={busy === 'save'}
        className="grid gap-4 border border-line bg-surface p-4 lg:grid-cols-[1fr_1fr_auto] lg:items-start"
      >
        <Field
          label="Файл выписки"
          required
          hint="Excel .xlsx, до 900 КБ и 1000 строк."
          error={errors?.file}
        >
          <Input
            ref={fileRef}
            type="file"
            name="file"
            accept=".xlsx"
            onChange={reset}
            className="cursor-pointer py-2 file:mr-3 file:cursor-pointer file:border-0 file:bg-ink/6 file:px-3 file:py-1 file:text-[12.5px] file:font-semibold file:text-ink"
          />
        </Field>
        <Field
          label="Счёт получателя"
          required
          hint="По нему отличаем уже внесённые операции."
          error={errors?.account}
        >
          <Input
            ref={accountRef}
            name="account"
            list="statement-accounts"
            inputMode="numeric"
            autoComplete="off"
            maxLength={60}
            placeholder="20 цифр"
            onChange={() => (preview || state.errors || done) && reset()}
          />
          <datalist id="statement-accounts">
            {accounts.map((a) => (
              <option key={a} value={a} />
            ))}
          </datalist>
        </Field>
        <Button type="submit" disabled={!!busy} className="lg:mt-[23px]">
          {busy === 'look' ? 'Читаем…' : 'Показать строки'}
        </Button>
      </fieldset>

      {preview && (
        <fieldset
          disabled={busy === 'save'}
          className="space-y-3 border border-line bg-surface p-4"
        >
          <legend className="sr-only">Столбцы файла</legend>
          <p className="text-sm text-ink-soft">
            Проверьте, что в каком столбце. Для этого счёта выбор запомнится.
          </p>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {COLUMN_KEYS.map((key) => {
              const { label, required } = STATEMENT_COLUMNS[key]
              return (
                <Field
                  key={key}
                  label={label}
                  required={required}
                  error={errors?.[key]}
                >
                  <SelectField
                    name={`column-${key}`}
                    value={preview.map[key]?.toString() ?? ''}
                    onChange={(value) => setColumn(key, value)}
                    options={
                      required
                        ? columnOptions
                        : [
                            { value: '', label: 'Нет в файле' },
                            ...columnOptions,
                          ]
                    }
                    placeholder={required ? 'Выберите столбец' : 'Нет в файле'}
                    disabled={busy === 'save'}
                  />
                </Field>
              )
            })}
          </div>
        </fieldset>
      )}

      {state.error && <FormError>{state.error}</FormError>}

      {preview && rows.length > 0 && (
        <section className="space-y-3" aria-busy={!!busy}>
          <h2
            ref={rowsRef}
            tabIndex={-1}
            className="font-display text-lg font-bold text-ink outline-none"
          >
            Строк в файле: {rows.length}
          </h2>
          {preview.before && (
            <FormError tone="warning">
              Этот файл уже загружали: {preview.before}. Внесённые строки второй
              раз не добавятся.
            </FormError>
          )}
          <Table className="min-w-[920px]">
            <thead>
              <tr>
                <Th className="w-10">
                  <span className="sr-only">Внести</span>
                </Th>
                <Th>Строка</Th>
                <Th>Дата</Th>
                <Th>Плательщик и назначение</Th>
                <Th className="text-right">Сумма</Th>
                <Th className="w-64">Договор</Th>
                <Th>Статус</Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <Row
                  key={row.line}
                  row={row}
                  choice={choices.get(row.line)}
                  contracts={contractOptions}
                  disabled={!!busy}
                  onChange={(next) => choose(row, next)}
                />
              ))}
            </tbody>
          </Table>
          <div className="flex flex-wrap items-center justify-end gap-4">
            <p className="text-sm text-ink-soft" aria-live="polite">
              Отмечено: {picked.length} на {total}
            </p>
            <Button onClick={save} disabled={!!busy || !picked.length}>
              {busy === 'save' ? 'Вносим…' : 'Внести отмеченные'}
            </Button>
          </div>
        </section>
      )}
    </form>
  )
}

function Row({
  row,
  choice,
  contracts,
  disabled,
  onChange,
}: {
  row: StatementRow
  choice?: Choice
  contracts: SelectOption[]
  disabled: boolean
  onChange: (next: Partial<Choice>) => void
}) {
  // Найденный договор показываем текстом: сотня списков тормозит страницу.
  const [editing, setEditing] = useState(false)
  const contractId = choice?.contractId ?? ''
  const contract = contracts.find((c) => c.value === contractId)
  const repeated = !!choice && looksRepeated(row, contractId)
  // Договор выбрали — строка больше не «на разбор».
  const status = repeated
    ? 'similar'
    : choice && contractId
      ? 'ready'
      : row.status
  const { label, tone } = STATEMENT_STATUS[status]
  const note =
    status === 'similar'
      ? row.repeated
        ? row.note
        : SAME_PAYMENT
      : status === 'ready'
        ? ''
        : row.note

  return (
    <Tr className={cn(!choice && 'text-ink-muted')}>
      <Td>
        {choice && (
          <input
            type="checkbox"
            aria-label={`Внести строку ${row.line}`}
            checked={choice.checked}
            disabled={disabled || !contractId}
            onChange={(e) => onChange({ checked: e.target.checked })}
            className="mt-0.5 h-4 w-4 accent-[var(--color-indigo-500)]"
          />
        )}
      </Td>
      <Td className="tnum">{row.line}</Td>
      <Td className="whitespace-nowrap tnum">
        {formatDay(row.day)}
        {row.time && (
          <span className="block text-xs text-ink-muted">{row.time}</span>
        )}
      </Td>
      <Td className="[overflow-wrap:anywhere]">
        <span className="block font-semibold text-ink">{row.payer || '—'}</span>
        <span className="block text-xs text-ink-muted">
          {[row.ref && `№ ${row.ref}`, row.purpose].filter(Boolean).join(' · ')}
        </span>
      </Td>
      <Td className="whitespace-nowrap text-right font-semibold text-ink tnum">
        {row.amount ? solidSum(row.amount) : '—'}
      </Td>
      <Td>
        {!choice ? (
          '—'
        ) : editing || !row.contractId ? (
          <SelectField
            name={`contract-${row.line}`}
            label={`Договор строки ${row.line}`}
            value={contractId}
            onChange={(value) => onChange({ contractId: value })}
            options={contracts}
            placeholder="Выберите договор"
            disabled={disabled}
          />
        ) : (
          <span className="block">
            <span className="font-semibold text-ink">{contract?.label}</span>
            <span className="block text-xs text-ink-muted">
              {contract?.hint}
            </span>
            <button
              type="button"
              disabled={disabled}
              aria-label={`Изменить договор строки ${row.line}`}
              onClick={() => setEditing(true)}
              className="mt-1 text-xs font-semibold text-indigo-600 hover:underline focus-ring"
            >
              Изменить
            </button>
          </span>
        )}
      </Td>
      <Td>
        <Badge tone={tone}>{label}</Badge>
        {note && (
          <span className="mt-1 block max-w-56 text-xs text-ink-muted">
            {note}
          </span>
        )}
      </Td>
    </Tr>
  )
}
