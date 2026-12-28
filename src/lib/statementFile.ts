import 'server-only'
import { createHash } from 'node:crypto'
import { readSheet } from 'read-excel-file/universal-single-thread'
import {
  MAX_STATEMENT_BYTES,
  MAX_STATEMENT_ROWS,
  dataRows,
  headerIndex,
  type Cell,
} from './statement'
import { checkXlsx } from './xlsxLimits'

export interface StatementFile {
  name: string
  checksum: string
  sheet: Cell[][]
  /** Строка заголовков, с нуля; −1 — её нет, все строки — операции. */
  header: number
  rows: ReturnType<typeof dataRows>
}

/** Причина отказа — человеку, у поля файла. */
const REFUSED: Record<string, string> = {
  XLS_FILE_NOT_SUPPORTED:
    'Это старый формат .xls. Откройте файл в Excel и сохраните как .xlsx',
  FILE_NOT_SUPPORTED: 'Это не файл Excel. Нужен .xlsx',
  INVALID_ZIP: 'Файл повреждён. Скачайте выписку из банка ещё раз',
  NO_DATA: 'Файл пустой',
}

/** Первый лист `.xlsx`; не читается — `error`. */
export async function readStatementFile(
  value: FormDataEntryValue | null,
): Promise<{ file: StatementFile } | { error: string }> {
  if (!(value instanceof File) || !value.name) {
    return { error: 'Выберите файл выписки' }
  }
  if (!value.size) return { error: REFUSED.NO_DATA }
  if (value.size > MAX_STATEMENT_BYTES) {
    return { error: 'Файл больше 900 КБ. Выгрузите выписку за меньший период' }
  }
  const bytes = Buffer.from(await value.arrayBuffer())
  const isZip = bytes.subarray(0, 2).toString('latin1') === 'PK'
  const size = isZip ? checkXlsx(bytes) : 'ok'
  if (size === 'broken') return { error: REFUSED.INVALID_ZIP }
  if (size === 'huge') {
    return {
      error:
        'Таблица слишком большая. Скопируйте только строки выписки в новый файл Excel',
    }
  }
  let sheet: Cell[][]
  try {
    // Этот вход распаковывает по оглавлению архива — тому же, что проверили.
    sheet = await readSheet(bytes)
  } catch (err) {
    const code = (err as { code?: string }).code ?? ''
    // Файл прислал человек: что бы в нём ни было, это не сбой сервера. След
    // оставляем без текста ошибки: в нём бывает содержимое ячеек.
    if (!REFUSED[code]) {
      const { name, stack } = err as Error
      console.error(
        'Выписка не читается',
        name,
        stack?.split('\n    at ').slice(1, 4),
      )
    }
    return {
      error:
        REFUSED[code] ??
        'Файл не читается. Откройте его в Excel и сохраните как .xlsx',
    }
  }
  const header = headerIndex(sheet)
  const rows = dataRows(sheet, header)
  if (!rows.length) return { error: 'В файле нет строк с операциями' }
  if (rows.length > MAX_STATEMENT_ROWS) {
    return {
      error: `В файле больше ${MAX_STATEMENT_ROWS} строк. Выгрузите выписку за меньший период`,
    }
  }
  return {
    file: {
      name: value.name.slice(0, 200),
      checksum: createHash('sha256').update(bytes).digest('hex'),
      sheet,
      header,
      rows,
    },
  }
}
