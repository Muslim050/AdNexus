import { formatDay, formatPeriod } from './dates'

/** Чем публикация нарушает правила своего канала. */
export interface ChannelIssue {
  channel: string
  /** Сколько выйдет в этот день вместе с ней; null — лимит не превышен. */
  limit: { count: number; max: number } | null
  /** Ближайшая публикация канала; null — интервал выдержан. */
  gap: { minutes: number; min: number; date: string; time: string } | null
  /** Канал закрыт на этот день: причиной не обходится. */
  block: { startDate: string; endDate: string; reason: string } | null
}

/** Лимит и интервал — мягкие: сотрудник превышает их с причиной. */
export const isOver = (issue: ChannelIssue) => !!(issue.limit || issue.gap)

/** Что превышено — сотруднику и в историю брони. */
export const overText = ({ channel, limit, gap }: ChannelIssue) =>
  `«${channel}»: ` +
  [
    limit && `${limit.count}-я публикация за день при лимите ${limit.max}`,
    gap &&
      `${gap.minutes} мин до публикации ${formatDay(gap.date)} в ${gap.time} при интервале ${gap.min} мин`,
  ]
    .filter(Boolean)
    .join(', ')

export const blockText = (
  channel: string,
  { startDate, endDate, reason }: NonNullable<ChannelIssue['block']>,
) => `«${channel}» закрыт ${formatPeriod(startDate, endDate)}: ${reason}`

/** Рекламодателю — без причин и чисел площадки. */
export const clientText = ({ channel, block, limit }: ChannelIssue) =>
  block || limit
    ? `«${channel}» в этот день недоступен — выберите другую дату или обратитесь к менеджеру`
    : `«${channel}»: рядом уже стоит публикация — выберите другое время или обратитесь к менеджеру`

const MAX_LISTED = 3

/** Просьба о причине: нарушения заказа по одному, длинный список — хвостом. */
export function overRefusal(issues: ChannelIssue[]): string {
  const texts = [...new Set(issues.map(overText))]
  const rest = texts.length - MAX_LISTED
  return (
    `Сверх правил канала — напишите почему. ${texts.slice(0, MAX_LISTED).join('; ')}` +
    (rest > 0 ? ` и ещё ${rest}` : '')
  )
}

/** Число из формы правил: пусто — правила нет, false — не подходит. */
export function ruleNumber(value: string, max: number): number | null | false {
  if (!value) return null
  const n = /^\d+$/.test(value) ? Number(value) : 0
  return n >= 1 && n <= max ? n : false
}

export const MAX_DAILY = 1000
/** Сутки: дальше интервал спорил бы с лимитом в день. */
export const MAX_INTERVAL = 1440
