'use server'

import { revalidatePath } from 'next/cache'
import { and, eq, inArray, max, ne, sql } from 'drizzle-orm'
import { getDb } from '@/db'
import { packageItems, packages, placementFormats, prices } from '@/db/schema'
import { requireRight } from '@/lib/auth'
import { writeAs } from '@/lib/data/audit'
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
  items.forEach((item) => {
    if (!allowed.has(item.formatId)) {
      errors[`items.${item.row}.formatId`] = 'Позиция отключена или не найдена'
    }
  })
  return Object.keys(errors).length ? errors : null
}

/** «Start» рядом со «START» — тот же пакет, а индекс в базе регистр различает. */
async function nameTaken(name: string, exceptId?: string) {
  const [same] = await getDb()
    .select({ id: packages.id })
    .from(packages)
    .where(
      and(
        sql`lower(${packages.name}) = lower(${name})`,
        exceptId ? ne(packages.id, exceptId) : undefined,
      ),
    )
    .limit(1)
  return !!same
}

const itemRows = (packageId: string, items: PackageItem[]) =>
  items.map(({ formatId, quantity, note }, position) => ({
    packageId,
    formatId,
    quantity,
    note,
    position,
  }))

function refresh() {
  revalidatePath('/directory/packages')
}

const CHANGED: FormState = {
  error:
    'Пакет изменился, пока форма была открыта: его сохранил кто-то другой или прошла ваша прошлая попытка. Закройте форму и проверьте карточку пакета',
}

const NAME_TAKEN: FormState = { errors: { name: 'Такой пакет уже есть' } }

export async function createPackage(
  _prev: FormState,
  fd: FormData,
): Promise<FormState> {
  const user = await requireRight('catalog.write')
  const read = readPackage(fd)
  if (!read.ok) return { errors: read.errors }

  const db = getDb()
  const [[{ last }], errors, taken] = await Promise.all([
    db.select({ last: max(packages.position) }).from(packages),
    formatErrors(read.items),
    nameTaken(read.values.name),
  ])
  if (taken) return NAME_TAKEN
  if (errors) return { errors }

  const id = crypto.randomUUID()
  try {
    await writeAs(user, [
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
  const user = await requireRight('catalog.write')
  const id = text(fd, 'id', 36)
  if (!isUuid(id)) return { error: 'Пакет не найден' }
  if (Number.isNaN(Date.parse(text(fd, 'version', 30)))) return CHANGED
  const read = readPackage(fd)
  if (!read.ok) return { errors: read.errors }

  const db = getDb()
  const [[existing], current, priced, taken] = await Promise.all([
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
    nameTaken(read.values.name, id),
  ])
  if (!existing) return { error: 'Пакет не найден' }
  if (taken) return NAME_TAKEN
  const errors = await formatErrors(
    read.items,
    current.map((i) => i.formatId),
  )
  if (errors) return { errors }

  // Та же цена с той же датой уже действует — вторая строка не нужна.
  const { newPrice } = read
  const addPrice = newPrice && !isRepeatedPrice(priced, newPrice)

  // Форма могла устареть: пишем, только если пакет в той же версии. Условие —
  // в самих запросах, первый держит строку пакета до конца батча.
  const version = text(fd, 'version', 30)
  const updatedAt = new Date()
  const saved = sql`exists (select 1 from ${packages} p where p.id = ${id}::uuid and p.updated_at = ${updatedAt.toISOString()}::timestamptz)`
  try {
    const [updated] = await writeAs(user, [
      db
        .update(packages)
        .set({
          ...read.values,
          isActive: fd.get('isActive') === 'on',
          updatedAt,
        })
        .where(
          and(
            eq(packages.id, id),
            // В базе микросекунды, в форме — миллисекунды.
            sql`date_trunc('milliseconds', ${packages.updatedAt}) = ${version}::timestamptz`,
          ),
        )
        .returning({ id: packages.id }),
      db.delete(packageItems).where(and(eq(packageItems.packageId, id), saved)),
      // Сырой SQL: условие нужно и вставке, а values() его не принимает.
      db.execute(sql`
        insert into ${packageItems} (package_id, format_id, quantity, note, position)
        select ${id}::uuid, i."formatId", i.quantity, i.note, i.position
        from jsonb_to_recordset(${JSON.stringify(itemRows(id, read.items))}::jsonb)
          as i("formatId" uuid, quantity integer, note text, position integer)
        where ${saved}
      `),
      ...(addPrice
        ? [
            db.execute(sql`
              insert into ${prices} (package_id, price, valid_from, created_by)
              select ${id}::uuid, ${newPrice.price}::numeric,
                ${newPrice.validFrom}::date, ${user.name}
              where ${saved}
            `),
          ]
        : []),
    ])
    if (!updated.length) {
      // Чтобы повторное открытие взяло уже свежий пакет.
      refresh()
      return CHANGED
    }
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
