import 'server-only'
import { sql } from 'drizzle-orm'
import type { BatchItem, BatchResponse } from 'drizzle-orm/batch'
import { getDb } from '@/db'
import type { SessionUser } from '@/lib/roles'

type Actor = Pick<SessionUser, 'id' | 'name'>

/** Автор до конца транзакции (true): в соединении из пула он не останется. */
export const setActor = (user: Actor) =>
  sql`select set_config('app.actor_id', ${user.id}, true), set_config('app.actor', ${user.name}, true)`

/**
 * Записать одной транзакцией от имени пользователя: его имя триггеры базы
 * поставят в журнал изменений. Действия пишут в журналируемые таблицы только
 * так, даже одним запросом, иначе у правки не будет автора.
 */
export async function writeAs<
  U extends BatchItem<'pg'>,
  T extends Readonly<[U, ...U[]]>,
>(user: Actor, queries: T): Promise<BatchResponse<T>> {
  const db = getDb()
  const [, ...results] = await db.batch([
    db.execute(setActor(user)),
    ...queries,
  ])
  // Без первого запроса порядок ответов — как у queries; вывести это тип
  // `BatchResponse` не умеет.
  return results as BatchResponse<T>
}
