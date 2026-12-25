import 'server-only'
import { sql } from 'drizzle-orm'
import { getDb } from '@/db'
import { bookingMaterials } from '@/db/schema'
import type { AttachedFile } from '@/lib/files'

/**
 * Файл уже стоит в какой-то версии. Путь приходит из формы, поэтому второй
 * раз его не принимаем: иначе чужой файл можно было бы открыть или удалить
 * через свою бронь.
 */
export async function materialTaken(file: Pick<AttachedFile, 'pathname'>) {
  const [row] = await getDb()
    .select({ id: bookingMaterials.id })
    .from(bookingMaterials)
    .where(sql`${bookingMaterials.file}->>'pathname' = ${file.pathname}`)
    .limit(1)
  return Boolean(row)
}
