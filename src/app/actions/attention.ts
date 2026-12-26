'use server'

import { and, eq, inArray, sql } from 'drizzle-orm'
import { revalidatePath } from 'next/cache'
import { getDb } from '@/db'
import { bookingEventReads, bookingEvents } from '@/db/schema'
import { requireRight } from '@/lib/auth'
import type { FormState } from '@/lib/forms'
import { uuids } from '@/lib/packages'

/**
 * «Понятно» у переносов: убрать их из своего списка дел. Отметка личная и
 * ничего о публикации не говорит, поэтому чья она, здесь не важно.
 */
export async function readMoves(ids: string[]): Promise<FormState> {
  const user = await requireRight('bookings.status')
  // Показываем по пять; длинный список бывает только у поддельного запроса.
  const events = uuids(ids).slice(0, 50)
  if (events.length) {
    const db = getDb()
    await db
      .insert(bookingEventReads)
      .select(
        db
          .select({
            eventId: bookingEvents.id,
            userId: sql<string>`${user.id}::uuid`.as('user_id'),
            readAt: sql<Date>`now()`.as('read_at'),
          })
          .from(bookingEvents)
          .where(
            and(
              inArray(bookingEvents.id, events),
              eq(bookingEvents.kind, 'moved'),
            ),
          ),
      )
      .onConflictDoNothing()
  }
  // Колокольчик — в общем каркасе, он на каждой странице.
  revalidatePath('/', 'layout')
  return { ok: true }
}
