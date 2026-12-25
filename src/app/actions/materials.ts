'use server'

import { revalidatePath } from 'next/cache'
import { and, desc, eq, sql } from 'drizzle-orm'
import { getDb } from '@/db'
import { bookingFacts, bookingMaterials, bookings } from '@/db/schema'
import { requireRole } from '@/lib/auth'
import { materialTaken } from '@/lib/data/materials'
import { plannedAt } from '@/lib/facts'
import { parseAttachedFile } from '@/lib/files'
import { isUniqueViolation, text, type FormState } from '@/lib/forms'
import { materialLocked, type MaterialStatus } from '@/lib/materials'
import { BOOKERS, EDITORS } from '@/lib/roles'

function refresh() {
  revalidatePath('/today')
  revalidatePath('/calendar')
  revalidatePath('/orders')
  revalidatePath('/facts')
}

const LOCKED = 'Публикация уже вышла — материал не меняем'

/**
 * Загрузить материал: каждая загрузка — новая версия, она ждёт согласования.
 * Рекламодатель загружает только в свою бронь и до выхода по плану.
 */
export async function uploadMaterial(
  _prev: FormState,
  fd: FormData,
): Promise<FormState> {
  const user = await requireRole(BOOKERS)
  const bookingId = text(fd, 'bookingId', 36)
  const file = parseAttachedFile(fd.get('file'), 'bookings')
  if (!file) return { errors: { file: 'Выберите файл' } }

  const db = getDb()
  const [[booking], [latest]] = await Promise.all([
    db
      .select({
        advertiserId: bookings.advertiserId,
        date: bookings.date,
        time: bookings.time,
        outcome: bookingFacts.outcome,
      })
      .from(bookings)
      .leftJoin(bookingFacts, eq(bookingFacts.bookingId, bookings.id))
      .where(eq(bookings.id, bookingId))
      .limit(1),
    db
      .select({
        version: bookingMaterials.version,
        file: bookingMaterials.file,
      })
      .from(bookingMaterials)
      .where(eq(bookingMaterials.bookingId, bookingId))
      .orderBy(desc(bookingMaterials.version))
      .limit(1),
  ])
  if (!booking) return { error: 'Бронь не найдена — возможно, её уже сняли' }
  if (user.role === 'advertiser') {
    if (!user.advertiserId || booking.advertiserId !== user.advertiserId) {
      return { error: 'Нет доступа к этой брони' }
    }
    if (plannedAt(booking.date, booking.time) <= new Date()) {
      return {
        error: 'Время публикации уже наступило — обратитесь к менеджеру',
      }
    }
  }
  if (materialLocked(booking.outcome ? { outcome: booking.outcome } : null)) {
    return { error: LOCKED }
  }
  // Повтор той же отправки после обрыва связи: версия уже есть.
  if (latest?.file.pathname === file.pathname) {
    return { ok: true, message: `Версия ${latest.version} загружена` }
  }

  if (await materialTaken(file)) {
    return {
      errors: {
        file: 'Этот файл уже приложен к брони раньше — загрузите его заново',
      },
    }
  }

  const version = (latest?.version ?? 0) + 1
  try {
    await db.batch([
      db
        .insert(bookingMaterials)
        .values({ bookingId, version, file, createdBy: user.name }),
      db.update(bookings).set({ file }).where(eq(bookings.id, bookingId)),
    ])
  } catch (err) {
    if (isUniqueViolation(err)) {
      refresh()
      return {
        error:
          'Только что загрузили другую версию. Проверьте её и отправьте ещё раз, если ваша нужнее',
      }
    }
    throw err
  }
  refresh()
  return { ok: true, message: `Версия ${version} ждёт согласования` }
}

/**
 * Согласовать версию или вернуть на доработку. Решение пишется, только если
 * версия всё ещё последняя, а её статус — тот, что видел сотрудник.
 */
export async function reviewMaterial(
  _prev: FormState,
  fd: FormData,
): Promise<FormState> {
  const user = await requireRole(EDITORS)
  const id = text(fd, 'materialId', 36)
  const seen = text(fd, 'seen', 20) as MaterialStatus
  const decision = text(fd, 'decision', 20)
  const comment = text(fd, 'comment', 1000)
  if (decision !== 'approved' && decision !== 'returned') {
    return { error: 'Неизвестное решение' }
  }
  if (decision === 'returned' && !comment) {
    return { errors: { comment: 'Напишите, что доработать' } }
  }

  const updated = await getDb()
    .update(bookingMaterials)
    .set({
      status: decision,
      reviewComment: decision === 'returned' ? comment : '',
      reviewedBy: user.name,
      reviewedAt: new Date(),
    })
    .where(
      and(
        eq(bookingMaterials.id, id),
        eq(bookingMaterials.status, seen),
        sql`not exists (select 1 from ${bookingMaterials} newer where newer.booking_id = ${bookingMaterials}.booking_id and newer.version > ${bookingMaterials}.version)`,
        sql`not exists (select 1 from ${bookingFacts} f where f.booking_id = ${bookingMaterials}.booking_id and f.outcome = 'published')`,
      ),
    )
    .returning({ version: bookingMaterials.version })
  refresh()
  if (!updated.length) {
    return {
      error:
        'Решение не сохранено: материал уже изменили или публикация вышла. Проверьте карточку ещё раз',
    }
  }
  return {
    ok: true,
    message:
      decision === 'approved'
        ? `Версия ${updated[0].version} согласована`
        : `Версия ${updated[0].version} возвращена на доработку`,
  }
}
