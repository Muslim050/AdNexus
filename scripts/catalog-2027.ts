/**
 * Прайс Daryo 2027: форматы публикаций, услуги и пакеты с ценами с 01.01.2027.
 *
 *   npm run db:catalog   добавить позиции, которых ещё нет
 *
 * Позицию узнаём по SKU. Уже внесённую не трогаем вовсе — ни полей, ни цен,
 * ни состава пакета: повторный запуск не плодит дублей и не затирает правки
 * в «Справочнике». Надбавка «+30%» (D27-059) сюда не входит.
 */
import { fileURLToPath } from 'node:url'
import { max } from 'drizzle-orm'
import { getDb } from '../src/db'
import {
  packageItems,
  packages,
  placementFormats,
  prices,
} from '../src/db/schema'
import { bannerUnit, type BannerMeasure } from '../src/lib/banners'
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
  /** Баннер считается показами: ему нужны место и период. */
  banner?: BannerMeasure
  /** Отдельно не продаётся, своей цены в прайсе нет. */
  packageOnly?: true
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
const banner = (measure: BannerMeasure) => ({
  banner: measure,
  unit: bannerUnit(measure),
  minQuantity: 300,
  description: 'Минимум 300 000 показов.',
})
const VIDEO = 'Размещение готового видео клиента'
const POST = 'Post/Reels + Stories'
const CLIENT_POST = 'Пост на основе материала клиента'
/** Есть только в составе пакетов. В прайсе кода нет — PKG-… наш. */
const IN_PACKAGE = { price: null, packageOnly: true } as const
const ANNOUNCE = { name: 'Анонс', unit: '1 анонс', ...IN_PACKAGE }

// prettier-ignore
const CATALOG: Section[] = [
  { category: 'Сайт', items: [
    { sku: 'D27-001', name: 'Статья UZ', unit: '1 статья', price: 12_000_000 },
    { sku: 'D27-002', name: 'Статья RU', unit: '1 статья', price: 4_900_000 },
    { sku: 'D27-003', name: 'Статья EN', unit: '1 статья', price: 6_000_000 },
  ] },
  { category: 'Сайт', kind: 'service', items: [
    { sku: 'D27-004', name: 'Баннер', price: 30_000, ...banner('vcpm') },
    { sku: 'D27-005', name: 'Стандарт баннера', price: 24_000, ...banner('cpm') },
    { sku: 'D27-006', name: 'Видеобаннер', price: 50_000, ...banner('cpm') },
    { sku: 'D27-007', name: 'Full screen баннер', price: 55_000, ...banner('cpm') },
  ] },
  { category: 'Telegram', channel: 'Telegram Основной', items: [
    { sku: 'D27-008', name: 'Рекламный пост', unit: '1 пост', price: 11_000_000 },
    { sku: 'D27-009', name: 'Контекстная интеграция', ...SERIES, price: 8_000_000 },
    { sku: 'PKG-001', ...ANNOUNCE },
  ] },
  { category: 'Telegram', channel: 'Telegram Русский', items: [
    { sku: 'D27-010', name: 'Рекламный пост', unit: '1 пост', price: 2_800_000 },
    { sku: 'PKG-002', ...ANNOUNCE },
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
    { sku: 'PKG-003', name: 'Работа журналиста и фотографа', unit: 'до 4 часов', ...IN_PACKAGE,
      description: 'Фото и обработка входят.' },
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

interface PackageSeed {
  sku: string
  name: string
  price: number
  /** Код формата, количество единиц и пометка. */
  items: [sku: string, quantity?: number, note?: string][]
  /** Что в таблице прайса неоднозначно и что взяли — в описание пакета. */
  notes?: string[]
  isActive?: false
}

const TG_MAIN = 'В прайсе канал Telegram не назван — взят основной.'
const TG_BOTH =
  'В прайсе каналы Telegram не названы — взяты основной и русский.'
const IG_MAIN = 'Аккаунт Instagram не назван — взят основной.'
const SHOOT = 'Вид съёмки не назван — взята видеосъёмка в Ташкенте до 8 минут.'
const YT_MAIN =
  'Для YouTube не названы канал и вид размещения — взято размещение видео на основном канале.'
const BANNER_TYPE = 'Вид баннера не назван — взят «Баннер» (1000 vCPM).'
const TG_KIND =
  'В прайсе «Telegram основной» без уточнения, пост это или анонс, — взят рекламный пост.'
const VIEWABLE =
  'Вид баннера не назван, показы видимые — взят «Баннер» (1000 vCPM).'

// prettier-ignore
const PACKAGES: PackageSeed[] = [
  { sku: 'D27-043', name: 'START', price: 20_400_000,
    items: [['D27-001'], ['PKG-001']] },
  { sku: 'D27-044', name: 'START UZ/RU', price: 26_600_000,
    items: [['D27-001'], ['D27-002'], ['PKG-001'], ['PKG-002'], ['D27-030']] },
  { sku: 'D27-045', name: 'SOCIAL', price: 27_100_000,
    items: [['D27-001'], ['PKG-001'], ['D27-017'], ['D27-030']],
    notes: [IG_MAIN] },
  { sku: 'D27-046', name: 'SOCIAL UZ/RU', price: 33_700_000,
    items: [['D27-001'], ['D27-002'], ['PKG-001'], ['PKG-002'], ['D27-017'], ['D27-030']],
    notes: [IG_MAIN] },
  { sku: 'D27-047', name: 'VIDEO REACH', price: 49_000_000,
    items: [['D27-001'], ['PKG-001'], ['D27-017'], ['D27-037'], ['D27-024'], ['D27-030'], ['D27-004', 300]],
    notes: [TG_MAIN, IG_MAIN, SHOOT, YT_MAIN, BANNER_TYPE] },
  { sku: 'D27-048', name: 'VIDEO STORY', price: 42_300_000,
    items: [['D27-001'], ['PKG-001'], ['D27-037'], ['D27-024'], ['D27-030']],
    notes: [TG_MAIN, SHOOT, YT_MAIN] },
  { sku: 'D27-049', name: 'SPORT VIDEO', price: 39_400_000,
    items: [['D27-001'], ['D27-013'], ['D27-021'], ['D27-037'], ['D27-025']],
    notes: [SHOOT, 'Вид размещения на YouTube Sport не назван — взято размещение видео.'] },
  { sku: 'D27-050', name: 'VIDEO REACH UZ/RU', price: 57_700_000, isActive: false,
    items: [['D27-001'], ['D27-002'], ['D27-008'], ['D27-010'], ['D27-017'], ['D27-037'], ['D27-030'], ['D27-004', 300]],
    notes: ['Отключён до уточнения: YouTube указан в каналах пакета, но не в составе.', TG_BOTH, IG_MAIN, SHOOT, BANNER_TYPE] },
  { sku: 'D27-051', name: 'VIDEO LAUNCH', price: 28_100_000,
    items: [['D27-001'], ['PKG-001'], ['D27-024'], ['D27-030']],
    notes: [TG_MAIN] },
  { sku: 'D27-052', name: 'VIDEO DISTRIBUTION', price: 26_400_000,
    items: [['D27-024'], ['D27-008'], ['D27-017'], ['D27-030']],
    notes: [TG_MAIN, IG_MAIN] },
  { sku: 'D27-053', name: 'EVENT TASHKENT', price: 24_100_000,
    items: [['PKG-003', 1, 'в Ташкенте'], ['D27-001'], ['D27-002'], ['PKG-001'], ['PKG-002'], ['D27-030']],
    notes: [TG_BOTH] },
  { sku: 'D27-054', name: 'EVENT REGION', price: 29_200_000,
    items: [['D27-039'], ['PKG-003', 1, 'в регионе'], ['D27-001'], ['D27-002'], ['PKG-001'], ['PKG-002'], ['D27-030']],
    notes: [TG_BOTH] },
  { sku: 'D27-055', name: 'FULL 360', price: 67_000_000,
    items: [['D27-001'], ['D27-002'], ['D27-003'], ['D27-008'], ['D27-010'], ['D27-011'], ['D27-017'], ['D27-037'], ['D27-024'], ['D27-030'], ['D27-004', 600]],
    notes: [IG_MAIN, SHOOT, YT_MAIN, BANNER_TYPE] },
  { sku: 'D27-056', name: 'BOOST — START', price: 10_700_000,
    items: [['D27-008'], ['D27-004', 90, 'Mobile'], ['D27-004', 10, 'Desktop']],
    notes: [TG_KIND, VIEWABLE] },
  { sku: 'D27-057', name: 'BOOST — REPLAY', price: 19_200_000,
    items: [['D27-008', 2, 'повторный контакт в течение двух дней'], ['D27-004', 135, 'Mobile'], ['D27-004', 15, 'Desktop']],
    notes: [TG_KIND, VIEWABLE] },
  { sku: 'D27-058', name: 'BOOST — SMM', price: 24_300_000,
    items: [['D27-008', 2], ['D27-018', 1, 'из материала клиента'], ['D27-004', 135, 'Mobile'], ['D27-004', 15, 'Desktop']],
    notes: [TG_KIND, 'Аккаунт Instagram не назван — взята коллаборация в основном.', VIEWABLE] },
]

const priceRow = (price: number) => ({
  price: price.toFixed(2),
  validFrom: VALID_FROM,
  createdBy: 'Прайс 2027',
})

/** Одну позицию внести не вышло — остальные вносим, но запуск неудачный. */
const skip = (sku: string, why: string) => {
  console.error(`Пропущено ${sku}: ${why}`)
  process.exitCode = 1
}

export async function loadCatalog() {
  await loadFormats()
  await loadPackages()
}

async function loadFormats() {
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
          : [db.insert(prices).values({ ...priceRow(price), formatId: id })]),
      ])
      added++
    } catch (err) {
      if (!isUniqueViolation(err)) throw err
      skip(
        format.sku,
        `«${format.name}» уже есть в справочнике под другим кодом`,
      )
    }
  }
  console.log(
    `Позиции — добавлено: ${added}, уже было: ${rows.length - missing.length}, всего в прайсе: ${rows.length}`,
  )
}

async function loadPackages() {
  const db = getDb()
  const [formats, existing, [{ last }]] = await Promise.all([
    db
      .select({ id: placementFormats.id, sku: placementFormats.sku })
      .from(placementFormats),
    db.select({ sku: packages.sku }).from(packages),
    db.select({ last: max(packages.position) }).from(packages),
  ])
  const formatId = new Map(formats.map((f) => [f.sku, f.id]))
  const known = new Set(existing.map((p) => p.sku))
  const missing = PACKAGES.filter((p) => !known.has(p.sku))
  let position = last ?? 0
  let added = 0

  for (const { price, items, notes = [], ...pkg } of missing) {
    const id = crypto.randomUUID()
    const content = items.flatMap(([sku, quantity = 1, note = ''], i) => {
      const format = formatId.get(sku)
      return format
        ? [{ packageId: id, formatId: format, quantity, note, position: i }]
        : []
    })
    // Пакет с неполным составом хуже, чем его отсутствие.
    const absent = items.map(([sku]) => sku).filter((s) => !formatId.has(s))
    if (absent.length) {
      skip(pkg.sku, `в справочнике нет позиций ${absent.join(', ')}`)
      continue
    }
    try {
      await db.batch([
        db.insert(packages).values({
          ...pkg,
          id,
          description: notes.join('\n'),
          position: ++position,
        }),
        db.insert(packageItems).values(content),
        db.insert(prices).values({ ...priceRow(price), packageId: id }),
      ])
      added++
    } catch (err) {
      if (!isUniqueViolation(err)) throw err
      skip(pkg.sku, `пакет «${pkg.name}» уже есть под другим кодом`)
    }
  }
  console.log(
    `Пакеты — добавлено: ${added}, уже было: ${PACKAGES.length - missing.length}, всего в прайсе: ${PACKAGES.length}`,
  )
}

// Тест берёт отсюда функцию, а не запускает скрипт.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  loadCatalog().then(
    () => process.exit(),
    (e) => {
      console.error(e)
      process.exit(1)
    },
  )
}
