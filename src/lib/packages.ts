const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

/** Похоже на id из базы: с другим значением запрос упал бы. */
export const isUuid = (value: string) => UUID.test(value)

/** Строка состава пакета. */
export interface PackageItem {
  formatId: string
  /** В единицах формата. */
  quantity: number
  /** Чем строка отличается от такой же: «Mobile», «Desktop». */
  note: string
}

export const MAX_PACKAGE_ITEMS = 30
const MAX_QUANTITY = 1_000_000

type ReadItems =
  | { ok: true; items: PackageItem[] }
  | { ok: false; errors: Record<string, string> }

const parseRows = (raw: string): unknown[] => {
  try {
    const rows: unknown = JSON.parse(raw)
    return Array.isArray(rows) ? rows : []
  } catch {
    return []
  }
}

const asText = (value: unknown) => (typeof value === 'string' ? value : '')

/**
 * Состав пакета из формы: JSON-массив строк. Ошибки — по строкам, ключами
 * `items.<номер>.<поле>`, чтобы форма показала их у нужного поля.
 */
export function readPackageItems(raw: string): ReadItems {
  const rows = parseRows(raw)
  if (rows.length === 0) {
    return { ok: false, errors: { items: 'Добавьте хотя бы одну позицию' } }
  }
  if (rows.length > MAX_PACKAGE_ITEMS) {
    return {
      ok: false,
      errors: { items: `Не больше ${MAX_PACKAGE_ITEMS} позиций в пакете` },
    }
  }

  const errors: Record<string, string> = {}
  const seen = new Set<string>()
  const items = rows.map((row, i) => {
    const r = (row ?? {}) as Record<string, unknown>
    const formatId = asText(r.formatId)
    const typed = asText(r.quantity).replace(/\s/g, '')
    const quantity = /^\d+$/.test(typed) ? Number(typed) : 0
    const note = asText(r.note).trim().replace(/\s+/g, ' ').slice(0, 100)

    if (!isUuid(formatId)) {
      errors[`items.${i}.formatId`] = 'Выберите позицию прайса'
    } else {
      const key = `${formatId}|${note.toLowerCase()}`
      if (seen.has(key)) {
        errors[`items.${i}.formatId`] =
          'Позиция уже есть — измените её количество или добавьте пометку'
      }
      seen.add(key)
    }
    if (quantity < 1 || quantity > MAX_QUANTITY) {
      errors[`items.${i}.quantity`] = 'Целое число от 1 до 1 000 000'
    }
    return { formatId, quantity, note }
  })
  return Object.keys(errors).length
    ? { ok: false, errors }
    : { ok: true, items }
}

/** «1 статья», «300 × 1000 vCPM»; у формата без единицы — «3 шт.». */
export const unitCount = (quantity: number, unit: string) => {
  const n = quantity.toLocaleString('ru-RU')
  if (!unit) return `${n} шт.`
  return quantity === 1 ? unit : `${n} × ${unit}`
}
