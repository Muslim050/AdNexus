import 'server-only'
import { and, eq, or } from 'drizzle-orm'
import { getDb } from '@/db'
import { bookings } from '@/db/schema'
import { requireRight } from '@/lib/auth'
import {
  blockText,
  clientText,
  overText,
  type ChannelIssue,
} from '@/lib/channels'
import { isStaffRole } from '@/lib/roles'
import { SLOT_TIMES, type SlotCheck } from '@/lib/slots'
import { todayTashkent } from '@/lib/week'
import { bookingsBetween } from './bookings'
import { channelIssues } from './channels'

/** Клиенту — без чисел и причин площадки, и обойти правило он не может. */
const toCheck = (issue: ChannelIssue, staff: boolean): SlotCheck =>
  staff
    ? {
        blocked: !!issue.block,
        text: issue.block
          ? blockText(issue.channel, issue.block)
          : overText(issue),
      }
    : { blocked: true, text: clientText(issue) }

/**
 * День площадки для «Слотов»: что занято и какое свободное время не проходит
 * правила канала. Занят канал целиком, каким бы его форматом ни была бронь; у
 * формата без канала — он сам. Каждое время проверяем отдельно: вместе они
 * считались бы одним заказом и мешали друг другу.
 */
export async function slotDay(
  format: { id: string; channel: string | null },
  date: string,
) {
  const user = await requireRight('bookings.read')
  const staff = isStaffRole(user.role)
  const [day, here] = await Promise.all([
    bookingsBetween(date, date),
    getDb()
      .select({ id: bookings.id })
      .from(bookings)
      .where(
        and(
          eq(bookings.date, date),
          or(
            eq(bookings.formatId, format.id),
            format.channel ? eq(bookings.channel, format.channel) : undefined,
          ),
        ),
      ),
  ])
  const ids = new Set(here.map((b) => b.id))
  const slots = day.filter((b) => ids.has(b.id))
  const free = SLOT_TIMES.filter((time) => !slots.some((s) => s.time === time))
  // У прошедшего дня и формата без канала правил нет.
  const asked = format.channel && date >= todayTashkent() ? free : []
  const found = await Promise.all(
    asked.map((time) =>
      channelIssues([
        { key: time, id: crypto.randomUUID(), formatId: format.id, date, time },
      ]),
    ),
  )
  const checks: Record<string, SlotCheck> = Object.fromEntries(
    found.flatMap((issues) =>
      [...issues].map(([time, issue]) => [time, toCheck(issue, staff)]),
    ),
  )
  return { slots, checks }
}
