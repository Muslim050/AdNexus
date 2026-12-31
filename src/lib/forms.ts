/** Ответ серверного действия формы: ошибки по полям или успех. */
export interface FormState {
  ok?: boolean
  /** Сообщение для тоста при успехе. */
  message?: string
  /** Что записали — чтобы открыть его карточку. */
  id?: string
  /** Ошибка формы целиком — не привязана к полю. */
  error?: string
  errors?: Record<string, string>
}

export const text = (fd: FormData, key: string, max = 500) =>
  String(fd.get(key) ?? '')
    .trim()
    .slice(0, max)

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

/** Дата из `<input type="date">`: 'YYYY-MM-DD' или пусто. */
export function dateField(fd: FormData, key: string): string | null | false {
  const value = text(fd, key, 10)
  if (!value) return null
  if (!ISO_DATE.test(value) || Number.isNaN(Date.parse(value))) return false
  return value
}

/** Процент 0–100 с запятой или точкой; пусто — 0, неверно — false. */
export const percentField = (fd: FormData, key: string) =>
  readPercent(text(fd, key, 10))

/** То же из строки: форма считает той же скидкой, что и сервер. */
export function readPercent(typed: string): number | false {
  const raw = typed.replace(',', '.').replace('%', '').trim()
  if (!raw) return 0
  const value = Number(raw)
  if (!Number.isFinite(value) || value < 0 || value > 100) return false
  return Math.round(value * 100) / 100
}

/** '12.50' → '12,5 %', '0.00' → '—'. */
export function formatPercent(value: string | number | null | undefined) {
  const n = Number(value ?? 0)
  if (!n) return '—'
  return `${n.toLocaleString('ru-RU', { maximumFractionDigits: 2 })} %`
}

/** Неотрицательное число с пробелами, запятой или точкой; пусто — 0, неверно — false. */
export function numberField(
  fd: FormData,
  key: string,
  { integer = false, max = 1e13 } = {},
): number | false {
  const raw = text(fd, key, 32)
    .replace(/[\s\u00a0]/g, '')
    .replace(',', '.')
  if (!raw) return 0
  const value = Number(raw)
  if (!Number.isFinite(value) || value < 0 || value > max) return false
  if (integer && !Number.isInteger(value)) return false
  return integer ? value : Math.round(value * 100) / 100
}

/**
 * Новая строка прайса из полей `price` и `validFrom`. Обе пусты — null, прайс
 * не меняем. Ошибки дописывает в `errors`.
 */
export function newPriceField(fd: FormData, errors: Record<string, string>) {
  const typed = text(fd, 'price', 32)
  const price = numberField(fd, 'price')
  const validFrom = dateField(fd, 'validFrom')
  if (!typed) {
    if (validFrom) errors.price = 'Впишите цену — или очистите дату'
    return null
  }
  if (!price) errors.price = 'Цена больше нуля — или оставьте поле пустым'
  if (!validFrom) errors.validFrom = 'Укажите, с какой даты действует цена'
  return price && validFrom ? { price: price.toFixed(2), validFrom } : null
}

/** Сумма в сумах: «1 250 000 сум». */
export function formatSum(value: number | string | null | undefined) {
  const n = Number(value ?? 0)
  return `${n.toLocaleString('ru-RU', { maximumFractionDigits: 2 })} сум`
}

/** Хвост ответа: сколько вернулось в аванс. Ничего — пусто. */
export const returnedNote = (amount: string | number) =>
  Number(amount) ? `, ${formatSum(amount)} — в авансе договора` : ''

/** Сумма, которую нельзя разорвать переносом перед «сум». */
export const solidSum = (value: number | string) =>
  formatSum(value).replaceAll(' ', '\u00a0')

export const isEmail = (value: string) =>
  /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)

/** Ошибка Postgres с этим кодом, в том числе внутри обёртки Drizzle. */
function pgError(err: unknown, wanted: string) {
  let e: unknown = err
  for (let i = 0; i < 3 && e; i++) {
    const found = e as { code?: string; constraint?: string; cause?: unknown }
    if (found.code === wanted) return found
    e = found.cause
  }
  return null
}

/** Нарушение уникальности — код 23505. С именем индекса — только его. */
export function isUniqueViolation(err: unknown, index?: string): boolean {
  const found = pgError(err, '23505')
  return !!found && (!index || found.constraint === index)
}

/** Ошибка Postgres с этим кодом. */
export const hasPgCode = (err: unknown, code: string): boolean =>
  !!pgError(err, code)

/** Строки, на которую ссылается запись, уже нет — код 23503. */
export const isForeignKeyViolation = (err: unknown): boolean =>
  !!pgError(err, '23503')
