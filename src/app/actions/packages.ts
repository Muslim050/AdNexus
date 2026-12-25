'use server'

import { revalidatePath } from 'next/cache'
import { eq, inArray, max } from 'drizzle-orm'
import { getDb } from '@/db'
import { packageItems, packages, placementFormats, prices } from '@/db/schema'
import { requireRole } from '@/lib/auth'
import { packagePrices } from '@/lib/data/packages'
import { formatDay } from '@/lib/dates'
import {
  isUniqueViolation,
  newPriceField,
  text,
  type FormState,
} from '@/lib/forms'
import { isUuid, readPackageItems, type PackageItem } from '@/lib/packages'
import { isRepeatedPrice } from '@/lib/pricing'
import { EDITORS } from '@/lib/roles'

/** Поля пакета из формы — общие для создания и правки. */
function readPackage(fd: FormData) {
  const errors: Record<string, string> = {}
  const values = {
    name: text(fd, 'name', 120),
    description: text(fd, 'description', 2000),
  }
  if (!values.name) errors.name = 'Укажите название пакета'
  const read = readPackageItems(String(fd.get('items') ?? ''))
  const newPrice = newPriceField(fd, errors)
  if (!read.ok) Object.assign(errors, read.errors)
  if (!read.ok || Object.keys(errors).length) {
    return { ok: false as const, errors }
  }
  return { ok: true as const, values, items: read.items, newPrice }
}

/**
 * Ошибки строк, чей формат нельзя поставить в пакет: его нет или он отключён.
 * Отключённый, который уже стоит в пакете (`current`), оставить можно.
 */
async function formatErrors(items: PackageItem[], current: string[] = []) {
  const found = await getDb()
    .select({ id: placementFormats.id, isActive: placementFormats.isActive })
    .from(placementFormats)
    .where(
      inArray(
        placementFormats.id,
        items.map((i) => i.formatId),
      ),
    )
  const allowed = new Set([
    ...found.filter((f) => f.isActive).map((f) => f.id),
    ...current,
  ])
  const errors: Record<string, string> = {}
  items.forEach((item, i) => {
    if (!allowed.has(item.formatId)) {
      errors[`items.${i}.formatId`] = 'Позиция отключена или не найдена'
    }
  })
  return Object.keys(errors).length ? errors : null
}

const itemRows = (packageId: string, items: PackageItem[]) =>
  items.map((item, position) => ({ ...item, packageId, position }))

function refresh() {
  revalidatePath('/directory/packages')
}

const NAME_TAKEN: FormState = { errors: { name: 'Такой пакет уже есть' } }

export async function createPackage(
  _prev: FormState,
  fd: FormData,
): Promise<FormState> {
  const user = await requireRole(EDITORS)
  const read = readPackage(fd)
  if (!read.ok) return { errors: read.errors }

  const db = getDb()
  const [[{ last }], errors] = await Promise.all([
    db.select({ last: max(packages.position) }).from(packages),
    formatErrors(read.items),
  ])
  if (errors) return { errors }

  const id = crypto.randomUUID()
  try {
    await db.batch([
      db
        .insert(packages)
        .values({ ...read.values, id, position: (last ?? 0) + 1 }),
      db.insert(packageItems).values(itemRows(id, read.items)),
      ...(read.newPrice
        ? [
            db.insert(prices).values({
              ...read.newPrice,
              packageId: id,
              createdBy: user.name,
            }),
          ]
        : []),
    ])
  } catch (err) {
    if (isUniqueViolation(err)) return NAME_TAKEN
    throw err
  }

  refresh()
  return { ok: true, message: `Пакет «${read.values.name}» добавлен` }
}

/** Правка пакета: состав заменяется целиком, новая цена добавляется строкой. */
export async function updatePackage(
  _prev: FormState,
  fd: FormData,
): Promise<FormState> {
  const user = await requireRole(EDITORS)
  const id = text(fd, 'id', 36)
  if (!isUuid(id)) return { error: 'Пакет не найден' }
  const read = readPackage(fd)
  if (!read.ok) return { errors: read.errors }

  const db = getDb()
  const [[existing], current, priced] = await Promise.all([
    db
      .select({ id: packages.id })
      .from(packages)
      .where(eq(packages.id, id))
      .limit(1),
    db
      .select({ formatId: packageItems.formatId })
      .from(packageItems)
      .where(eq(packageItems.packageId, id)),
    packagePrices(id),
  ])
  if (!existing) return { error: 'Пакет не найден' }
  const errors = await formatErrors(
    read.items,
    current.map((i) => i.formatId),
  )
  if (errors) return { errors }

  // Повтор отправки после обрыва связи вторую строку не добавляет.
  const { newPrice } = read
  const addPrice = newPrice && !isRepeatedPrice(priced, newPrice)

  try {
    await db.batch([
      // Первой: держит строку пакета, и две правки меняют состав по очереди.
      db
        .update(packages)
        .set({ ...read.values, isActive: fd.get('isActive') === 'on' })
        .where(eq(packages.id, id)),
      db.delete(packageItems).where(eq(packageItems.packageId, id)),
      db.insert(packageItems).values(itemRows(id, read.items)),
      ...(addPrice
        ? [
            db
              .insert(prices)
              .values({ ...newPrice, packageId: id, createdBy: user.name }),
          ]
        : []),
    ])
  } catch (err) {
    if (isUniqueViolation(err)) return NAME_TAKEN
    throw err
  }

  refresh()
  return {
    ok: true,
    message: addPrice
      ? `Пакет «${read.values.name}» сохранён, новая цена — с ${formatDay(newPrice.validFrom)}`
      : `Пакет «${read.values.name}» сохранён`,
  }
}
