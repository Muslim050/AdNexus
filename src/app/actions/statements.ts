'use server'

import { and, desc, eq } from 'drizzle-orm'
import { getDb } from '@/db'
import {
  STATEMENT_OPERATION_INDEX,
  STATEMENT_REQUEST_INDEX,
  payments,
  statementImports,
  statementRows,
} from '@/db/schema'
import { requireRight } from '@/lib/auth'
import { writeAs } from '@/lib/data/audit'
import { refreshMoney } from '@/lib/data/refreshMoney'
import {
  isRepeated,
  knownPayments,
  lastColumns,
  lockAccount,
  lockContracts,
  nothingRepeated,
  statementContracts,
} from '@/lib/data/statements'
import { formatMoment } from '@/lib/dates'
import { formatSum, isUniqueViolation, text, type FormState } from '@/lib/forms'
import { sumMoney } from '@/lib/orderPlan'
import { isUuid } from '@/lib/packages'
import {
  COLUMN_KEYS,
  applySaved,
  canImport,
  columnErrors,
  columnOptions,
  looksRepeated,
  readAccount,
  readColumns,
  readStatement,
  readMoment,
  saveColumns,
  type ColumnMap,
  type StatementContract,
  type StatementRow,
} from '@/lib/statement'
import { readStatementFile, type StatementFile } from '@/lib/statementFile'
import { todayTashkent } from '@/lib/week'

export interface StatementPreview {
  columns: { index: number; label: string }[]
  map: ColumnMap
  rows: StatementRow[]
  contracts: StatementContract[]
  /** Что именно показали: вносим только этот файл. */
  checksum: string
  /** Этот же файл уже загружали: когда, кто и под каким счётом. */
  before: string
}

export interface StatementState extends FormState {
  preview?: StatementPreview
  /** Строки изменились в базе: их надо проверить заново. */
  stale?: boolean
}

const STALE: StatementState = {
  stale: true,
  error:
    'Пока вы смотрели выписку, часть этих платежей уже внесли. Ничего не записано: проверьте строки ещё раз',
}

const CHANGED: StatementState = {
  stale: true,
  error:
    'Файл изменился, пока вы смотрели строки. Ничего не записано: проверьте их ещё раз',
}

const json = (fd: FormData, key: string): unknown => {
  try {
    return JSON.parse(String(fd.get(key) ?? ''))
  } catch {
    return null
  }
}

/** Файл и счёт из формы. */
async function readForm(fd: FormData) {
  const account = readAccount(text(fd, 'account', 60))
  const read = await readStatementFile(fd.get('file'))
  const errors: Record<string, string> = {}
  if ('error' in read) errors.file = read.error
  if (!account) errors.account = 'Номер счёта: от 5 до 34 цифр и латинских букв'
  return 'error' in read || !account
    ? { state: { errors } }
    : { account, file: read.file }
}

/** Строки файла против того, что уже есть в базе. */
async function rowsOf(file: StatementFile, account: string, map: ColumnMap) {
  const days = new Set<string>()
  for (const { cells } of file.rows) {
    const day = readMoment(cells[map.date ?? -1] ?? null)?.day
    if (day) days.add(day)
  }
  const [contracts, known] = await Promise.all([
    statementContracts(),
    knownPayments(account, [...days]),
  ])
  return {
    contracts,
    rows: readStatement(file.rows, map, {
      contracts,
      known,
      today: todayTashkent(),
    }),
  }
}

/** Прочитать выписку и показать строки. Ничего не записывает. */
export async function previewStatement(fd: FormData): Promise<StatementState> {
  await requireRight('statements.import')
  const { account, file, state } = await readForm(fd)
  if (!file) return state
  const columns = columnOptions(file.sheet, file.header)
  // Столбцов в форме ещё нет — берём прошлый выбор или догадку.
  const map = fd.has('columns')
    ? readColumns(json(fd, 'columns'), columns.length)
    : applySaved(file.sheet[file.header] ?? [], await lastColumns(account))
  if (!map) return { error: 'Столбцы не читаются — выберите файл заново' }

  const [same] = await getDb()
    .select({
      createdAt: statementImports.createdAt,
      createdBy: statementImports.createdBy,
      account: statementImports.account,
    })
    .from(statementImports)
    .where(eq(statementImports.checksum, file.checksum))
    // Под этим счётом — важнее, чем последняя.
    .orderBy(
      desc(eq(statementImports.account, account)),
      desc(statementImports.createdAt),
    )
    .limit(1)
  const errors = columnErrors(map)
  const ready = !Object.keys(errors).length
  return {
    ...(ready ? { ok: true } : { errors }),
    preview: {
      columns,
      map,
      checksum: file.checksum,
      before: !same
        ? ''
        : `Этот файл уже загружали: ${formatMoment(same.createdAt)}, ${same.createdBy}. ${
            same.account === account
              ? 'Внесённые строки второй раз не добавятся.'
              : `Тогда указали другой счёт — ${same.account}. Проверьте номер: по нему отличаем внесённое.`
          }`,
      ...(ready
        ? await rowsOf(file, account, map)
        : { rows: [], contracts: [] }),
    },
  }
}

/**
 * Загрузка, которую уже записала эта форма: двойной клик, потерянный ответ.
 * Успех — только если прислали то же самое: другой файл или новые отметки в ту
 * запись не вошли, и молчать об этом нельзя.
 */
async function repeated(
  requestKey: string,
  sent: { account: string; checksum: string; map: ColumnMap; picks: Picks },
): Promise<StatementState | null> {
  const rows = await getDb()
    .select({
      amount: statementRows.amount,
      line: statementRows.line,
      contractId: statementRows.contractId,
      account: statementImports.account,
      checksum: statementImports.checksum,
      columns: statementImports.columns,
    })
    .from(statementImports)
    .innerJoin(statementRows, eq(statementRows.importId, statementImports.id))
    .where(
      and(
        eq(statementImports.requestKey, requestKey),
        eq(statementRows.result, 'imported'),
      ),
    )
  if (!rows.length) return null
  const [{ account, checksum, columns }] = rows
  const same =
    account === sent.account &&
    checksum === sent.checksum &&
    COLUMN_KEYS.every((key) => columns[key]?.index === sent.map[key]) &&
    rows.length === sent.picks.size &&
    rows.every((r) => sent.picks.get(r.line)?.contractId === r.contractId)
  return same
    ? { ok: true, message: `${summary(rows)} уже внесены прошлой отправкой` }
    : {
        stale: true,
        error: `${summary(rows)} записаны прошлой отправкой. Эта от неё отличается и не внесена: проверьте строки ещё раз`,
      }
}

const summary = (rows: { amount: string | null }[]) =>
  `Поступления: ${rows.length} на ${formatSum(sumMoney(rows.map((r) => Number(r.amount))))}`

type Picks = Map<number, { contractId: string; force: boolean }>

/** Отмеченные строки: номер → договор и «это не дубль». */
function readPicks(value: unknown): Picks | null {
  if (!Array.isArray(value)) return null
  const picks: Picks = new Map()
  for (const pick of value) {
    if (!Array.isArray(pick)) return null
    const [line, contractId, force] = pick
    if (!Number.isInteger(line) || picks.has(line)) return null
    if (typeof contractId !== 'string') return null
    picks.set(line, { contractId, force: force === true })
  }
  return picks
}

/**
 * Внести отмеченные строки авансом их договоров: все или ни одной. Дата и сумма
 * — из файла, который читаем заново; из формы — только какие строки и куда.
 */
export async function importStatement(fd: FormData): Promise<StatementState> {
  const user = await requireRight('statements.import')
  const requestKey = text(fd, 'requestKey', 36)
  if (!isUuid(requestKey)) {
    return { error: 'Форма устарела — обновите страницу' }
  }
  const { account, file, state } = await readForm(fd)
  if (!file) return state
  const map = readColumns(
    json(fd, 'columns'),
    columnOptions(file.sheet, file.header).length,
  )
  const picks = readPicks(json(fd, 'rows'))
  if (!map || !picks) {
    return { error: 'Форма не читается — выберите файл заново' }
  }
  const errors = columnErrors(map)
  if (Object.keys(errors).length) return { errors }
  if (!picks.size) return { error: 'Отметьте хотя бы одну строку' }
  const sent = { account, checksum: file.checksum, map, picks }
  const before = await repeated(requestKey, sent)
  if (before) {
    refreshMoney()
    return before
  }
  if (text(fd, 'checksum', 64) !== file.checksum) return CHANGED

  const { rows, contracts } = await rowsOf(file, account, map)
  const known = new Set(contracts.map((c) => c.id))
  const importId = crypto.randomUUID()
  const chosen = []
  for (const row of rows) {
    const pick = picks.get(row.line)
    if (!pick) continue
    // Готовой строка была на экране: раз теперь нет, её успели внести.
    if (!canImport(row.status) || !row.day || !row.amount) return STALE
    if (!known.has(pick.contractId)) {
      return { error: `Строка ${row.line}: выберите договор` }
    }
    if (looksRepeated(row, pick.contractId) && !pick.force) return STALE
    chosen.push({
      ...row,
      ...pick,
      day: row.day,
      amount: row.amount,
      paymentId: crypto.randomUUID(),
    })
  }
  if (chosen.length !== picks.size) {
    return { error: 'Форма не читается — выберите файл заново' }
  }

  const taken = new Map(chosen.map((c) => [c.line, c]))
  const db = getDb()
  try {
    await writeAs(user, [
      lockAccount(account),
      lockContracts([...new Set(chosen.map((c) => c.contractId))]),
      nothingRepeated(account, chosen),
      db.insert(statementImports).values({
        id: importId,
        fileName: file.name,
        checksum: file.checksum,
        account,
        columns: saveColumns(file.sheet[file.header] ?? [], map),
        requestKey,
        createdBy: user.name,
      }),
      db.insert(payments).values(
        chosen.map((c) => ({
          id: c.paymentId,
          contractId: c.contractId,
          amount: c.amount,
          // Нет времени в файле — начало дня по Ташкенту.
          paidAt: new Date(`${c.day}T${c.time || '00:00'}:00+05:00`),
          comment: [c.ref && `№ ${c.ref}`, c.purpose]
            .filter(Boolean)
            .join('. ')
            .slice(0, 500),
          requestKey: crypto.randomUUID(),
          createdBy: user.name,
        })),
      ),
      db.insert(statementRows).values(
        rows.map((row) => {
          const c = taken.get(row.line)
          return {
            importId,
            line: row.line,
            account,
            ref: row.ref,
            day: row.day,
            amount: row.amount,
            payer: row.payer,
            purpose: row.purpose,
            note: row.note,
            result: c ? ('imported' as const) : row.status,
            contractId: c?.contractId ?? row.contractId,
            paymentId: c?.paymentId ?? null,
          }
        }),
      ),
    ])
  } catch (err) {
    if (
      !isRepeated(err) &&
      !isUniqueViolation(err, STATEMENT_REQUEST_INDEX) &&
      !isUniqueViolation(err, STATEMENT_OPERATION_INDEX)
    ) {
      throw err
    }
    refreshMoney()
    return (await repeated(requestKey, sent)) ?? STALE
  }
  refreshMoney()
  return { ok: true, message: `${summary(chosen)} внесены в аванс договоров` }
}
