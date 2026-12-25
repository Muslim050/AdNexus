'use server'

import { revalidatePath } from 'next/cache'
import { and, count, eq, gte, lte } from 'drizzle-orm'
import { getDb } from '@/db'
import {
  CHANNEL_BLOCK_INDEX,
  bookings,
  channelBlocks,
  channelRules,
  placementFormats,
} from '@/db/schema'
import { requireRole } from '@/lib/auth'
import { MAX_DAILY, MAX_INTERVAL, ruleNumber } from '@/lib/channels'
import { lockChannel } from '@/lib/data/channels'
import { formatPeriod } from '@/lib/dates'
import { dateField, isUniqueViolation, text, type FormState } from '@/lib/forms'
import { isUuid } from '@/lib/packages'
import { EDITORS } from '@/lib/roles'
import { todayTashkent } from '@/lib/week'

function refresh() {
  revalidatePath('/directory/channels')
  revalidatePath('/calendar')
}

const GONE = 'Канал не найден — обновите страницу'

async function channelExists(channel: string) {
  const [row] = await getDb()
    .select({ id: placementFormats.id })
    .from(placementFormats)
    .where(eq(placementFormats.channel, channel))
    .limit(1)
  return !!row
}

/** Лимит в день и интервал. Принятые брони новые правила не трогают. */
export async function saveChannelRule(
  _prev: FormState,
  fd: FormData,
): Promise<FormState> {
  const user = await requireRole(EDITORS)
  const channel = text(fd, 'channel', 300)
  const dailyLimit = ruleNumber(text(fd, 'dailyLimit', 20), MAX_DAILY)
  const minInterval = ruleNumber(text(fd, 'minInterval', 20), MAX_INTERVAL)
  const errors: Record<string, string> = {}
  if (dailyLimit === false) {
    errors.dailyLimit = `Целое число от 1 до ${MAX_DAILY} или пусто`
  }
  if (minInterval === false) {
    errors.minInterval = `Целое число минут от 1 до ${MAX_INTERVAL} или пусто`
  }
  if (dailyLimit === false || minInterval === false) return { errors }
  if (!(await channelExists(channel))) return { error: GONE }

  const values = { dailyLimit, minInterval, updatedBy: user.name }
  await getDb()
    .insert(channelRules)
    .values({ channel, ...values })
    .onConflictDoUpdate({
      target: channelRules.channel,
      set: { ...values, updatedAt: new Date() },
    })
  refresh()
  return { ok: true, message: `Правила канала «${channel}» сохранены` }
}

/** Закрыть канал на дни. Уже принятые публикации остаются. */
export async function blockChannel(
  _prev: FormState,
  fd: FormData,
): Promise<FormState> {
  const user = await requireRole(EDITORS)
  const channel = text(fd, 'channel', 300)
  const startDate = dateField(fd, 'startDate')
  const endDate = dateField(fd, 'endDate')
  const reason = text(fd, 'reason', 500)
  const errors: Record<string, string> = {}
  if (!startDate) errors.startDate = 'Укажите первый день'
  if (!endDate) errors.endDate = 'Укажите последний день'
  if (startDate && endDate && endDate < startDate) {
    errors.endDate = 'Окончание раньше начала'
  } else if (endDate && endDate < todayTashkent()) {
    errors.endDate = 'Эти дни уже прошли'
  }
  if (!reason) errors.reason = 'Напишите, почему канал закрыт'
  if (Object.keys(errors).length || !startDate || !endDate) return { errors }
  if (!(await channelExists(channel))) return { error: GONE }

  const db = getDb()
  try {
    // Бронь, которую пишут прямо сейчас, ляжет раньше и попадёт в счёт — или
    // дождётся блокировки и получит отказ.
    const [, , [{ booked }]] = await db.batch([
      lockChannel(channel),
      db
        .insert(channelBlocks)
        .values({ channel, startDate, endDate, reason, createdBy: user.name }),
      db
        .select({ booked: count() })
        .from(bookings)
        .where(
          and(
            eq(bookings.channel, channel),
            gte(bookings.date, todayTashkent()),
            gte(bookings.date, startDate),
            lte(bookings.date, endDate),
          ),
        ),
    ])
    refresh()
    return {
      ok: true,
      message:
        `«${channel}» закрыт ${formatPeriod(startDate, endDate)}` +
        (booked ? `. Уже стоит публикаций: ${booked} — проверьте их` : ''),
    }
  } catch (err) {
    if (isUniqueViolation(err, CHANNEL_BLOCK_INDEX)) {
      refresh()
      return { errors: { startDate: 'Канал на эти дни уже закрыт' } }
    }
    throw err
  }
}

/** Открыть канал. Повтор после потерянного ответа — тоже успех. */
export async function unblockChannel(id: string): Promise<FormState> {
  await requireRole(EDITORS)
  if (!isUuid(id)) return { error: 'Блокировка не найдена' }
  await getDb().delete(channelBlocks).where(eq(channelBlocks.id, id))
  refresh()
  return { ok: true, message: 'Канал снова открыт' }
}
