import type { BadgeTone } from '@/components/ui/Badge'
import { isIsoDate } from './week'

/*
  Банковская выписка: строки файла → приходы с договорами. Здесь только разбор,
  без базы: и просмотр, и запись считают одним и тем же кодом.
*/

/** Ячейка файла: числа и даты приходят уже разобранными. */
export type Cell = string | number | boolean | Date | null

export const MAX_STATEMENT_ROWS = 1000
/** Тело серверного действия — до 1 МБ, а в нём ещё и выбор строк. */
export const MAX_STATEMENT_BYTES = 900 * 1024

/* --------------------------------- столбцы -------------------------------- */

export const STATEMENT_COLUMNS = {
  date: { label: 'Дата', required: true },
  credit: { label: 'Приход', required: true },
  purpose: { label: 'Назначение платежа', required: true },
  debit: { label: 'Расход', required: false },
  ref: { label: 'Номер операции', required: false },
  payer: { label: 'Плательщик', required: false },
  currency: { label: 'Валюта', required: false },
} as const

export type StatementColumn = keyof typeof STATEMENT_COLUMNS
export const COLUMN_KEYS = Object.keys(STATEMENT_COLUMNS) as StatementColumn[]

/** Поле → номер столбца с нуля; поля без столбца нет. */
export type ColumnMap = Partial<Record<StatementColumn, number>>
/** Как сопоставили в прошлый раз: столбец узнаём по месту и заголовку. */
export type SavedColumns = Partial<
  Record<StatementColumn, { index: number; title: string }>
>

// Порядок важен: «сумма прихода» — раньше просто «суммы».
const TITLES: Record<StatementColumn, RegExp[]> = {
  date: [/дата/, /sana/, /date/],
  credit: [/приход/, /кредит/, /поступ/, /зачисл/, /kredit|credit/, /^сумма/],
  debit: [/расход/, /дебет/, /списан/, /debet|debit/],
  purpose: [/назначен/, /детали/, /maqsad/, /purpose|details/],
  ref: [
    /(номер|№|id|ид).*операц/,
    /референс|reference/,
    /(номер|№|n).*(док|п\/п)/,
  ],
  payer: [/плательщик/, /контрагент|корреспондент/, /отправител/, /payer/],
  currency: [/валюта/, /valyuta/, /currency/],
}

const title = (cell: Cell | undefined) =>
  cell == null || cell instanceof Date
    ? ''
    : String(cell).replace(/\s+/g, ' ').trim()

/** Догадка по заголовкам: один столбец — одному полю. */
export function guessColumns(header: Cell[]): ColumnMap {
  const names = header.map((c) => title(c).toLowerCase())
  const map: ColumnMap = {}
  const used = new Set<number>()
  // Расход — раньше прихода: иначе «Сумма расхода» сошла бы за сумму прихода.
  const order: StatementColumn[] = [
    'debit',
    'credit',
    'purpose',
    'ref',
    'payer',
    'currency',
    'date',
  ]
  for (const key of order) {
    for (const pattern of TITLES[key]) {
      const index = names.findIndex((n, i) => !used.has(i) && pattern.test(n))
      if (index < 0) continue
      map[key] = index
      used.add(index)
      break
    }
  }
  return map
}

/** Выше таблицы банк пишет шапку: счёт, период, остаток. */
const HEADER_WITHIN = 40

/** Строка заголовков: где узнали больше полей, а без них — самая полная. */
export function headerIndex(sheet: Cell[][]): number {
  let best = 0
  let bestScore = -1
  sheet.slice(0, HEADER_WITHIN).forEach((row, i) => {
    // Заголовок — одни слова: в строке данных стоят даты и числа.
    if (row.some((c) => typeof c === 'number' || readMoment(c))) return
    const words = row.filter((c) => typeof c === 'string' && c.trim()).length
    if (words < 2) return
    // Одно совпадение случайно: «плательщик» бывает и в шапке банка.
    const fields = Object.keys(guessColumns(row)).length
    const score = (fields > 1 ? fields * 100 : 0) + words
    if (score > bestScore) {
      best = i
      bestScore = score
    }
  })
  return best
}

/** Прошлый выбор, если столбцы стоят на тех же местах; остальное — догадка. */
export function applySaved(header: Cell[], saved: SavedColumns | null) {
  const guess = guessColumns(header)
  if (!saved) return guess
  const same = COLUMN_KEYS.every((key) => {
    const s = saved[key]
    return !s || title(header[s.index]) === s.title
  })
  if (!same) return guess
  const map: ColumnMap = {}
  for (const key of COLUMN_KEYS) {
    const s = saved[key]
    if (s) map[key] = s.index
  }
  return map
}

export function saveColumns(header: Cell[], map: ColumnMap): SavedColumns {
  const saved: SavedColumns = {}
  for (const key of COLUMN_KEYS) {
    const index = map[key]
    if (index !== undefined) saved[key] = { index, title: title(header[index]) }
  }
  return saved
}

/** Имя столбца как в Excel: 0 → A, 27 → AB. */
export function columnLetter(index: number): string {
  const rest = Math.floor(index / 26)
  return (
    (rest ? columnLetter(rest - 1) : '') +
    String.fromCharCode(65 + (index % 26))
  )
}

/** Столбцы файла для выбора. */
export function columnOptions(sheet: Cell[][], header: number) {
  const width = Math.max(0, ...sheet.slice(header).map((r) => r.length))
  return Array.from({ length: width }, (_, index) => {
    const name = title(sheet[header]?.[index]).slice(0, 80)
    return {
      index,
      label: name
        ? `${columnLetter(index)} · ${name}`
        : `Столбец ${columnLetter(index)}`,
    }
  })
}

/** Выбор из формы; чужое и битое — null. */
export function readColumns(value: unknown, width: number): ColumnMap | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const map: ColumnMap = {}
  for (const [key, index] of Object.entries(value)) {
    if (!Object.hasOwn(STATEMENT_COLUMNS, key)) return null
    if (!Number.isInteger(index) || index < 0 || index >= width) return null
    map[key as StatementColumn] = index
  }
  return map
}

/** Что не так с выбором: ошибки по полям. */
export function columnErrors(map: ColumnMap) {
  const errors: Record<string, string> = {}
  for (const key of COLUMN_KEYS) {
    if (map[key] === undefined) {
      if (STATEMENT_COLUMNS[key].required) errors[key] = 'Укажите столбец'
      continue
    }
    const twin = COLUMN_KEYS.find((k) => k !== key && map[k] === map[key])
    if (twin) {
      errors[key] =
        `Этот столбец уже выбран для «${STATEMENT_COLUMNS[twin].label}»`
    }
  }
  return errors
}

/* ---------------------------------- ячейки --------------------------------- */

const pad = (n: string) => n.padStart(2, '0')

/** Дата и время ячейки; не дата — null. Время пустое, если его нет. */
export function readMoment(cell: Cell): { day: string; time: string } | null {
  let day = ''
  let time = ''
  if (cell instanceof Date) {
    if (Number.isNaN(cell.getTime())) return null
    // Часы в ячейке — местные, без пояса; дробь суток даёт 09:59:59.999.
    const iso = new Date(Math.round(cell.getTime() / 1000) * 1000).toISOString()
    day = iso.slice(0, 10)
    time = iso.slice(11, 16)
  } else if (typeof cell === 'string') {
    const found =
      /^(?:(\d{1,2})[./-](\d{1,2})[./-](\d{4})|(\d{4})-(\d{2})-(\d{2}))(?:[\sT]+(\d{1,2}):(\d{2})(?::\d{2})?)?$/.exec(
        cell.trim(),
      )
    if (!found) return null
    const [, d, m, y, isoY, isoM, isoD, hour, minute] = found
    day = y ? `${y}-${pad(m)}-${pad(d)}` : `${isoY}-${isoM}-${isoD}`
    time = hour ? `${pad(hour)}:${minute}` : ''
    if (time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return null
  }
  // Раньше 2000 года — это время без даты или чужое число.
  if (!isIsoDate(day) || day < '2000-01-01') return null
  return { day, time: time === '00:00' ? '' : time }
}

/** Больше в базу не войдёт: как у ручной оплаты. */
const MAX_AMOUNT = 1e13

/**
 * Сумма ячейки: null — пусто, false — не число или читается двояко («1,234» —
 * это и тысяча, и рубль с дробью). Деньги наугад не вносим.
 */
export function readAmount(cell: Cell): number | null | false {
  if (cell === null || cell === '') return null
  let value: number
  if (typeof cell === 'number') value = cell
  else if (typeof cell === 'string') {
    let raw = cell.replace(/[\s\u00a0\u202f'’]/g, '')
    if (!raw || raw === '-') return null
    if (!/^-?\d[\d.,]*$/.test(raw)) return false
    const last = Math.max(raw.lastIndexOf(','), raw.lastIndexOf('.'))
    if (last >= 0) {
      const mark = raw[last]
      const other = mark === ',' ? '.' : ','
      const [whole, tail] = [raw.slice(0, last), raw.slice(last + 1)]
      if (tail.length === 1 || tail.length === 2) {
        // Дробь одна, слева — только разряды по три.
        if (whole.includes(mark)) return false
        if (whole.includes(other) && !grouped(whole, other)) return false
        raw = `${whole.replaceAll(other, '')}.${tail}`
      } else {
        // Несколько одинаковых знаков — точно разряды: 1.234.567.
        if (raw.includes(other) || raw.split(mark).length < 3) return false
        if (!grouped(raw, mark)) return false
        raw = raw.replaceAll(mark, '')
      }
    }
    value = Number(raw)
  } else return false
  if (!Number.isFinite(value) || Math.abs(value) > MAX_AMOUNT) return false
  return Math.round(value * 100) / 100
}

const grouped = (value: string, mark: string) =>
  new RegExp(`^-?\\d{1,3}(\\${mark}\\d{3})+$`).test(value)

const readText = (cell: Cell | undefined, max: number) =>
  (cell instanceof Date ? cell.toISOString().slice(0, 10) : title(cell)).slice(
    0,
    max,
  )

/** Сум: словом, буквенным кодом и двумя цифровыми — «000» пишут банки. */
const isSum = (value: string) =>
  !value || /^(uzs|сум|so['’ʻ`]?m|860|0+)$/i.test(value)

/* --------------------------------- договоры -------------------------------- */

const TWINS: Record<string, string> = Object.fromEntries(
  [...'АВЕКМНОРСТУХ'].map((c, i) => [c, 'ABEKMHOPCTYX'[i]]),
)

/** Кириллическая «А» и латинская «A» в номере — одно и то же. */
const normal = (value: string) =>
  value
    .toUpperCase()
    .replace(/[‐‑‒–—]/g, '-')
    .replace(/[АВЕКМНОРСТУХ]/g, (c) => TWINS[c])
    .replace(/\s+/g, ' ')
    .trim()

// Дефис вне скобок экранировать нельзя: с флагом «u» это ошибка.
const escaped = (value: string) => value.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')

/**
 * Договоры, номер которых есть в назначении целым словом: «Д-1» не находится ни
 * в «Д-12», ни в «Д-1/2». Номер из одних цифр — только после «№» или
 * «договор»: иначе им станет любое число.
 */
export function findContracts<T extends { number: string }>(
  purpose: string,
  contracts: T[],
): T[] {
  const where = normal(purpose)
  return contracts.filter(({ number }) => {
    const wanted = normal(number)
    if (!wanted) return false
    const before = /^\d+$/.test(wanted)
      ? `(?:№|(?<![\\p{L}\\p{N}])(?:N|${normal('договор')}\\p{L}*|${normal('дог')}\\.?|SHARTNOMA\\p{L}*))\\s*№?\\s*`
      : '(?<![\\p{L}\\p{N}])(?<![\\p{L}\\p{N}][-/.])'
    return new RegExp(
      `${before}${escaped(wanted)}(?![\\p{L}\\p{N}])(?![-/.][\\p{L}\\p{N}])`,
      'u',
    ).test(where)
  })
}

/* ---------------------------------- строки --------------------------------- */

export const STATEMENT_STATUS = {
  ready: { label: 'Готово', tone: 'success' },
  review: { label: 'На разбор', tone: 'warning' },
  similar: { label: 'Похоже на дубль', tone: 'warning' },
  done: { label: 'Уже внесено', tone: 'muted' },
  expense: { label: 'Расход', tone: 'muted' },
  error: { label: 'Ошибка', tone: 'danger' },
} as const satisfies Record<string, { label: string; tone: BadgeTone }>

export type StatementStatus = keyof typeof STATEMENT_STATUS

/** Что стало со строкой в импорте: внесена или осталась со своим статусом. */
export type StatementResult = 'imported' | StatementStatus

/** Строки, которые можно внести. */
export const canImport = (status: StatementStatus) =>
  status === 'ready' || status === 'review' || status === 'similar'

export interface StatementContract {
  id: string
  number: string
  client: string
}

/** Что уже есть в базе по этому счёту и на эти дни. */
export interface KnownPayments {
  /** Внесённые операции: `operationKey`. */
  operations: string[]
  /** Внесённые из выписок строки: `printKey`. */
  prints: string[]
  /** Все поступления: договор и `sumKey`. */
  payments: { contractId: string; key: string }[]
}

export interface StatementRow {
  /** Номер строки в файле, как в Excel. */
  line: number
  day: string | null
  time: string
  /** '1500000.00'; null — суммы нет. */
  amount: string | null
  payer: string
  purpose: string
  ref: string
  status: StatementStatus
  note: string
  contractId: string | null
  /** Номера операции нет, а такая же строка уже была. */
  repeated: boolean
  /** Договоры, по которым на этот день уже есть такая же сумма. */
  sameIn: string[]
}

export const sumKey = (day: string, amount: string) => `${day}|${amount}`
export const operationKey = (ref: string, day: string, amount: string) =>
  `${ref}|${sumKey(day, amount)}`
/** Отпечаток строки без номера операции. */
export const printKey = (payer: string, day: string, amount: string) =>
  `${payer.toLowerCase()}|${sumKey(day, amount)}`

/** Строки под заголовком, пустые — мимо. Номер — как в Excel. */
export function dataRows(sheet: Cell[][], header: number) {
  return sheet
    .map((cells, i) => ({ cells, line: i + 1 }))
    .slice(header + 1)
    .filter(({ cells }) => cells.some((c) => c !== null && c !== ''))
}

type Parsed = Omit<StatementRow, 'contractId' | 'repeated' | 'sameIn'>

function parseRow(
  { cells, line }: { cells: Cell[]; line: number },
  map: ColumnMap,
  today: string,
): Parsed {
  const at = (key: StatementColumn): Cell => {
    const index = map[key]
    return index === undefined ? null : (cells[index] ?? null)
  }
  const moment = readMoment(at('date'))
  const credit = readAmount(at('credit'))
  const debit = readAmount(at('debit'))
  const currency = readText(at('currency'), 20)
  const base = {
    line,
    day: moment?.day ?? null,
    time: moment?.time ?? '',
    amount: credit ? credit.toFixed(2) : debit ? debit.toFixed(2) : null,
    payer: readText(at('payer'), 200),
    purpose: readText(at('purpose'), 1000),
    ref: readText(at('ref'), 100),
  }
  const failed = (note: string): Parsed => ({ ...base, status: 'error', note })

  if (credit === false || debit === false) return failed('Сумма не читается')
  if (credit && debit) return failed('И приход, и расход в одной строке')
  if (debit) return { ...base, status: 'expense', note: '' }
  if (!credit) return failed('Нет суммы прихода')
  if (credit < 0) return failed('Сумма меньше нуля')
  if (!isSum(currency)) return failed(`Валюта ${currency}: вносим только сумы`)
  if (!moment) return failed('Нет даты')
  if (moment.day > today) return failed('Дата в будущем')
  return { ...base, status: 'ready', note: '' }
}

/** Разобранные строки: сумма, договор и можно ли внести. */
export function readStatement(
  rows: { cells: Cell[]; line: number }[],
  map: ColumnMap,
  {
    contracts,
    known,
    today,
  }: { contracts: StatementContract[]; known: KnownPayments; today: string },
): StatementRow[] {
  const operations = new Set(known.operations)
  const prints = new Set(known.prints)
  const inFile = new Map<string, number>()

  return rows.map((source) => {
    const row = parseRow(source, map, today)
    const base = {
      ...row,
      contractId: null,
      repeated: false,
      sameIn: [] as string[],
    }
    if (row.status !== 'ready' || !row.day || !row.amount) return base

    const { ref, day, amount, payer } = row
    const key = ref
      ? `ref:${operationKey(ref, day, amount)}`
      : `print:${printKey(payer, day, amount)}`
    const twin = inFile.get(key)
    if (twin === undefined) inFile.set(key, row.line)

    if (ref && operations.has(operationKey(ref, day, amount))) {
      return { ...base, status: 'done', note: 'Операция внесена раньше' }
    }
    if (ref && twin !== undefined) {
      return { ...base, status: 'done', note: `Повтор строки ${twin}` }
    }

    const found = findContracts(row.purpose, contracts)
    const contractId = found.length === 1 ? found[0].id : null
    const sameIn = known.payments
      .filter((p) => p.key === sumKey(day, amount))
      .map((p) => p.contractId)
    const matched = { ...base, contractId, sameIn }

    if (
      !ref &&
      (twin !== undefined || prints.has(printKey(payer, day, amount)))
    )
      return {
        ...matched,
        status: 'similar',
        repeated: true,
        note:
          twin !== undefined
            ? `Такая же, как строка ${twin}, а номера операции нет`
            : 'Такая же строка уже внесена, а номера операции нет',
      }
    if (contractId && sameIn.includes(contractId)) {
      return { ...matched, status: 'similar', note: SAME_PAYMENT }
    }
    if (!contractId) {
      return {
        ...matched,
        status: 'review',
        note: found.length
          ? `В назначении несколько договоров: ${found.map((c) => c.number).join(', ')}`
          : 'Договор в назначении не найден',
      }
    }
    return matched
  })
}

export const SAME_PAYMENT =
  'По этому договору за этот день уже есть такая же сумма'

/** Похоже на дубль, если внести в этот договор: нужно явное «всё равно». */
export const looksRepeated = (
  row: Pick<StatementRow, 'repeated' | 'sameIn'>,
  contractId: string | null,
) => row.repeated || (!!contractId && row.sameIn.includes(contractId))

/** Счёт получателя без пробелов; не похоже на счёт — пусто. */
export function readAccount(value: string): string {
  const account = value.replace(/[\s\u00a0-]/g, '').toUpperCase()
  return /^[A-Z0-9]{5,34}$/.test(account) ? account : ''
}
