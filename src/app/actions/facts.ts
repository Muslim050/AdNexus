'use server'

import { revalidatePath } from 'next/cache'
import { and, eq, ne, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import { getDb } from '@/db'
import {
  bookingFacts,
  bookingMaterials,
  bookings,
  factStats,
  placementFormats,
} from '@/db/schema'
import { requireRight } from '@/lib/auth'
import { writeAs } from '@/lib/data/audit'
import { notYourClient } from '@/lib/data/ownership'
import { dropFile } from '@/lib/blob'
import { clearedAt, isLateKept, keepsLate } from '@/lib/data/clearance'
import { isInReport } from '@/lib/data/clientReports'
import { BOOKING_GONE } from '@/lib/bookings'
import { MISS_KEPT, checksClearance, lateKept } from '@/lib/clearance'
import { lockBooking } from '@/lib/data/materials'
import {
  VERDICT,
  checkFact,
  conditionsAtRelease,
  isFactOutcome,
  plannedAt,
  type BookingFact,
  type Verdict,
} from '@/lib/facts'
import { parseAttachedFile, type AttachedFile } from '@/lib/files'
import {
  dateField,
  isForeignKeyViolation,
  numberField,
  text,
  type FormState,
} from '@/lib/forms'
import { approvalAtRelease } from '@/lib/materials'
import { can, type SessionUser } from '@/lib/roles'
import { addStat, reproofStat, unsourced } from '@/lib/data/stats'
import { isUuid } from '@/lib/packages'
import { isStatStatus } from '@/lib/stats'
import { todayTashkent } from '@/lib/week'

const NO_RELEASE: FormState = {
  error: 'Сначала внесите факт: показы считают у вышедшей публикации',
}
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/

function refresh() {
  revalidatePath('/today')
  revalidatePath('/facts')
  revalidatePath('/facts/list')
  revalidatePath('/calendar')
  revalidatePath('/orders')
  revalidatePath('/orders/plans')
  revalidatePath('/orders/plans/[id]', 'page')
  revalidatePath('/orders/finance')
  revalidatePath('/orders/finance/[contractId]', 'page')
}

/** Ссылка на публикацию: только http(s), иначе false. Пусто — можно. */
function linkField(fd: FormData): string | false {
  const raw = text(fd, 'link', 1000)
  if (!raw) return ''
  try {
    const url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`)
    const ok =
      (url.protocol === 'https:' || url.protocol === 'http:') &&
      url.hostname.includes('.')
    return ok ? url.href : false
  } catch {
    return false
  }
}

/** Дата замера и источник: без них число не проверить. */
function measureErrors(
  measuredOn: string | null | false,
  source: string,
  /** День выхода, если он известен. */
  released: string | null | false,
) {
  const errors: Record<string, string> = {}
  if (!measuredOn) errors.measuredOn = 'Укажите, когда сняли показы'
  else if (measuredOn > todayTashkent())
    errors.measuredOn = 'Этот день ещё не наступил'
  else if (released && measuredOn < released)
    errors.measuredOn = 'Замер не бывает раньше выхода'
  if (!source) errors.source = 'Укажите, откуда число'
  return errors
}

/** План и факт сошлись — бронь «Выполнен»; обратно статус сам не возвращаем. */
async function complete(
  user: SessionUser,
  bookingId: string,
  verdict: Verdict,
) {
  if (verdict !== 'matched') return
  await writeAs(user, [
    getDb()
      .update(bookings)
      .set({ status: 'completed' })
      .where(and(eq(bookings.id, bookingId), ne(bookings.status, 'completed'))),
  ])
}

/** Скриншот из отчёта клиенту оставляем: снимок не меняется. */
async function dropScreenshot(file: AttachedFile | null) {
  if (!file) return
  try {
    if (!(await isInReport(file.pathname))) await dropFile(file)
  } catch (err) {
    // Факт уже записан: лишний файл в хранилище лучше ошибки в форме.
    console.error(
      'Не удалось проверить скриншот, оставляем',
      file.pathname,
      err,
    )
  }
}

/**
 * Внести или поправить факт публикации. Когда план и факт сошлись, бронь
 * становится «Выполнен»; обратно статус сам не возвращаем.
 */
export async function saveFact(
  _prev: FormState,
  fd: FormData,
): Promise<FormState> {
  const user = await requireRight('facts.write')
  const bookingId = text(fd, 'bookingId', 36)
  const foreign = await notYourClient('facts.write', 'booking', bookingId, user)
  if (foreign) return foreign
  const outcome = text(fd, 'outcome', 20)
  const date = dateField(fd, 'date')
  const time = text(fd, 'time', 5)
  const link = linkField(fd)
  const rawImpressions = text(fd, 'impressions', 32)
  const impressions = numberField(fd, 'impressions', { integer: true })
  const measuredOn = dateField(fd, 'measuredOn')
  const source = text(fd, 'source', 200)
  const comment = text(fd, 'comment', 1000)
  const screenshot = parseAttachedFile(fd.get('screenshot'), 'facts')
  // Показы вносят рядом своей формой: здесь оставляем те, что в базе сейчас.
  const keepStats = fd.get('keepStats') === '1'

  // Показы внесли до правила о замере: пока меняют не их, правило не
  // применяем — иначе правка ссылки сняла бы проверку.
  const asBefore =
    !!rawImpressions &&
    impressions !== false &&
    !measuredOn &&
    !source &&
    (await unsourced(bookingId, impressions, screenshot?.pathname ?? null))

  const errors: Record<string, string> = {}
  if (!isFactOutcome(outcome)) return { error: 'Выберите, вышла ли публикация' }
  const published = outcome === 'published'
  if (published) {
    if (!date) errors.date = 'Укажите дату'
    if (!TIME.test(time)) errors.time = 'Укажите время'
    if (link === false) errors.link = 'Проверьте ссылку'
    if (!keepStats && impressions === false)
      errors.impressions = 'Целое число, например 25 000'
    if (!keepStats && rawImpressions && !asBefore) {
      Object.assign(errors, measureErrors(measuredOn, source, date))
    }
  } else if (!comment) {
    errors.comment = 'Напишите, почему публикация не вышла'
  }
  if (Object.keys(errors).length) return { errors }

  const db = getDb()
  const [booking] = await db
    .select({
      date: bookings.date,
      time: bookings.time,
      planImpressions: placementFormats.impressions,
      fact: bookingFacts,
      measuredOn: sql<
        string | null
      >`(select t.measured_on::text from fact_stats t where t.booking_id = ${bookings.id} order by t.version desc limit 1)`,
    })
    .from(bookings)
    .innerJoin(placementFormats, eq(placementFormats.id, bookings.formatId))
    .leftJoin(bookingFacts, eq(bookingFacts.bookingId, bookings.id))
    .where(eq(bookings.id, bookingId))
    .limit(1)
  if (!booking) return { error: BOOKING_GONE }

  const now = Date.now()
  const publishedAt = published ? new Date(`${date}T${time}:00+05:00`) : null
  if (publishedAt && publishedAt.getTime() > now + 60_000) {
    return { errors: { date: 'Это время ещё не наступило' } }
  }
  if (
    published &&
    keepStats &&
    booking.fact?.impressions != null &&
    date &&
    booking.measuredOn &&
    booking.measuredOn < date
  ) {
    return {
      errors: { date: 'Показы сняты раньше этого дня — поправьте дату замера' },
    }
  }
  if (!published && plannedAt(booking.date, booking.time).getTime() > now) {
    return { error: 'Время публикации ещё не пришло' }
  }

  const values = {
    outcome,
    publishedAt,
    link: published ? link || '' : '',
    impressions:
      published && !keepStats && rawImpressions && impressions !== false
        ? impressions
        : null,
    screenshot: published ? screenshot : null,
    comment,
    // План запоминаем один раз — при первом внесении.
    planImpressions: booking.fact?.planImpressions ?? booking.planImpressions,
    // Согласование читаем в самой записи: его могли дать секунду назад.
    materialApproved:
      approvalAtRelease(outcome, true, booking.fact) &&
      sql<boolean>`coalesce((select m.status = 'approved' from ${bookingMaterials} m where m.booking_id = ${bookingId} order by m.version desc limit 1), false)`,
    // Допуск — на время выхода, а не записи: оплата или разрешение, которые
    // появились после, нарушение не стирают.
    paymentCleared:
      publishedAt && checksClearance(outcome, booking.fact)
        ? clearedAt(bookingId, publishedAt)
        : null,
    conditionsMet: conditionsAtRelease(
      outcome,
      fd.get('conditionsMet') === 'on',
      booking.fact,
    ),
    createdBy: user.name,
  }
  let saved: Pick<
    BookingFact,
    'materialApproved' | 'paymentCleared' | 'impressions'
  >
  let toReview: boolean
  try {
    const [, , stat, rows] = await db.batch([
      lockBooking(bookingId),
      // «Не вышла» убирает публикацию из долга.
      keepsLate(
        published || can(user, 'clearance.grant')
          ? sql`false`
          : sql`c.booking_id = ${bookingId}::uuid`,
      ),
      published && keepStats
        ? reproofStat({
            bookingId,
            proof: values.screenshot?.pathname ?? null,
            user,
          })
        : addStat({
            bookingId,
            value: values.impressions,
            measuredOn: measuredOn || null,
            source,
            proof: values.screenshot?.pathname ?? null,
            user,
          }),
      db
        .insert(bookingFacts)
        .values({ bookingId, ...values })
        .onConflictDoUpdate({
          target: bookingFacts.bookingId,
          set: {
            ...values,
            ...(published && keepStats
              ? {
                  impressions: sql`case when booking_facts.outcome = 'published' then booking_facts.impressions end`,
                }
              : {}),
            // Пока время выхода прежнее, ответ уже записан: договор с тех пор
            // мог измениться, а правка показов или ссылки его не пересматривает.
            paymentCleared: sql`case when booking_facts.outcome = 'published' and booking_facts.published_at = excluded.published_at then booking_facts.payment_cleared else excluded.payment_cleared end`,
            updatedAt: new Date(),
          },
        })
        .returning({
          materialApproved: bookingFacts.materialApproved,
          paymentCleared: bookingFacts.paymentCleared,
          impressions: bookingFacts.impressions,
        }),
    ])
    saved = rows[0]
    toReview = stat.rows.length > 0
  } catch (err) {
    if (isLateKept(err)) {
      return {
        error: can(user, 'money.read')
          ? lateKept('отметить «Не вышла»')
          : MISS_KEPT,
      }
    }
    // Бронь сняли после проверки выше: факт не записан.
    if (isForeignKeyViolation(err)) return { error: BOOKING_GONE }
    throw err
  }

  const old = booking.fact?.screenshot
  if (old && old.pathname !== values.screenshot?.pathname) {
    await dropScreenshot(old)
  }

  const { verdict, notes } = checkFact(booking, { ...values, ...saved })
  await complete(user, bookingId, verdict)
  refresh()
  return {
    ok: true,
    message: [
      `Факт внесён: ${VERDICT[verdict].label.toLowerCase()}`,
      ...notes.slice(0, 1),
      ...(toReview ? ['Показы ждут проверки'] : []),
    ].join(' · '),
  }
}

/**
 * Внести или поправить только показы вышедшей публикации. Остальной факт не
 * трогаем: его в это же время могли поправить.
 */
export async function saveImpressions(
  _prev: FormState,
  fd: FormData,
): Promise<FormState> {
  const user = await requireRight('facts.write')
  const bookingId = text(fd, 'bookingId', 36)
  if (!isUuid(bookingId)) return { error: BOOKING_GONE }
  const foreign = await notYourClient('facts.write', 'booking', bookingId, user)
  if (foreign) return foreign
  const impressions = numberField(fd, 'impressions', { integer: true })
  const measuredOn = dateField(fd, 'measuredOn')
  const source = text(fd, 'source', 200)

  const db = getDb()
  const [booking] = await db
    .select({
      date: bookings.date,
      time: bookings.time,
      outcome: bookingFacts.outcome,
      released: sql<
        string | null
      >`to_char(${bookingFacts.publishedAt} at time zone 'Asia/Tashkent', 'YYYY-MM-DD')`,
    })
    .from(bookings)
    .leftJoin(bookingFacts, eq(bookingFacts.bookingId, bookings.id))
    .where(eq(bookings.id, bookingId))
  if (!booking) return { error: BOOKING_GONE }
  if (booking.outcome !== 'published') return NO_RELEASE

  const errors = measureErrors(measuredOn, source, booking.released)
  if (impressions === false || !text(fd, 'impressions', 32)) {
    errors.impressions = 'Целое число, например 25 000'
  }
  if (impressions === false || Object.keys(errors).length) return { errors }

  const [, stat, [fact]] = await db.batch([
    lockBooking(bookingId),
    addStat({
      bookingId,
      value: impressions,
      measuredOn: measuredOn || null,
      source,
      proof: sql`f.screenshot->>'pathname'`,
      onlyPublished: true,
      user,
    }),
    db
      .update(bookingFacts)
      .set({ impressions, updatedAt: new Date() })
      .where(
        and(
          eq(bookingFacts.bookingId, bookingId),
          eq(bookingFacts.outcome, 'published'),
        ),
      )
      .returning(),
  ])
  if (!fact) {
    refresh()
    return NO_RELEASE
  }
  const { verdict, notes } = checkFact(booking, fact)
  await complete(user, bookingId, verdict)
  refresh()
  return {
    ok: true,
    message: [
      stat.rows.length ? 'Показы ждут проверки' : 'Показы не изменились',
      ...notes.slice(0, 1),
    ].join(' · '),
  }
}

/**
 * Подтвердить показы или вернуть на исправление. Решает не тот, кто их внёс, и
 * только по последней версии, пока её число стоит в факте.
 */
export async function reviewStat(
  _prev: FormState,
  fd: FormData,
): Promise<FormState> {
  const user = await requireRight('stats.review')
  const id = text(fd, 'statId', 36)
  const seen = text(fd, 'seen', 20)
  const decision = text(fd, 'decision', 20)
  const comment = text(fd, 'comment', 1000)
  if (
    !isUuid(id) ||
    !isStatStatus(seen) ||
    (decision !== 'approved' && decision !== 'returned')
  ) {
    return { error: 'Неизвестное решение' }
  }
  const foreign = await notYourClient('stats.review', 'stat', id, user)
  if (foreign) return foreign
  if (decision === 'returned' && !comment) {
    return { errors: { comment: 'Напишите, что исправить' } }
  }

  const db = getDb()
  // Своё число — и в версии коллеги: она появляется, когда у факта сменили
  // скриншот, а показы, дата и источник прежние.
  const own = alias(factStats, 'own')
  const [mine] = await db
    .select({ id: own.id })
    .from(factStats)
    .innerJoin(
      own,
      and(
        eq(own.bookingId, factStats.bookingId),
        eq(own.value, factStats.value),
        eq(own.source, factStats.source),
        sql`${own.measuredOn} is not distinct from ${factStats.measuredOn}`,
      ),
    )
    .where(and(eq(factStats.id, id), eq(own.createdById, user.id)))
    .limit(1)
  if (mine) {
    return {
      error: 'Эти показы внесли вы — проверить их должен другой сотрудник',
    }
  }

  const reviewComment = decision === 'returned' ? comment : ''
  // Последняя версия, и число в факте — всё ещё её.
  const current = sql`not exists (select 1 from ${factStats} newer where newer.booking_id = ${factStats}.booking_id and newer.version > ${factStats}.version)
    and exists (select 1 from ${bookingFacts} f where f.booking_id = ${factStats}.booking_id and f.outcome = 'published' and f.impressions = ${factStats}.value)`
  const [, updated] = await db.batch([
    lockBooking(
      sql`(select t.booking_id from ${factStats} t where t.id = ${id})`,
    ),
    db
      .update(factStats)
      .set({
        status: decision,
        reviewComment,
        reviewedBy: user.name,
        reviewedAt: new Date(),
      })
      .where(
        and(
          eq(factStats.id, id),
          eq(factStats.status, seen),
          ne(factStats.status, decision),
          current,
        ),
      )
      .returning({ version: factStats.version }),
  ])
  refresh()
  // Повтор той же отправки после обрыва связи: решение уже записано.
  const [saved] = updated.length
    ? updated
    : await db
        .select({ version: factStats.version })
        .from(factStats)
        .where(
          and(
            eq(factStats.id, id),
            eq(factStats.status, decision),
            eq(factStats.reviewComment, reviewComment),
            eq(factStats.reviewedBy, user.name),
            current,
          ),
        )
  if (!saved) {
    return {
      error:
        'Решение не сохранено: показы уже изменили или проверили. Посмотрите их ещё раз',
    }
  }
  return {
    ok: true,
    message:
      decision === 'approved'
        ? 'Показы проверены, клиент их увидит'
        : 'Показы возвращены на исправление',
  }
}

/** Убрать ошибочный факт: публикация снова ждёт стыковки. */
export async function deleteFact(bookingId: string): Promise<FormState> {
  const user = await requireRight('facts.write')
  const foreign = await notYourClient('facts.write', 'booking', bookingId, user)
  if (foreign) return foreign
  const removed = await getDb()
    .delete(bookingFacts)
    .where(eq(bookingFacts.bookingId, bookingId))
    .returning({ screenshot: bookingFacts.screenshot })
  if (!removed.length) return { error: 'Факт уже удалён' }
  await dropScreenshot(removed[0].screenshot)
  refresh()
  return { ok: true, message: 'Факт удалён' }
}
