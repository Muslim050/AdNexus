/*
  Календарная арифметика на строках 'YYYY-MM-DD'. Считаем в UTC, чтобы
  часовой пояс сервера (Vercel — UTC) и браузера (Ташкент) не сдвигал день.
  «Сегодня» — по Ташкенту.
*/

const ISO = /^\d{4}-\d{2}-\d{2}$/

export const WEEKDAYS = ['ПН', 'ВТ', 'СР', 'ЧТ', 'ПТ', 'СБ', 'ВС']
export const WEEKDAYS_MINI = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс']
export const MONTHS = [
  'Январь',
  'Февраль',
  'Март',
  'Апрель',
  'Май',
  'Июнь',
  'Июль',
  'Август',
  'Сентябрь',
  'Октябрь',
  'Ноябрь',
  'Декабрь',
]
const MONTHS_GEN = [
  'января',
  'февраля',
  'марта',
  'апреля',
  'мая',
  'июня',
  'июля',
  'августа',
  'сентября',
  'октября',
  'ноября',
  'декабря',
]

const MONTHS_SHORT = [
  'янв',
  'февр',
  'мар',
  'апр',
  'мая',
  'июн',
  'июл',
  'авг',
  'сент',
  'окт',
  'нояб',
  'дек',
]

const toDate = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d))
}
const toIso = (date: Date) => date.toISOString().slice(0, 10)

export function isIsoDate(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    ISO.test(value) &&
    toIso(toDate(value)) === value
  )
}

/** Часовой пояс площадки: в нём все даты и время кабинета. */
export const TIME_ZONE = 'Asia/Tashkent'

/** «Сегодня» по Ташкенту или день другого момента. */
export function todayTashkent(at = new Date()): string {
  // en-CA даёт ровно YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE }).format(at)
}

export function addDays(iso: string, days: number): string {
  const d = toDate(iso)
  d.setUTCDate(d.getUTCDate() + days)
  return toIso(d)
}

/** На сколько дней прошёл срок. Сам день срока — ещё не просрочка: 0. */
export function daysLate(due: string | null, today: string): number {
  if (!due || due >= today) return 0
  return (toDate(today).getTime() - toDate(due).getTime()) / 86_400_000
}

/** Понедельник недели, в которой лежит дата. */
export function startOfWeek(iso: string): string {
  return addDays(iso, -dayOfWeek(iso))
}

export const weekDays = (start: string) =>
  Array.from({ length: 7 }, (_, i) => addDays(start, i))

/** День недели: 0 — понедельник, 6 — воскресенье. */
export const dayOfWeek = (iso: string) => (toDate(iso).getUTCDay() + 6) % 7

export const dayOfMonth = (iso: string) => Number(iso.slice(8, 10))
export const monthIndex = (iso: string) => Number(iso.slice(5, 7)) - 1
export const yearOf = (iso: string) => Number(iso.slice(0, 4))

/** «Ноябрь 2026» или «Ноябрь – Декабрь 2026» для недели на стыке месяцев. */
export function weekTitle(start: string): string {
  const end = addDays(start, 6)
  const [m1, m2, y1, y2] = [
    monthIndex(start),
    monthIndex(end),
    yearOf(start),
    yearOf(end),
  ]
  if (m1 === m2) return `${MONTHS[m1]} ${y1}`
  if (y1 === y2) return `${MONTHS[m1]} – ${MONTHS[m2]} ${y1}`
  return `${MONTHS[m1]} ${y1} – ${MONTHS[m2]} ${y2}`
}

/** «19 ноября 2026» — подпись выбранной даты. */
export function humanDate(iso: string): string {
  return `${dayOfMonth(iso)} ${MONTHS_GEN[monthIndex(iso)]} ${yearOf(iso)}`
}

/** «19 ноября 2026, чт» — для карточки брони. */
export function longDay(iso: string): string {
  const dow = WEEKDAYS[dayOfWeek(iso)].toLowerCase()
  return `${dayOfMonth(iso)} ${MONTHS_GEN[monthIndex(iso)]} ${yearOf(iso)}, ${dow}`
}

/** «Пт, 27 нояб» — заголовок дня в панели ближайших. */
export function shortDay(iso: string): string {
  const dow = WEEKDAYS_MINI[dayOfWeek(iso)]
  return `${dow}, ${shortDate(iso)}`
}

/** «24 нояб». */
export function shortDate(iso: string): string {
  return `${dayOfMonth(iso)} ${MONTHS_SHORT[monthIndex(iso)]}`
}

/** «23–29 нояб» или «30 нояб – 6 дек» — неделя с понедельника `start`. */
export function shortWeek(start: string): string {
  const end = addDays(start, 6)
  return monthIndex(start) === monthIndex(end)
    ? `${dayOfMonth(start)}–${shortDate(end)}`
    : `${shortDate(start)} – ${shortDate(end)}`
}

/** Сетка мини-календаря: 6 недель с понедельника, покрывающие месяц. */
export function monthGrid(year: number, month: number): string[][] {
  const first = toIso(new Date(Date.UTC(year, month, 1)))
  const start = startOfWeek(first)
  return Array.from({ length: 6 }, (_, w) =>
    Array.from({ length: 7 }, (_, d) => addDays(start, w * 7 + d)),
  )
}

/** Недели, в которые попадает месяц дня `iso`: от четырёх до шести. */
export const monthWeeks = (iso: string): string[][] =>
  monthGrid(yearOf(iso), monthIndex(iso)).filter((week) =>
    week.some((day) => day.slice(0, 7) === iso.slice(0, 7)),
  )

/** Тот же день через `months` месяцев: 31 января → 28 февраля. */
export function addMonths(iso: string, months: number): string {
  const at = yearOf(iso) * 12 + monthIndex(iso) + months
  const [year, month] = [Math.floor(at / 12), at % 12]
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  return toIso(new Date(Date.UTC(year, month, Math.min(dayOfMonth(iso), last))))
}

/** «Ноябрь 2026». */
export const monthTitle = (iso: string) =>
  `${MONTHS[monthIndex(iso)]} ${yearOf(iso)}`
