import 'server-only'
import { eq, inArray, sql, type SQL } from 'drizzle-orm'
import { getDb } from '@/db'
import { bookingMaterials, bookings } from '@/db/schema'
import type { AttachedFile } from '@/lib/files'

/**
 * Бронь, в версиях которой файл уже стоит. Путь приходит из формы, поэтому
 * второй раз его не принимаем: иначе чужой файл можно было бы открыть или
 * удалить через свою бронь. Гонку закрывает уникальный индекс.
 */
export async function materialOwner(file: Pick<AttachedFile, 'pathname'>) {
  const [row] = await getDb()
    .select({
      formatId: bookings.formatId,
      date: bookings.date,
      time: bookings.time,
      advertiserId: bookings.advertiserId,
      createdBy: bookings.createdBy,
    })
    .from(bookingMaterials)
    .innerJoin(bookings, eq(bookings.id, bookingMaterials.bookingId))
    .where(sql`${bookingMaterials.file}->>'pathname' = ${file.pathname}`)
    .limit(1)
  return row ?? null
}

/** Какие из файлов уже стоят в версиях материалов — для заказа целиком. */
export async function usedMaterials(paths: string[]): Promise<Set<string>> {
  if (!paths.length) return new Set()
  const pathname = sql<string>`${bookingMaterials.file}->>'pathname'`
  const rows = await getDb()
    .select({ pathname })
    .from(bookingMaterials)
    .where(inArray(pathname, paths))
  return new Set(rows.map((r) => r.pathname))
}

/**
 * Первый запрос батча: держит строку брони до конца транзакции. Факт, новая
 * версия и решение по ней идут по очереди, и следующий запрос видит итог
 * предыдущего, а не снимок до него.
 */
export const lockBooking = (id: string | SQL) =>
  getDb()
    .select({ id: bookings.id })
    .from(bookings)
    .where(eq(bookings.id, id))
    .for('update')
