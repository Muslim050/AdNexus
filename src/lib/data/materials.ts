import 'server-only'
import { eq, sql } from 'drizzle-orm'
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
