/**
 * Прайс Daryo 2027: форматы публикаций и услуги с ценами с 01.01.2027.
 *
 *   npm run db:catalog   добавить позиции, которых ещё нет
 *
 * Позицию узнаём по SKU. Уже внесённую не трогаем вовсе — ни полей, ни цен:
 * повторный запуск не плодит дублей и не затирает правки в «Справочнике».
 * Пакеты (D27-043…058) и надбавка «+30%» (D27-059) сюда не входят.
 */
import { max } from 'drizzle-orm'
import { getDb } from '../src/db'
import { placementFormats, prices } from '../src/db/schema'
import { isUniqueViolation } from '../src/lib/forms'
import { FORMAT_COLORS } from '../src/lib/palette'

const VALID_FROM = '2027-01-01'

interface Item {
  sku: string
  name: string
  unit: string
  /** null — цена по договорённости, сумму вписывают вручную. */
  price: number | null
  slotsPerUnit?: number
  minQuantity?: number
  description?: string
}

interface Section {
  category: string
  /** Без канала выходить можно одновременно. */
  channel?: string
  kind?: 'service'
  description?: string
  items: Item[]
}

const SERIES = { unit: '10 выходов', slotsPerUnit: 10 }
/** Баннеры считаются тысячами показов, минимум — 300 000. */
const BANNER = { minQuantity: 300, description: 'Минимум 300 000 показов.' }
const VIDEO = 'Размещение готового видео клиента'
const POST = 'Post/Reels + Stories'
const CLIENT_POST = 'Пост на основе материала клиента'

// prettier-ignore
const CATALOG: Section[] = [
  { category: 'Сайт', items: [
    { sku: 'D27-001', name: 'Статья UZ', unit: '1 статья', price: 12_000_000 },
    { sku: 'D27-002', name: 'Статья RU', unit: '1 статья', price: 4_900_000 },
    { sku: 'D27-003', name: 'Статья EN', unit: '1 статья', price: 6_000_000 },
  ] },
  { category: 'Сайт', kind: 'service', items: [
    { sku: 'D27-004', name: 'Баннер', unit: '1000 vCPM', price: 30_000, ...BANNER },
    { sku: 'D27-005', name: 'Стандарт баннера', unit: '1000 CPM', price: 24_000, ...BANNER },
    { sku: 'D27-006', name: 'Видеобаннер', unit: '1000 CPM', price: 50_000, ...BANNER },
    { sku: 'D27-007', name: 'Full screen баннер', unit: '1000 CPM', price: 55_000, ...BANNER },
  ] },
  { category: 'Telegram', channel: 'Telegram Основной', items: [
    { sku: 'D27-008', name: 'Рекламный пост', unit: '1 пост', price: 11_000_000 },
    { sku: 'D27-009', name: 'Контекстная интеграция', ...SERIES, price: 8_000_000 },
  ] },
  { category: 'Telegram', channel: 'Telegram Русский', items: [
    { sku: 'D27-010', name: 'Рекламный пост', unit: '1 пост', price: 2_800_000 },
  ] },
  { category: 'Telegram', channel: 'Telegram Английский', items: [
    { sku: 'D27-011', name: 'Рекламный пост', unit: '1 пост', price: 4_000_000 },
    { sku: 'D27-012', name: 'Контекстная интеграция', ...SERIES, price: 2_900_000 },
  ] },
  { category: 'Telegram', channel: 'Telegram Спорт', items: [
    { sku: 'D27-013', name: 'Рекламный пост', unit: '1 пост', price: 3_500_000 },
    { sku: 'D27-014', name: 'Контекстная интеграция', ...SERIES, price: 3_600_000 },
  ] },
  { category: 'Telegram', channel: 'Telegram Lifestyle', items: [
    { sku: 'D27-015', name: 'Рекламный пост', unit: '1 пост', price: 3_500_000 },
    { sku: 'D27-016', name: 'Контекстная интеграция', ...SERIES, price: 3_600_000 },
  ] },
  { category: 'Instagram', channel: 'Instagram Основной', items: [
    { sku: 'D27-017', name: POST, unit: '1 пост', price: 7_200_000 },
    { sku: 'D27-018', name: `${POST}, коллаборация`, unit: '1 пост', price: 9_100_000 },
    { sku: 'D27-019', name: 'Stories', unit: '1 stories', price: 2_900_000 },
  ] },
  { category: 'Instagram', channel: 'Instagram Спорт', items: [
    { sku: 'D27-020', name: POST, unit: '1 пост', price: 6_200_000 },
    { sku: 'D27-021', name: `${POST}, коллаборация`, unit: '1 пост', price: 7_100_000 },
  ] },
  { category: 'Instagram', channel: 'Instagram Lifestyle', items: [
    { sku: 'D27-022', name: POST, unit: '1 пост', price: 6_200_000 },
    { sku: 'D27-023', name: `${POST}, коллаборация`, unit: '1 пост', price: 7_100_000 },
  ] },
  { category: 'YouTube', channel: 'YouTube Основной', items: [
    { sku: 'D27-024', name: VIDEO, unit: '1 пост', price: 9_000_000 },
  ] },
  { category: 'YouTube', channel: 'YouTube Sport', items: [
    { sku: 'D27-025', name: VIDEO, unit: '1 пост', price: 6_400_000 },
  ] },
  { category: 'YouTube', channel: 'YouTube Lifestyle', items: [
    { sku: 'D27-026', name: VIDEO, unit: '1 пост', price: 5_400_000 },
  ] },
  { category: 'YouTube', channel: 'YouTube Media', items: [
    { sku: 'D27-027', name: VIDEO, unit: '1 пост', price: 5_400_000 },
  ] },
  // Выходит на любом из каналов YouTube, на каком — решают при заказе.
  // Поэтому канала нет, и занятость этого канала сверяет менеджер.
  { category: 'YouTube', items: [
    { sku: 'D27-028', name: 'YouTube — Выпуск программы или спонсорство проекта', unit: '1 выход', price: 9_000_000,
      description: 'На соответствующем канале Daryo.' },
  ] },
  { category: 'YouTube', channel: 'YouTube Daryo yangiliklari', items: [
    { sku: 'D27-029', name: 'Интеграция готового ролика до 15 секунд', ...SERIES, price: 12_000_000 },
  ] },
  { category: 'Соцсети', channel: 'Facebook UZ', items: [
    { sku: 'D27-030', name: CLIENT_POST, unit: '1 пост', price: 2_900_000 },
  ] },
  { category: 'Соцсети', channel: 'LinkedIn EN', items: [
    { sku: 'D27-031', name: CLIENT_POST, unit: '1 пост', price: 3_500_000 },
  ] },
  { category: 'Редакционные услуги', kind: 'service', items: [
    { sku: 'D27-032', name: 'Написание PR-статьи UZ', unit: '1 статья', price: 3_000_000 },
    { sku: 'D27-033', name: 'Написание PR-статьи RU', unit: '1 статья', price: 3_000_000 },
    { sku: 'D27-034', name: 'Перевод материала', unit: '1 язык / до 3000 знаков', price: 1_100_000 },
  ] },
  { category: 'Производство', kind: 'service', items: [
    { sku: 'D27-035', name: 'Интервью / подкаст YouTube', unit: '1 интервью', price: 27_000_000,
      description: 'На соответствующем канале Daryo.' },
  ] },
  { category: 'Производство', kind: 'service', description: 'Мобильная редакция.', items: [
    { sku: 'D27-036', name: 'Фоторепортаж Ташкент', unit: '1 материал', price: 8_900_000 },
    { sku: 'D27-037', name: 'Видеосъёмка Ташкент до 8 минут', unit: '1 видео', price: 10_800_000 },
    { sku: 'D27-038', name: 'Видеосъёмка Ташкент до 8 минут, 2 формата', unit: '2 видео', price: 13_800_000 },
    { sku: 'D27-039', name: 'Выезд в регионы', unit: '2 человека', price: 5_000_000 },
  ] },
  { category: 'Производство', kind: 'service', description: 'Daryo Creative.', items: [
    { sku: 'D27-040', name: 'Комплект баннеров', unit: '1 концепция / 3 адаптации', price: 600_000 },
    { sku: 'D27-041', name: 'GIF / HTML5-баннер', unit: '1 концепция / 3 адаптации', price: 1_000_000 },
    { sku: 'D27-042', name: 'Адаптация видео под видеобаннер', unit: '1 видеоматериал', price: 1_200_000 },
  ] },
  { category: 'Надбавки', kind: 'service', items: [
    { sku: 'D27-060', name: 'Срочная подготовка и публикация', unit: 'доплата', price: 4_000_000 },
    { sku: 'D27-061', name: 'Дополнительное закрепление в Telegram', unit: '10 минут', price: 1_064_000 },
  ] },
  { category: 'Индивидуальные', kind: 'service', description: 'Цена по договорённости.', items: [
    { sku: 'D27-062', name: 'Рекламный ролик', unit: '', price: null },
    { sku: 'D27-063', name: 'Документальный фильм', unit: '', price: null },
  ] },
]

/** Соседние каналы — разного цвета; палитра короче прайса и повторяется. */
const rows = CATALOG.flatMap((s, i) =>
  s.items.map(({ price, ...item }) => ({
    price,
    format: {
      ...item,
      // Название в справочнике одно на всю базу, а «Рекламный пост» есть
      // в каждом канале Telegram.
      name: s.channel ? `${s.channel} — ${item.name}` : item.name,
      description: item.description ?? s.description ?? '',
      category: s.category,
      channel: s.channel ?? null,
      kind: s.kind ?? ('slot' as const),
      color: FORMAT_COLORS[i % FORMAT_COLORS.length].value,
    },
  })),
)

async function main() {
  const db = getDb()
  const [existing, [{ last }]] = await Promise.all([
    db.select({ sku: placementFormats.sku }).from(placementFormats),
    db.select({ last: max(placementFormats.position) }).from(placementFormats),
  ])
  const known = new Set(existing.map((f) => f.sku))
  const missing = rows.filter((r) => !known.has(r.format.sku))
  let position = last ?? 0
  let added = 0

  for (const { format, price } of missing) {
    const id = crypto.randomUUID()
    try {
      // Вместе: позиция без цены при повторном запуске осталась бы без неё.
      await db.batch([
        db.insert(placementFormats).values({
          ...format,
          id,
          position: ++position,
        }),
        ...(price === null
          ? []
          : [
              db.insert(prices).values({
                formatId: id,
                price: price.toFixed(2),
                validFrom: VALID_FROM,
                createdBy: 'Прайс 2027',
              }),
            ]),
      ])
      added++
    } catch (err) {
      if (!isUniqueViolation(err)) throw err
      console.error(
        `Пропущено ${format.sku}: «${format.name}» уже есть в справочнике под другим кодом`,
      )
      process.exitCode = 1
    }
  }
  console.log(
    `Добавлено: ${added}, уже было: ${rows.length - missing.length}, всего в прайсе: ${rows.length}`,
  )
}

main().then(
  () => process.exit(),
  (e) => {
    console.error(e)
    process.exit(1)
  },
)
