'use server'

import { revalidatePath } from 'next/cache'
import { and, desc, eq, sql } from 'drizzle-orm'
import { getDb } from '@/db'
import {
  MATERIAL_FILE_INDEX,
  bookingFacts,
  bookingMaterials,
  bookings,
  contracts,
} from '@/db/schema'
import { requireRight } from '@/lib/auth'
import { notYourClient } from '@/lib/data/ownership'
import { BOOKING_GONE } from '@/lib/bookings'
import { clientManagerId, writableBookings } from '@/lib/data/clientScope'
import { lockBooking, materialOwner } from '@/lib/data/materials'
import { parseAttachedFile, type AttachedFile } from '@/lib/files'
import { isUniqueViolation, text, type FormState } from '@/lib/forms'
import {
  isMaterialStatus,
  uploadDenied,
  type MaterialStatus,
} from '@/lib/materials'
import { changeDenied } from '@/lib/visibility'

function refresh() {
  revalidatePath('/today')
  revalidatePath('/calendar')
  revalidatePath('/orders')
  revalidatePath('/orders/plans')
  revalidatePath('/orders/plans/[id]', 'page')
  revalidatePath('/orders/finance/[contractId]', 'page')
  revalidatePath('/facts')
}

const FILE_TAKEN: FormState = {
  errors: {
    file: 'Этот файл уже приложен к брони раньше — загрузите его заново',
  },
}

/**
 * Загрузить материал: каждая загрузка — новая версия, она ждёт согласования.
 * Рекламодатель загружает только в бронь по своему договору и до выхода по
 * плану, агентство не загружает.
 */
export async function uploadMaterial(
  _prev: FormState,
  fd: FormData,
): Promise<FormState> {
  const user = await requireRight('materials.upload')
  const bookingId = text(fd, 'bookingId', 36)
  const file = parseAttachedFile(fd.get('file'), 'bookings')
  if (!file) return { errors: { file: 'Выберите файл' } }

  const db = getDb()
  const [[booking], [latest]] = await Promise.all([
    db
      .select({
        advertiserId: bookings.advertiserId,
        contractClientId: contracts.advertiserId,
        clientManagerId,
        date: bookings.date,
        time: bookings.time,
        outcome: bookingFacts.outcome,
      })
      .from(bookings)
      .leftJoin(contracts, eq(contracts.id, bookings.contractId))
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
  if (!booking) return { error: BOOKING_GONE }
  // Повтор той же отправки после обрыва связи: версия уже есть, даже если
  // время выхода с тех пор наступило.
  if (
    !changeDenied(booking, user, 'materials.upload') &&
    latest?.file.pathname === file.pathname
  ) {
    refresh()
    return { ok: true, message: `Версия ${latest.version} загружена` }
  }
  const denied = uploadDenied(user, booking, new Date())
  if (denied) return { error: denied }

  if (await materialOwner(file)) return FILE_TAKEN

  const version = (latest?.version ?? 0) + 1
  try {
    // Версия ложится только на бронь того бренда, для которого проверили
    // доступ, и пока публикация не вышла.
    const [, updated] = await db.batch([
      lockBooking(bookingId),
      db
        .update(bookings)
        .set({ file })
        .where(
          and(
            eq(bookings.id, bookingId),
            // Пока грузили, бронь могли перевести на договор агентства.
            writableBookings(user, 'materials.upload'),
            sql`${bookings.advertiserId} is not distinct from ${booking.advertiserId}::uuid`,
            sql`not exists (select 1 from ${bookingFacts} f where f.booking_id = ${bookings.id} and f.outcome = 'published')`,
          ),
        )
        .returning({ id: bookings.id }),
      db.insert(bookingMaterials).select(
        db
          .select({
            id: sql<string>`gen_random_uuid()`.as('id'),
            bookingId: bookings.id,
            version: sql<number>`${version}::int`.as('version'),
            file: sql<AttachedFile>`${bookings.file}`.as('file'),
            status: sql<MaterialStatus>`'pending'`.as('status'),
            reviewComment: sql<string>`''`.as('review_comment'),
            reviewedBy: sql<string>`''`.as('reviewed_by'),
            reviewedAt: sql<Date | null>`null::timestamptz`.as('reviewed_at'),
            createdBy: sql<string>`${user.name}::text`.as('created_by'),
            createdAt: sql<Date>`now()`.as('created_at'),
          })
          .from(bookings)
          .where(
            and(
              eq(bookings.id, bookingId),
              sql`${bookings.file}->>'pathname' = ${file.pathname}`,
            ),
          ),
      ),
    ])
    if (!updated.length) {
      refresh()
      return {
        error: 'Бронь успели изменить или публикация вышла. Проверьте карточку',
      }
    }
  } catch (err) {
    if (isUniqueViolation(err, MATERIAL_FILE_INDEX)) return FILE_TAKEN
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
  const user = await requireRight('materials.review')
  const id = text(fd, 'materialId', 36)
  const foreign = await notYourClient('materials.review', 'material', id, user)
  if (foreign) return foreign
  const seen = text(fd, 'seen', 20)
  const decision = text(fd, 'decision', 20)
  const comment = text(fd, 'comment', 1000)
  if (
    !isMaterialStatus(seen) ||
    (decision !== 'approved' && decision !== 'returned')
  ) {
    return { error: 'Неизвестное решение' }
  }
  if (decision === 'returned' && !comment) {
    return { errors: { comment: 'Напишите, что доработать' } }
  }

  const db = getDb()
  const reviewComment = decision === 'returned' ? comment : ''
  const latest = sql`not exists (select 1 from ${bookingMaterials} newer where newer.booking_id = ${bookingMaterials}.booking_id and newer.version > ${bookingMaterials}.version)`
  const [, updated] = await db.batch([
    lockBooking(
      sql`(select m.booking_id from ${bookingMaterials} m where m.id = ${id})`,
    ),
    db
      .update(bookingMaterials)
      .set({
        status: decision,
        reviewComment,
        reviewedBy: user.name,
        reviewedAt: new Date(),
      })
      .where(
        and(
          eq(bookingMaterials.id, id),
          eq(bookingMaterials.status, seen),
          latest,
          sql`not exists (select 1 from ${bookingFacts} f where f.booking_id = ${bookingMaterials}.booking_id and f.outcome = 'published')`,
        ),
      )
      .returning({ version: bookingMaterials.version }),
  ])
  refresh()
  // Повтор той же отправки после обрыва связи: решение уже записано.
  const [saved] = updated.length
    ? updated
    : await db
        .select({ version: bookingMaterials.version })
        .from(bookingMaterials)
        .where(
          and(
            eq(bookingMaterials.id, id),
            eq(bookingMaterials.status, decision),
            eq(bookingMaterials.reviewComment, reviewComment),
            eq(bookingMaterials.reviewedBy, user.name),
            latest,
          ),
        )
  if (!saved) {
    return {
      error:
        'Решение не сохранено: материал уже изменили или публикация вышла. Проверьте карточку ещё раз',
    }
  }
  return {
    ok: true,
    message:
      decision === 'approved'
        ? `Версия ${saved.version} согласована`
        : `Версия ${saved.version} возвращена на доработку`,
  }
}
