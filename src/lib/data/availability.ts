import 'server-only'
import { and, inArray } from 'drizzle-orm'
import { getDb } from '@/db'
import { bookings } from '@/db/schema'
import {
  MAX_BANNER_DAYS,
  PERIOD_TOO_LONG,
  daysIn,
  issueText,
} from '@/lib/banners'
import { blockText, isOver, overText, type ChannelIssue } from '@/lib/channels'
import { formatDay } from '@/lib/dates'
import type { AttachedFile } from '@/lib/files'
import {
  bannersOf,
  draftPositions,
  publicationsOf,
  publicationsRefusal,
  repeatedSlots,
  resolveTarget,
  type OrderBanner,
  type OrderFormat,
} from '@/lib/orders'
import { bannerIssues, type PlannedBanner } from './banners'
import { channelIssues, type Placed } from './channels'
import { usedMaterials } from './materials'
import { orderCatalog } from './orderCatalog'

/*
  Свободны ли места заказа. Этими функциями проверяет и запись заказа, и форма,
  пока её заполняют: ответы у них одни и те же.
*/

type Errors = Record<string, string>

/** Публикация заказа: к чему относится, где стоит и сколько стоит. */
export interface Placement {
  id: string
  key: number
  itemId: string
  format: OrderFormat
  date: string
  time: string
  amount: number | null
  file: AttachedFile | null
  late: boolean
  /** Чем публикация нарушает правила канала — с причиной или до неё. */
  over?: ChannelIssue
}

export const toPlaced = (p: Placement): Placed => ({
  key: String(p.key),
  id: p.id,
  formatId: p.format.id,
  date: p.date,
  time: p.time,
  allowed: !!p.over,
})

/** Баннер, готовый к записи: `id` — его услуги. */
export type NewBanner = OrderBanner & { id: string }

export const toPlanned = (b: NewBanner): PlannedBanner => ({
  key: String(b.key),
  id: b.id,
  formatId: b.formatId,
  poolId: b.pool.id,
  startDate: b.startDate,
  endDate: b.endDate,
  load: b.load,
  viewability: b.pool.viewability,
})

/** Занятые слоты и файлы — у каждой публикации отдельно, все сразу. */
export async function takenErrors(
  placements: Pick<Placement, 'key' | 'format' | 'date' | 'time' | 'file'>[],
): Promise<Errors> {
  if (!placements.length) return {}
  const unique = (list: string[]) => [...new Set(list)]
  const [busy, used] = await Promise.all([
    getDb()
      .select({
        formatId: bookings.formatId,
        channel: bookings.channel,
        date: bookings.date,
        time: bookings.time,
      })
      .from(bookings)
      .where(
        and(
          inArray(bookings.date, unique(placements.map((p) => p.date))),
          inArray(bookings.time, unique(placements.map((p) => p.time))),
        ),
      ),
    usedMaterials(placements.flatMap((p) => p.file?.pathname ?? [])),
  ])
  const errors: Errors = {}
  for (const { key, format, date, time, file } of placements) {
    const there = busy.filter((b) => b.date === date && b.time === time)
    if (there.some((b) => b.formatId === format.id)) {
      errors[`slots.${key}.time`] =
        `Слот занят: ${format.name} на ${formatDay(date)} в ${time} уже забронирован`
    } else if (
      format.channel &&
      there.some((b) => b.channel === format.channel)
    ) {
      errors[`slots.${key}.time`] =
        `Канал занят: «${format.channel}» на ${formatDay(date)} в ${time} уже отдан другой публикации`
    }
    if (file && used.has(file.pathname)) {
      errors[`slots.${key}.file`] =
        'Этот файл уже приложен к другой брони — загрузите его заново'
    }
  }
  for (const [key, message] of repeatedSlots(placements)) {
    errors[`slots.${key}.time`] ??= message
  }
  return errors
}

/** Каким баннерам не хватает показов — у поля «Место» каждого. */
export async function shortErrors(banners: NewBanner[]): Promise<Errors> {
  const issues = await bannerIssues(banners.map(toPlanned))
  return Object.fromEntries(
    banners.flatMap((b) => {
      const issue = issues.get(String(b.key))
      return issue
        ? [
            [
              `services.${b.key}.pool`,
              issueText(issue, {
                units: b.units,
                measure: b.measure,
                viewability: b.pool.viewability,
              }),
            ],
          ]
        : []
    }),
  )
}

/** Ответ форме: ключи `blocked` — те же, что у ошибок `createOrder`. */
export interface Availability {
  /** Не записать: занято, канал закрыт, не хватает показов, сменился прайс. */
  blocked: Errors
  /** Сверх правил канала: запишем с причиной. Ключ — ключ публикации. */
  over: Errors
}

/**
 * Свободны ли уже назначенные места формы. Ничего не бронирует и не пишет:
 * последнее слово за `createOrder`. Публикации без даты и баннеры без места
 * или периода пропускаем — проверять в них пока нечего.
 */
export async function availability(raw: string): Promise<Availability> {
  // Право проверяет и сам прайс, поэтому он — первым.
  const catalog = await orderCatalog()
  const read = draftPositions(raw)
  const blocked: Errors = { ...read.errors }
  const over: Errors = {}
  if (!read.ok) return { blocked, over }
  const tooMany = publicationsRefusal(read.positions)
  if (tooMany) return { blocked: { ...blocked, positions: tooMany }, over }

  const placements: Placement[] = []
  const banners: NewBanner[] = []
  for (const position of read.positions) {
    const { target, errors } = resolveTarget(position, catalog)
    // Место баннера ещё не выбрали — это не «места больше нет».
    for (const { key, poolId } of position.services) {
      if (!poolId) delete errors[`services.${key}.pool`]
    }
    Object.assign(blocked, errors)
    if (!target) continue
    for (const [i, { format }] of publicationsOf(
      target,
      position.quantity,
    ).entries()) {
      const { key, date, time } = position.slots[i]
      if (!date || !time) continue
      placements.push({
        id: crypto.randomUUID(),
        key,
        itemId: '',
        format,
        date,
        time,
        amount: null,
        file: null,
        late: false,
      })
    }
    for (const banner of bannersOf(
      target,
      position.quantity,
      position.services,
      catalog.pools,
    )) {
      // База считает остаток по дням: период в тысячи лет её бы занял надолго.
      if (daysIn(banner.startDate, banner.endDate) > MAX_BANNER_DAYS) {
        blocked[`services.${banner.key}.due`] = PERIOD_TOO_LONG
      } else banners.push({ ...banner, id: crypto.randomUUID() })
    }
  }

  const [taken, issues, short] = await Promise.all([
    takenErrors(placements),
    channelIssues(placements.map(toPlaced)),
    shortErrors(banners),
  ])
  Object.assign(blocked, taken, short)
  for (const [key, issue] of issues) {
    if (issue.block) {
      blocked[`slots.${key}.date`] = blockText(issue.channel, issue.block)
    }
    if (isOver(issue)) over[key] = overText(issue)
  }
  return { blocked, over }
}
