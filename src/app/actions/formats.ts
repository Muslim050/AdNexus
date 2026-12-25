'use server'

import { revalidatePath } from 'next/cache'
import { and, eq, max, ne, sql } from 'drizzle-orm'
import { del } from '@vercel/blob'
import { getDb } from '@/db'
import { bookings, placementFormats, prices } from '@/db/schema'
import { requireRole } from '@/lib/auth'
import { formatPrices, lockFormat } from '@/lib/data/formats'
import { formatDay } from '@/lib/dates'
import { parseAttachedFiles } from '@/lib/files'
import { isFormatKind } from '@/lib/formats'
import {
  dateField,
  isUniqueViolation,
  numberField,
  text,
  type FormState,
} from '@/lib/forms'
import { isPaletteColor } from '@/lib/palette'
import { isRepeatedPrice } from '@/lib/pricing'
import { EDITORS } from '@/lib/roles'

/** Целое от 1; пустое поле — 1. */
function countField(fd: FormData, key: string, max: number): number | false {
  if (!text(fd, key, 32)) return 1
  const value = numberField(fd, key, { integer: true, max })
  return value === false || value < 1 ? false : value
}

/** Канал и раздел — свободный ввод: лишние пробелы не делают их новыми. */
const label = (fd: FormData, key: string) =>
  text(fd, key, 60).replace(/\s+/g, ' ')

/** Поля формата из формы — общие для создания и правки. */
function readFormat(fd: FormData) {
  const kind = text(fd, 'kind', 10)
  const isSlot = kind === 'slot'
  const values = {
    name: text(fd, 'name', 120),
    category: label(fd, 'category'),
    // У услуги нет времени выхода — нет и места в канале.
    channel: (isSlot && label(fd, 'channel')) || null,
    unit: text(fd, 'unit', 60),
    color: text(fd, 'color', 7),
    description: text(fd, 'description', 2000),
    includes: text(fd, 'includes', 4000),
    media: parseAttachedFiles(fd.get('media'), 'formats', 10),
  }
  const impressions = numberField(fd, 'impressions', { integer: true })
  const price = numberField(fd, 'pricePerImpression', { max: 1e10 })
  const slotsPerUnit = isSlot ? countField(fd, 'slotsPerUnit', 1000) : 1
  const minQuantity = countField(fd, 'minQuantity', 1e6)
  // Пустая цена — прайс не меняем.
  const typedPrice = text(fd, 'price', 32)
  const newPrice = numberField(fd, 'price')
  const validFrom = dateField(fd, 'validFrom')

  const errors: Record<string, string> = {}
  if (!values.name) errors.name = 'Укажите название формата'
  if (!isPaletteColor(values.color)) errors.color = 'Выберите цвет'
  if (impressions === false) errors.impressions = 'Целое число показов'
  if (price === false) errors.pricePerImpression = 'Сумма — число, например 150'
  if (!isFormatKind(kind)) errors.kind = 'Выберите, публикация это или услуга'
  if (slotsPerUnit === false) errors.slotsPerUnit = 'Целое число от 1 до 1000'
  if (minQuantity === false) errors.minQuantity = 'Целое число от 1'
  if (typedPrice) {
    if (!newPrice) errors.price = 'Цена больше нуля — или оставьте поле пустым'
    if (!validFrom) errors.validFrom = 'Укажите, с какой даты действует цена'
  } else if (validFrom) {
    errors.price = 'Впишите цену — или очистите дату'
  }
  if (
    Object.keys(errors).length ||
    impressions === false ||
    price === false ||
    slotsPerUnit === false ||
    minQuantity === false ||
    !isFormatKind(kind)
  ) {
    return { ok: false as const, errors }
  }
  return {
    ok: true as const,
    newPrice:
      typedPrice && newPrice && validFrom
        ? { price: newPrice.toFixed(2), validFrom }
        : null,
    values: {
      ...values,
      kind,
      slotsPerUnit,
      minQuantity,
      impressions,
      pricePerImpression: price.toFixed(2),
    },
  }
}

/** Цены и форматы читает форма брони — она есть в трёх разделах. */
function refresh() {
  revalidatePath('/directory')
  revalidatePath('/today')
  revalidatePath('/calendar')
  revalidatePath('/orders')
}

/**
 * Канал сравнивается буква в букву, поэтому «telegram основной» пишем так же,
 * как у форматов, где он уже есть: иначе занятое место не заметим.
 */
async function sameSpelling(channel: string | null, exceptId?: string) {
  if (!channel) return null
  const [known] = await getDb()
    .select({ channel: placementFormats.channel })
    .from(placementFormats)
    .where(
      and(
        sql`lower(${placementFormats.channel}) = lower(${channel})`,
        exceptId ? ne(placementFormats.id, exceptId) : undefined,
      ),
    )
    .orderBy(placementFormats.position)
    .limit(1)
  return known?.channel ?? channel
}

const LOCKED = 'У формата есть брони — для другого места заведите новый формат'

export async function createFormat(
  _prev: FormState,
  fd: FormData,
): Promise<FormState> {
  const user = await requireRole(EDITORS)
  const read = readFormat(fd)
  if (!read.ok) return { errors: read.errors }

  const db = getDb()
  const [[{ last }], channel] = await Promise.all([
    db.select({ last: max(placementFormats.position) }).from(placementFormats),
    sameSpelling(read.values.channel),
  ])

  const id = crypto.randomUUID()
  try {
    await db.batch([
      db
        .insert(placementFormats)
        .values({ ...read.values, id, channel, position: (last ?? 0) + 1 }),
      ...(read.newPrice
        ? [
            db
              .insert(prices)
              .values({ ...read.newPrice, formatId: id, createdBy: user.name }),
          ]
        : []),
    ])
  } catch (err) {
    if (isUniqueViolation(err)) {
      return { errors: { name: 'Такой формат уже есть' } }
    }
    throw err
  }

  refresh()
  return { ok: true, message: `Формат «${read.values.name}» добавлен` }
}

/**
 * Правка формата. Новая цена добавляется строкой прайса, прежние остаются.
 * Убранные из превью файлы удаляем из Blob.
 */
export async function updateFormat(
  _prev: FormState,
  fd: FormData,
): Promise<FormState> {
  const user = await requireRole(EDITORS)
  const id = text(fd, 'id', 36)
  const read = readFormat(fd)
  if (!read.ok) return { errors: read.errors }

  const db = getDb()
  const [[existing], priced, spelled] = await Promise.all([
    db
      .select({
        media: placementFormats.media,
        channel: placementFormats.channel,
        kind: placementFormats.kind,
        slotsPerUnit: placementFormats.slotsPerUnit,
      })
      .from(placementFormats)
      .where(eq(placementFormats.id, id))
      .limit(1),
    formatPrices(id),
    sameSpelling(read.values.channel, id),
  ])
  if (!existing) return { error: 'Формат не найден' }

  const typed = read.values.channel
  const values = {
    ...read.values,
    channel: typed === existing.channel ? typed : spelled,
  }
  // Канал записан в бронях, а вид и число выходов решают, что в них продано:
  // у формата с бронями они не меняются.
  const samePlace = and(
    sql`${placementFormats.channel} is not distinct from ${values.channel}::text`,
    eq(placementFormats.kind, values.kind),
    eq(placementFormats.slotsPerUnit, values.slotsPerUnit),
  )
  // Повтор отправки после обрыва связи вторую строку не добавляет.
  const { newPrice } = read
  const addPrice = newPrice && !isRepeatedPrice(priced, newPrice)

  try {
    // Условие — в самом запросе: бронь могла появиться, пока форма открыта.
    const [, updated] = await db.batch([
      lockFormat(id, 'update'),
      db
        .update(placementFormats)
        .set({ ...values, isActive: fd.get('isActive') === 'on' })
        .where(
          and(
            eq(placementFormats.id, id),
            sql`((${samePlace}) or not exists (select 1 from ${bookings} b where b.format_id = ${id}::uuid))`,
          ),
        )
        .returning({ id: placementFormats.id }),
      ...(addPrice
        ? [
            // Из самого формата: правка выше не прошла — нет и новой цены.
            // Сырой SQL: seq заполняет база, а insert().select() требует его.
            db.execute(sql`
              insert into ${prices} (format_id, price, valid_from, created_by)
              select ${placementFormats.id}, ${newPrice.price}::numeric,
                ${newPrice.validFrom}::date, ${user.name}
              from ${placementFormats}
              where ${placementFormats.id} = ${id}::uuid and ${samePlace}
            `),
          ]
        : []),
    ])
    if (!updated.length) {
      return {
        errors:
          existing.kind !== values.kind
            ? { kind: LOCKED }
            : existing.channel !== values.channel
              ? { channel: LOCKED }
              : { slotsPerUnit: LOCKED },
      }
    }
  } catch (err) {
    if (isUniqueViolation(err)) {
      return { errors: { name: 'Такой формат уже есть' } }
    }
    throw err
  }

  const kept = new Set(read.values.media.map((f) => f.pathname))
  const removed = existing.media
    .map((f) => f.pathname)
    .filter((p) => !kept.has(p))
  if (removed.length) {
    try {
      await del(removed)
    } catch (err) {
      console.error('Не удалось удалить превью из Blob', removed, err)
    }
  }

  refresh()
  return {
    ok: true,
    message: addPrice
      ? `Формат «${values.name}» сохранён, новая цена — с ${formatDay(newPrice.validFrom)}`
      : `Формат «${values.name}» сохранён`,
  }
}
