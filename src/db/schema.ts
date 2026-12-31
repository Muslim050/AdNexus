import { sql } from 'drizzle-orm'
import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import type { AuditAction, AuditEntity, AuditValues } from '../lib/audit'
import type { ReportData } from '../lib/clientReport'
import type { AdvertiserKind, AdvertiserStatus } from '../lib/advertisers'
import type { BannerDevice, BannerMeasure } from '../lib/banners'
import type { BookingStatus } from '../lib/bookings'
import type { DocData, DocKind } from '../lib/documents'
import type { FactOutcome } from '../lib/facts'
import type { AttachedFile } from '../lib/files'
import type { FormatKind } from '../lib/formats'
import type { MaterialStatus } from '../lib/materials'
import type { SavedColumns, StatementResult } from '../lib/statement'
import type { StatStatus } from '../lib/stats'
import type { OfferData } from '../lib/offers'
import type { Role } from '../lib/roles'

/*
  Логика платформы проектируется заново, а не переносится из Global Expo.
  Цепочка «рекламодатель → договор → кампания» — по образцу Setanta,
  без лиг; пакеты прайса — свои.
*/

const createdAt = () =>
  timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
const updatedAt = () =>
  timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date())

/** Учётные записи кабинета. Пароль — scrypt с солью, сам пароль не хранится. */
export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  /** Логин в нижнем регистре — вход не зависит от регистра. */
  login: text('login').notNull().unique(),
  /** Как показываем: «Имя Фамилия», а без них — логин. */
  name: text('name').notNull(),
  firstName: text('first_name').notNull().default(''),
  lastName: text('last_name').notNull().default(''),
  email: text('email').notNull().default(''),
  /** Девять цифр без кода +998. */
  phone: text('phone').notNull().default(''),
  role: text('role').$type<Role>().notNull(),
  /** Бренд учётной записи рекламодателя: что он видит и бронирует. */
  advertiserId: uuid('advertiser_id').references(
    (): AnyPgColumn => advertisers.id,
    { onDelete: 'set null' },
  ),
  salt: text('salt').notNull(),
  hash: text('hash').notNull(),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
})

/** Неудачные попытки входа по ключу — общий лимит для всех экземпляров. */
export const loginAttempts = pgTable('login_attempts', {
  key: text('key').primaryKey(),
  count: integer('count').notNull(),
  until: timestamp('until', { withTimezone: true }).notNull(),
})

/* ------------------------- рекламодатели и договоры ------------------------- */

/** Клиент: бренд-рекламодатель или агентство, которое ведёт бренды. */
export const advertisers = pgTable(
  'advertisers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    kind: text('kind').$type<AdvertiserKind>().notNull().default('brand'),
    name: text('name').notNull(),
    /** Юр. лицо — подставляется в договоры бренда. */
    legalName: text('legal_name').notNull().default(''),
    contact: text('contact').notNull().default(''),
    email: text('email').notNull().default(''),
    status: text('status')
      .$type<AdvertiserStatus>()
      .notNull()
      .default('active'),
    /** Без файла новую бронь этого бренда не создать. */
    creativeRequired: boolean('creative_required').notNull().default(false),
    /** Реквизиты — по строке на пункт. */
    requisites: text('requisites').notNull().default(''),
    /** Ответственный менеджер: чей это клиент. Назначает только admin. */
    managerId: uuid('manager_id').references((): AnyPgColumn => users.id),
    color: text('color').notNull().default('#0E7745'),
    /** Логотип в приватном Blob; без него — инициалы на цвете бренда. */
    logo: jsonb('logo').$type<AttachedFile>(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('advertisers_kind_check', sql`${t.kind} in ('brand', 'agency')`),
  ],
)

export const AGENCY_LINK_INDEX = 'agency_brands_open_unique'

/**
 * Какие бренды ведёт агентство и когда. Бренд могут вести несколько агентств
 * сразу. Заказы от связи не зависят: закрыли её — прежние остаются как были.
 */
export const agencyBrands = pgTable(
  'agency_brands',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    agencyId: uuid('agency_id')
      .notNull()
      .references(() => advertisers.id),
    brandId: uuid('brand_id')
      .notNull()
      .references(() => advertisers.id),
    startDate: date('start_date', { mode: 'string' }).notNull(),
    /** Последний день связи; пусто — действует. */
    endDate: date('end_date', { mode: 'string' }),
    createdBy: text('created_by').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    // Одна открытая связь на пару: двойной клик вторую не создаст.
    uniqueIndex(AGENCY_LINK_INDEX)
      .on(t.agencyId, t.brandId)
      .where(sql`${t.endDate} is null`),
    index('agency_brands_brand_idx').on(t.brandId),
    check('agency_brands_period_check', sql`${t.endDate} >= ${t.startDate}`),
    check('agency_brands_pair_check', sql`${t.agencyId} <> ${t.brandId}`),
  ],
)

/** Статус договора — как в Setanta. */
export type ContractStatus = 'active' | 'completed' | 'terminated'

/** Договор клиента: бренда или агентства. Кампании создаются из договора. */
export const contracts = pgTable(
  'contracts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    advertiserId: uuid('advertiser_id')
      .notNull()
      .references(() => advertisers.id),
    /** Номер уникален по всей базе: иначе один номер всплывёт у двух брендов. */
    number: text('number').notNull().unique(),
    /** Рекламная кампания, под которую заключён договор. */
    campaignName: text('campaign_name').notNull().default(''),
    legalName: text('legal_name').notNull().default(''),
    startDate: date('start_date', { mode: 'string' }),
    endDate: date('end_date', { mode: 'string' }),
    /** Сроки оплаты. */
    paymentDate: date('payment_date', { mode: 'string' }),
    status: text('status').$type<ContractStatus>().notNull().default('active'),
    /** Скидка по договору, % — подтягивается в бронь слота. */
    discount: numeric('discount', { precision: 5, scale: 2 })
      .notNull()
      .default('0'),
    /** Сколько процентов суммы нужно зачесть до выхода; 0 — оплата по сроку. */
    prepayPercent: numeric('prepay_percent', { precision: 5, scale: 2 })
      .notNull()
      .default('0'),
    /** Скан договора в приватном Blob. */
    file: jsonb('file').$type<AttachedFile>(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('contracts_advertiser_idx').on(t.advertiserId),
    check(
      'contracts_prepay_percent_check',
      sql`${t.prepayPercent} between 0 and 100`,
    ),
  ],
)

export const PERMIT_REQUEST_INDEX = 'publication_permits_request_unique'

/**
 * Разрешения выпускать публикации договора, несмотря на просрочку. Строки не
 * удаляем: по ним видно, было ли разрешение в момент выхода.
 */
export const publicationPermits = pgTable(
  'publication_permits',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    contractId: uuid('contract_id')
      .notNull()
      .references(() => contracts.id),
    /** Последний плановый день, на который оно действует. */
    untilDate: date('until_date', { mode: 'string' }).notNull(),
    reason: text('reason').notNull(),
    /** Ключ открытой формы: повтор отправки второе разрешение не создаёт. */
    requestKey: uuid('request_key').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: createdAt(),
    /** Кто отозвал или заменил новым; пусто — не отозвано. */
    revokedBy: text('revoked_by').notNull().default(''),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex(PERMIT_REQUEST_INDEX).on(t.requestKey),
    index('publication_permits_contract_idx').on(t.contractId, t.createdAt),
  ],
)

/**
 * Рекламная кампания. Создаётся из договора бренда; срок договора
 * и юр. лицо копируются снимком — правка договора их не меняет.
 */
export const campaigns = pgTable(
  'campaigns',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    advertiserId: uuid('advertiser_id')
      .notNull()
      .references(() => advertisers.id),
    contractId: uuid('contract_id')
      .notNull()
      .references(() => contracts.id),
    name: text('name').notNull(),
    startDate: date('start_date', { mode: 'string' }).notNull(),
    endDate: date('end_date', { mode: 'string' }).notNull(),
    legalName: text('legal_name').notNull().default(''),
    contractStart: date('contract_start', { mode: 'string' }),
    contractEnd: date('contract_end', { mode: 'string' }),
    /** Кто создал — имя из сессии. */
    createdBy: text('created_by').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('campaigns_advertiser_idx').on(t.advertiserId),
    index('campaigns_contract_idx').on(t.contractId),
    check('campaigns_period_check', sql`${t.endDate} >= ${t.startDate}`),
  ],
)

/* ------------------------ календарь публикаций ------------------------ */

/**
 * Справочник: форматы публикаций («Telegram Основной — Рекламный пост») и
 * услуги без времени выхода («Перевод материала»).
 */
export const placementFormats = pgTable(
  'placement_formats',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** Код позиции прайса — по нему загрузка узнаёт уже внесённое. */
    sku: text('sku').unique(),
    name: text('name').notNull().unique(),
    /** Раздел прайса: «Сайт», «Telegram», «Производство»… */
    category: text('category').notNull().default(''),
    /**
     * Место, которое занимает публикация: «Telegram Основной». Форматы одного
     * канала в одну минуту не бронируются. Пусто — выходить можно
     * одновременно (статьи UZ, RU и EN на сайте).
     */
    channel: text('channel'),
    /** slot — публикация со временем выхода, service — услуга без слота. */
    kind: text('kind').$type<FormatKind>().notNull().default('slot'),
    /** За что цена: «1 пост», «10 выходов», «1000 vCPM». */
    unit: text('unit').notNull().default(''),
    /** Сколько выходов в единице: 10 у «10 выходов». */
    slotsPerUnit: integer('slots_per_unit').notNull().default(1),
    /** Меньше стольких единиц отдельно не продаём. */
    minQuantity: integer('min_quantity').notNull().default(1),
    /**
     * Баннер: единица — 1000 показов, обычных (cpm) или видимых (vcpm). Продаётся
     * на место и период из `banner_pools`. Пусто — не баннер.
     */
    banner: text('banner').$type<BannerMeasure>(),
    /** Отдельно не продаётся: анонс, работа журналиста и фотографа. */
    packageOnly: boolean('package_only').notNull().default(false),
    /** Цвет слота в календаре — hex из палитры справочника. */
    color: text('color').notNull(),
    /** Описание формата для менеджеров и рекламодателей. */
    description: text('description').notNull().default(''),
    /** Что входит в публикацию — по пункту на строку. */
    includes: text('includes').notNull().default(''),
    /** Сумма показов, которую даёт публикация. */
    impressions: bigint('impressions', { mode: 'number' }).notNull().default(0),
    /** Стоимость одного показа, сум: расчёт, пока в prices нет цены на дату. */
    pricePerImpression: numeric('price_per_impression', {
      precision: 14,
      scale: 2,
    })
      .notNull()
      .default('0'),
    /** Превью: фото и видео формата в приватном Blob. */
    media: jsonb('media')
      .$type<AttachedFile[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    /** Порядок в списках и легенде календаря. */
    position: integer('position').notNull().default(0),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check(
      'placement_formats_kind_check',
      sql`${t.kind} in ('slot', 'service')`,
    ),
    check(
      'placement_formats_quantity_check',
      sql`${t.slotsPerUnit} >= 1 and ${t.minQuantity} >= 1`,
    ),
    check(
      'placement_formats_banner_check',
      sql`${t.banner} is null or (${t.banner} in ('cpm', 'vcpm') and ${t.kind} = 'service')`,
    ),
  ],
)

/* -------------------------------- баннеры -------------------------------- */

export const BANNER_POOL_INDEX = 'banner_pools_place_unique'

/**
 * Место на сайте и устройство: «Главная, верх» для Mobile и для Desktop — два
 * пула. Все продукты места тратят одну ёмкость.
 */
export const bannerPools = pgTable(
  'banner_pools',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    place: text('place').notNull(),
    device: text('device').$type<BannerDevice>().notNull(),
    /**
     * Сколько из 100 показов видимые. Ёмкость — в обычных показах, поэтому
     * видимый показ (vCPM) занимает больше одного. 100 — счёт один к одному.
     */
    viewability: integer('viewability').notNull().default(100),
    position: integer('position').notNull().default(0),
    isActive: boolean('is_active').notNull().default(true),
    updatedBy: text('updated_by').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex(BANNER_POOL_INDEX).on(t.place, t.device),
    check(
      'banner_pools_device_check',
      sql`${t.device} in ('mobile', 'desktop')`,
    ),
    check(
      'banner_pools_viewability_check',
      sql`${t.viewability} between 1 and 100`,
    ),
  ],
)

/** Какие продукты прайса продают на этом месте. */
export const bannerPoolFormats = pgTable(
  'banner_pool_formats',
  {
    poolId: uuid('pool_id')
      .notNull()
      .references(() => bannerPools.id, { onDelete: 'cascade' }),
    formatId: uuid('format_id')
      .notNull()
      .references(() => placementFormats.id),
  },
  (t) => [
    primaryKey({ columns: [t.poolId, t.formatId] }),
    index('banner_pool_formats_format_idx').on(t.formatId),
  ],
)

export const BANNER_CAPACITY_INDEX = 'banner_capacity_period_unique'

/**
 * Ёмкость места за период, внесённая вручную. Не правится: новая запись на тот
 * же период заменяет прежнюю, а та остаётся с отметкой, кто и когда заменил.
 * Действующие периоды одного места не пересекаются.
 */
export const bannerCapacity = pgTable(
  'banner_capacity',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    poolId: uuid('pool_id')
      .notNull()
      .references(() => bannerPools.id),
    startDate: date('start_date', { mode: 'string' }).notNull(),
    /** Последний день периода. */
    endDate: date('end_date', { mode: 'string' }).notNull(),
    /** Показов за весь период, не за день. */
    impressions: bigint('impressions', { mode: 'number' }).notNull(),
    /** На какой день этот прогноз. */
    measuredOn: date('measured_on', { mode: 'string' }).notNull(),
    source: text('source').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: createdAt(),
    /** Заменена или убрана; пусто — действует. */
    voidedBy: text('voided_by').notNull().default(''),
    voidedAt: timestamp('voided_at', { withTimezone: true }),
  },
  (t) => [
    // Двойной клик вторую такую же не создаст.
    uniqueIndex(BANNER_CAPACITY_INDEX)
      .on(t.poolId, t.startDate, t.endDate)
      .where(sql`${t.voidedAt} is null`),
    check('banner_capacity_period_check', sql`${t.endDate} >= ${t.startDate}`),
    check('banner_capacity_impressions_check', sql`${t.impressions} >= 0`),
  ],
)

/** Пакет прайса: несколько позиций по одной цене («START», «FULL 360»). */
export const packages = pgTable('packages', {
  id: uuid('id').primaryKey().defaultRandom(),
  /** Код позиции прайса — по нему загрузка узнаёт уже внесённое. */
  sku: text('sku').unique(),
  name: text('name').notNull().unique(),
  description: text('description').notNull().default(''),
  /** Порядок в справочнике. */
  position: integer('position').notNull().default(0),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
})

/**
 * Состав пакета. Один формат может стоять в двух строках с разной пометкой:
 * показы баннера отдельно для Mobile и Desktop.
 */
export const packageItems = pgTable(
  'package_items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    packageId: uuid('package_id')
      .notNull()
      .references(() => packages.id, { onDelete: 'cascade' }),
    formatId: uuid('format_id')
      .notNull()
      .references(() => placementFormats.id),
    /** В единицах формата: 300 у «300 000 показов» при цене за 1000. */
    quantity: integer('quantity').notNull().default(1),
    note: text('note').notNull().default(''),
    position: integer('position').notNull().default(0),
  },
  (t) => [
    index('package_items_package_idx').on(t.packageId, t.position),
    check('package_items_quantity_check', sql`${t.quantity} >= 1`),
  ],
)

/**
 * Прайс: цена единицы формата или пакета целиком с даты начала. Новая цена —
 * новая строка, старые не переписываются. У строк с одной датой действует
 * последняя по seq — так исправляют опечатку.
 */
export const prices = pgTable(
  'prices',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** Заполнено ровно одно: формат или пакет. */
    formatId: uuid('format_id').references(() => placementFormats.id),
    packageId: uuid('package_id').references(() => packages.id),
    price: numeric('price', { precision: 16, scale: 2 }).notNull(),
    /** Первый день публикаций по этой цене. */
    validFrom: date('valid_from', { mode: 'string' }).notNull(),
    seq: bigint('seq', { mode: 'number' })
      .notNull()
      .generatedAlwaysAsIdentity(),
    createdBy: text('created_by').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index('prices_format_idx').on(t.formatId, t.validFrom),
    index('prices_package_idx').on(t.packageId, t.validFrom),
    check('prices_price_check', sql`${t.price} > 0`),
    check(
      'prices_target_check',
      sql`num_nonnulls(${t.formatId}, ${t.packageId}) = 1`,
    ),
  ],
)

export const OFFER_REQUEST_INDEX = 'offers_request_unique'

/**
 * Коммерческое предложение — до договора и заказа: слотов не держит и продажей
 * не считается. `data` — снимок, правка идёт новой версией с тем же номером.
 */
export const offers = pgTable(
  'offers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    number: integer('number').notNull(),
    version: integer('version').notNull(),
    /** Пусто — клиента ещё нет в базе, его имя в снимке. */
    advertiserId: uuid('advertiser_id').references(() => advertisers.id),
    /** Кто составил: без карточки клиента КП — его. */
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id),
    data: jsonb('data').$type<OfferData>().notNull(),
    /** Последний день, когда предложение можно принять. */
    validUntil: date('valid_until', { mode: 'string' }).notNull(),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
    acceptedBy: text('accepted_by').notNull().default(''),
    /** Чем клиент подтвердил согласие. */
    acceptedNote: text('accepted_note').notNull().default(''),
    voidedAt: timestamp('voided_at', { withTimezone: true }),
    voidedBy: text('voided_by').notNull().default(''),
    /** До какого дня открывается по ссылке без входа. */
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    /** Ключ открытой формы: повтор отправки второе КП не создаёт. */
    requestKey: uuid('request_key').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex(OFFER_REQUEST_INDEX).on(t.requestKey),
    uniqueIndex('offers_number_unique').on(t.number, t.version),
    index('offers_advertiser_idx').on(t.advertiserId),
  ],
)

export const ORDER_REQUEST_INDEX = 'orders_request_key_unique'
/** Из одного КП — один заказ. Отменили заказ — КП снова свободно. */
export const ORDER_OFFER_INDEX = 'orders_offer_unique'

/**
 * Заказ: публикации, пакеты и услуги одного клиента по одному договору.
 * Статуса у заказа нет: он виден по его публикациям.
 */
export const orders = pgTable(
  'orders',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** Номер для людей. Пропуски бывают: отменённая запись номер съедает. */
    number: integer('number').notNull().generatedAlwaysAsIdentity().unique(),
    advertiserId: uuid('advertiser_id')
      .notNull()
      .references(() => advertisers.id),
    contractId: uuid('contract_id')
      .notNull()
      .references(() => contracts.id),
    campaignName: text('campaign_name').notNull(),
    managerId: uuid('manager_id')
      .notNull()
      .references(() => users.id),
    comment: text('comment').notNull().default(''),
    /** «Оплатить до». null — срока нет, такой долг просрочкой не считается. */
    paymentDue: date('payment_due', { mode: 'string' }),
    /** Ключ открытой формы: повтор отправки второй заказ не создаёт. */
    requestKey: uuid('request_key').notNull(),
    /** Принятое КП, из которого оформлен заказ. */
    offerId: uuid('offer_id').references(() => offers.id),
    createdBy: text('created_by').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex(ORDER_REQUEST_INDEX).on(t.requestKey),
    uniqueIndex(ORDER_OFFER_INDEX).on(t.offerId),
    index('orders_advertiser_idx').on(t.advertiserId),
    index('orders_contract_idx').on(t.contractId),
  ],
)

/**
 * Позиция заказа — формат или пакет. Название, цена и скидка — снимок на
 * момент оформления: правка прайса и договора заказ не меняет.
 */
export const orderItems = pgTable(
  'order_items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    /** Заполнено ровно одно: формат или пакет. */
    formatId: uuid('format_id').references(() => placementFormats.id),
    packageId: uuid('package_id').references(() => packages.id),
    quantity: integer('quantity').notNull(),
    name: text('name').notNull(),
    unit: text('unit').notNull().default(''),
    /** Стоимость всей позиции по прайсу до скидки; пусто — цены не было. */
    price: numeric('price', { precision: 16, scale: 2 }),
    /** Скидка договора, %. У пакета — 0: на пакеты она не действует. */
    discount: numeric('discount', { precision: 5, scale: 2 })
      .notNull()
      .default('0'),
    /** Итог позиции: по расчёту или вписанный сотрудником. */
    amount: numeric('amount', { precision: 16, scale: 2 }).notNull(),
    position: integer('position').notNull().default(0),
  },
  (t) => [
    index('order_items_order_idx').on(t.orderId, t.position),
    check('order_items_quantity_check', sql`${t.quantity} >= 1`),
    check('order_items_amount_check', sql`${t.amount} >= 0`),
    check(
      'order_items_target_check',
      sql`num_nonnulls(${t.formatId}, ${t.packageId}) = 1`,
    ),
  ],
)

/**
 * Услуги заказа — без слота в календаре: сколько, к какому дню и кто отметил
 * выполнение. Сумма отдельной услуги — в её позиции.
 */
export const orderServices = pgTable(
  'order_services',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orderItemId: uuid('order_item_id')
      .notNull()
      .references(() => orderItems.id, { onDelete: 'cascade' }),
    formatId: uuid('format_id')
      .notNull()
      .references(() => placementFormats.id),
    name: text('name').notNull(),
    unit: text('unit').notNull().default(''),
    /** В единицах услуги: 300 у «300 000 показов» при цене за 1000. */
    quantity: integer('quantity').notNull(),
    note: text('note').notNull().default(''),
    /** К какому дню сделать; у баннера — последний день показа. */
    dueDate: date('due_date', { mode: 'string' }).notNull(),
    /** Баннер: первый день показа, место и сколько его ёмкости занято. */
    startDate: date('start_date', { mode: 'string' }),
    poolId: uuid('pool_id').references(() => bannerPools.id),
    /** В обычных показах, снимок: новую долю видимых к проданному не применяем. */
    poolLoad: bigint('pool_load', { mode: 'number' }),
    doneAt: timestamp('done_at', { withTimezone: true }),
    doneBy: text('done_by').notNull().default(''),
    position: integer('position').notNull().default(0),
  },
  (t) => [
    index('order_services_item_idx').on(t.orderItemId, t.position),
    check('order_services_quantity_check', sql`${t.quantity} >= 1`),
    index('order_services_pool_idx').on(t.poolId, t.startDate),
    check(
      'order_services_banner_check',
      sql`num_nonnulls(${t.poolId}, ${t.startDate}, ${t.poolLoad}) in (0, 3)`,
    ),
    check(
      'order_services_period_check',
      sql`${t.dueDate} >= ${t.startDate} and ${t.poolLoad} > 0`,
    ),
  ],
)

export const BANNER_FACT_REQUEST_INDEX = 'banner_facts_request_unique'

/**
 * Показы баннера по факту: всего с начала периода на день замера. Новое число —
 * новая версия, действует последняя. Пока они есть, позицию не снять: внешний
 * ключ без каскада.
 */
export const bannerFacts = pgTable(
  'banner_facts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    serviceId: uuid('service_id')
      .notNull()
      .references(() => orderServices.id),
    /** 1, 2, 3… внутри услуги. */
    version: integer('version').notNull(),
    /** В единицах продукта: у vCPM — видимые показы. */
    impressions: bigint('impressions', { mode: 'number' }).notNull(),
    measuredOn: date('measured_on', { mode: 'string' }).notNull(),
    source: text('source').notNull(),
    /** Ключ открытой формы: повтор отправки вторую версию не создаёт. */
    requestKey: uuid('request_key').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex(BANNER_FACT_REQUEST_INDEX).on(t.requestKey),
    uniqueIndex('banner_facts_version_unique').on(t.serviceId, t.version),
    check('banner_facts_impressions_check', sql`${t.impressions} >= 0`),
  ],
)

/**
 * Правила канала: сколько публикаций в день и через сколько минут. Пусто —
 * правила нет. Канал — как в `placement_formats.channel`, буква в букву.
 */
export const channelRules = pgTable(
  'channel_rules',
  {
    channel: text('channel').primaryKey(),
    dailyLimit: integer('daily_limit'),
    minInterval: integer('min_interval'),
    updatedBy: text('updated_by').notNull(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('channel_rules_limit_check', sql`${t.dailyLimit} >= 1`),
    check(
      'channel_rules_interval_check',
      sql`${t.minInterval} between 1 and 1440`,
    ),
  ],
)

export const CHANNEL_BLOCK_INDEX = 'channel_blocks_period_unique'

/** Дни, на которые канал закрыт. Принятые раньше брони остаются. */
export const channelBlocks = pgTable(
  'channel_blocks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    channel: text('channel').notNull(),
    startDate: date('start_date', { mode: 'string' }).notNull(),
    /** Последний закрытый день. */
    endDate: date('end_date', { mode: 'string' }).notNull(),
    reason: text('reason').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    // Двойной клик вторую такую же не создаст.
    uniqueIndex(CHANNEL_BLOCK_INDEX).on(t.channel, t.startDate, t.endDate),
    check('channel_blocks_period_check', sql`${t.endDate} >= ${t.startDate}`),
  ],
)

export const BOOKING_CHANNEL_INDEX = 'bookings_channel_unique'

/**
 * Бронь временного слота: дата и время по Ташкенту, формат, менеджер
 * и номер заказа. Один формат и один канал в одну минуту — одна бронь.
 */
export const bookings = pgTable(
  'bookings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    date: date('date', { mode: 'string' }).notNull(),
    /** Время слота 'HH:MM' по Ташкенту. */
    time: text('time').notNull(),
    formatId: uuid('format_id')
      .notNull()
      .references(() => placementFormats.id),
    /** Канал формата: пост и коллаборация — одно место в ленте. */
    channel: text('channel'),
    /** Менеджер, за которым слот. Бронь рекламодателя ждёт, пока его назначат. */
    managerId: uuid('manager_id').references(() => users.id),
    /** Воронка брони: Отправлен → Получен → Рассматривается → Активен → Выполнен. */
    status: text('status').$type<BookingStatus>().notNull().default('sent'),
    /** Сумма публикации, сум. Оплачено — сумма зачётов в payment_allocations. */
    amount: numeric('amount', { precision: 16, scale: 2 })
      .notNull()
      .default('0'),
    /** Бренд и договор слота: из договора подтягиваются номер, скидка, файл и срок. */
    advertiserId: uuid('advertiser_id').references(() => advertisers.id),
    contractId: uuid('contract_id').references(() => contracts.id),
    /** Позиция заказа; пусто — одиночная бронь. */
    orderItemId: uuid('order_item_id').references(() => orderItems.id),
    /** Рекламная кампания — по умолчанию из договора, можно поправить. */
    campaignName: text('campaign_name').notNull().default(''),
    /**
     * Материал слота (креатив, ТЗ) в приватном Blob — файл последней версии.
     * Все версии и согласование — в booking_materials.
     */
    file: jsonb('file').$type<AttachedFile>(),
    comment: text('comment').notNull().default(''),
    createdBy: text('created_by').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('bookings_date_idx').on(t.date, t.time),
    index('bookings_order_item_idx').on(t.orderItemId),
    index('bookings_contract_idx').on(t.contractId),
    uniqueIndex('bookings_slot_unique').on(t.formatId, t.date, t.time),
    uniqueIndex(BOOKING_CHANNEL_INDEX)
      .on(t.channel, t.date, t.time)
      .where(sql`${t.channel} is not null`),
    check(
      'bookings_time_check',
      sql`${t.time} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'`,
    ),
  ],
)

export const PAYMENT_REQUEST_INDEX = 'payments_request_key_unique'

/**
 * Поступление по договору. Куда ушли деньги — в зачётах, незачтённое — аванс.
 * Порядок: по дате оплаты, затем по seq (внесённые в одну минуту не
 * перемешиваются).
 */
export const payments = pgTable(
  'payments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    contractId: uuid('contract_id')
      .notNull()
      .references(() => contracts.id),
    amount: numeric('amount', { precision: 16, scale: 2 }).notNull(),
    /** Дату и время оплаты задаёт сотрудник — можно задним числом. */
    paidAt: timestamp('paid_at', { withTimezone: true }).notNull(),
    seq: bigint('seq', { mode: 'number' })
      .notNull()
      .generatedAlwaysAsIdentity(),
    comment: text('comment').notNull().default(''),
    /** Ключ открытой формы: повтор отправки второе поступление не создаёт. */
    requestKey: uuid('request_key').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex(PAYMENT_REQUEST_INDEX).on(t.requestKey),
    index('payments_contract_idx').on(t.contractId, t.paidAt),
    check('payments_amount_check', sql`${t.amount} > 0`),
  ],
)

export const STATEMENT_REQUEST_INDEX = 'statement_imports_request_key_unique'
export const STATEMENT_OPERATION_INDEX = 'statement_rows_operation_unique'

/** Загруженная банковская выписка. Записи не правят и не удаляют. */
export const statementImports = pgTable(
  'statement_imports',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    fileName: text('file_name').notNull(),
    /** SHA-256 файла: узнать, что его уже загружали. */
    checksum: text('checksum').notNull(),
    /** Счёт получателя: номера операций уникальны внутри него. */
    account: text('account').notNull(),
    /** Какие столбцы выбрали — подставить для этого счёта в следующий раз. */
    columns: jsonb('columns').$type<SavedColumns>().notNull(),
    /** Ключ открытой формы: повтор отправки ничего не вносит. */
    requestKey: uuid('request_key').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex(STATEMENT_REQUEST_INDEX).on(t.requestKey),
    index('statement_imports_account_idx').on(t.account, t.createdAt),
  ],
)

/** Каждая строка выписки и что с ней стало. */
export const statementRows = pgTable(
  'statement_rows',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    importId: uuid('import_id')
      .notNull()
      .references(() => statementImports.id),
    /** Номер строки в файле. */
    line: integer('line').notNull(),
    account: text('account').notNull(),
    /** Номер операции банка; пусто — в файле его нет. */
    ref: text('ref').notNull().default(''),
    day: date('day', { mode: 'string' }),
    amount: numeric('amount', { precision: 16, scale: 2 }),
    payer: text('payer').notNull().default(''),
    purpose: text('purpose').notNull().default(''),
    result: text('result').$type<StatementResult>().notNull(),
    /** Почему не готова: ошибка, повтор, договор не найден. */
    note: text('note').notNull().default(''),
    contractId: uuid('contract_id').references(() => contracts.id),
    /** Внесённое поступление. Удалили его — строку можно внести снова. */
    paymentId: uuid('payment_id').references(() => payments.id, {
      onDelete: 'set null',
    }),
  },
  (t) => [
    uniqueIndex('statement_rows_line_unique').on(t.importId, t.line),
    // Платёжки нумерует каждый плательщик сам: номера мало, нужен весь ключ.
    uniqueIndex(STATEMENT_OPERATION_INDEX)
      .on(t.account, t.ref, t.day, t.amount, t.payer)
      .where(sql`${t.paymentId} is not null and ${t.ref} <> ''`),
    index('statement_rows_payment_idx').on(t.paymentId),
    index('statement_rows_day_idx').on(t.account, t.day),
  ],
)

/** Повтор отправки формы затрат: имя индекса нужно действию. */
export const COST_REQUEST_INDEX = 'order_costs_request_key'
/** Документ — у одной затраты: удаляют её, удаляется и он. */
export const COST_FILE_INDEX = 'order_costs_file_unique'

/**
 * Прямая затрата заказа: только уже понесённый расход, без зарплат и плановой
 * себестоимости. Пока запись есть, заказ и её позицию не удалить: внешние ключи
 * без каскада.
 */
export const orderCosts = pgTable(
  'order_costs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id),
    /** Пусто — затрата на весь заказ. */
    orderItemId: uuid('order_item_id').references(() => orderItems.id),
    category: text('category').notNull(),
    amount: numeric('amount', { precision: 16, scale: 2 }).notNull(),
    spentOn: date('spent_on', { mode: 'string' }).notNull(),
    supplier: text('supplier').notNull().default(''),
    /** Основание: акт, счёт, договор с подрядчиком. */
    basis: text('basis').notNull(),
    file: jsonb('file').$type<AttachedFile>(),
    /** Ключ открытой формы: повтор отправки вторую затрату не создаёт. */
    requestKey: uuid('request_key').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: createdAt(),
    /** Кто и когда подтвердил; пусто — ещё не подтверждена. */
    approvedBy: text('approved_by'),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex(COST_REQUEST_INDEX).on(t.requestKey),
    uniqueIndex(COST_FILE_INDEX).on(sql`(${t.file}->>'pathname')`),
    index('order_costs_order_idx').on(t.orderId, t.spentOn),
    index('order_costs_item_idx').on(t.orderItemId),
    check('order_costs_amount_check', sql`${t.amount} > 0`),
    check(
      'order_costs_approved_check',
      sql`num_nonnulls(${t.approvedBy}, ${t.approvedAt}) <> 1`,
    ),
  ],
)

/**
 * Зачёт: сколько из поступления ушло в публикацию или в позицию заказа без
 * публикаций (услугу). Снимают публикацию или позицию — уходит и зачёт, а
 * деньги остаются в поступлении.
 */
export const paymentAllocations = pgTable(
  'payment_allocations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    paymentId: uuid('payment_id')
      .notNull()
      .references(() => payments.id, { onDelete: 'cascade' }),
    /** Заполнено ровно одно: публикация или позиция. */
    bookingId: uuid('booking_id').references(() => bookings.id, {
      onDelete: 'cascade',
    }),
    orderItemId: uuid('order_item_id').references(() => orderItems.id, {
      onDelete: 'cascade',
    }),
    amount: numeric('amount', { precision: 16, scale: 2 }).notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index('payment_allocations_payment_idx').on(t.paymentId),
    index('payment_allocations_booking_idx').on(t.bookingId),
    index('payment_allocations_item_idx').on(t.orderItemId),
    check('payment_allocations_amount_check', sql`${t.amount} > 0`),
    check(
      'payment_allocations_target_check',
      sql`num_nonnulls(${t.bookingId}, ${t.orderItemId}) = 1`,
    ),
  ],
)

/**
 * Факт публикации — «Стыковка» плана и факта, один на бронь. Плановые показы
 * запоминаем при внесении: правка формата не должна менять прошлые итоги.
 */
export const bookingFacts = pgTable('booking_facts', {
  bookingId: uuid('booking_id')
    .primaryKey()
    .references(() => bookings.id, { onDelete: 'cascade' }),
  outcome: text('outcome').$type<FactOutcome>().notNull(),
  /** Когда вышло; у невышедшей — пусто. */
  publishedAt: timestamp('published_at', { withTimezone: true }),
  link: text('link').notNull().default(''),
  /** Показы по факту; пусто — ещё не внесены. */
  impressions: bigint('impressions', { mode: 'number' }),
  planImpressions: bigint('plan_impressions', { mode: 'number' })
    .notNull()
    .default(0),
  /** Скриншот в приватном Blob. */
  screenshot: jsonb('screenshot').$type<AttachedFile>(),
  /** Согласован ли был материал к выходу; null — факт старше этого правила. */
  materialApproved: boolean('material_approved'),
  /** Был ли к выходу финансовый допуск; null — факт старше этого правила. */
  paymentCleared: boolean('payment_cleared'),
  /** Выполнены ли условия размещения; null — факт старше этого правила. */
  conditionsMet: boolean('conditions_met'),
  comment: text('comment').notNull().default(''),
  createdBy: text('created_by').notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
})

/**
 * Версии показов: каждую проверяет другой сотрудник, и до этого клиенту число
 * не называют. Текущее число — в `booking_facts`; версии живут с бронью, а не
 * с фактом: удалённый факт историю не стирает.
 */
export const factStats = pgTable(
  'fact_stats',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    bookingId: uuid('booking_id')
      .notNull()
      .references(() => bookings.id, { onDelete: 'cascade' }),
    /** 1, 2, 3… внутри брони. */
    version: integer('version').notNull(),
    value: bigint('value', { mode: 'number' }).notNull(),
    /** День замера; null — внесли до этого правила. */
    measuredOn: date('measured_on', { mode: 'string' }),
    /** Откуда число: «статистика канала», «отчёт редакции». */
    source: text('source').notNull().default(''),
    status: text('status').$type<StatStatus>().notNull().default('pending'),
    /** Что исправить — обязательно при возврате. */
    reviewComment: text('review_comment').notNull().default(''),
    reviewedBy: text('reviewed_by').notNull().default(''),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    createdBy: text('created_by').notNull(),
    /** Свои показы не проверяют; null — внесли до этого правила. */
    createdById: uuid('created_by_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('fact_stats_version_unique').on(t.bookingId, t.version),
    check('fact_stats_value_check', sql`${t.value} >= 0`),
  ],
)

export const MATERIAL_FILE_INDEX = 'booking_materials_file_unique'

/**
 * Версии материала брони. Согласуют конкретную версию; новая загрузка
 * ничего не перезаписывает и снова ждёт согласования.
 */
export const bookingMaterials = pgTable(
  'booking_materials',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    bookingId: uuid('booking_id')
      .notNull()
      .references(() => bookings.id, { onDelete: 'cascade' }),
    /** 1, 2, 3… внутри брони. */
    version: integer('version').notNull(),
    /** Файл или текст со ссылкой: что-то одно есть всегда. */
    file: jsonb('file').$type<AttachedFile>(),
    text: text('text').notNull().default(''),
    status: text('status').$type<MaterialStatus>().notNull().default('pending'),
    /** Что доработать — обязательно при возврате. */
    reviewComment: text('review_comment').notNull().default(''),
    reviewedBy: text('reviewed_by').notNull().default(''),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    createdBy: text('created_by').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('booking_materials_version_unique').on(t.bookingId, t.version),
    // Файл стоит только в одной версии: чужой путь к своей брони не приложить.
    uniqueIndex(MATERIAL_FILE_INDEX).on(sql`(${t.file}->>'pathname')`),
    check(
      'booking_materials_content_check',
      sql`${t.file} is not null or ${t.text} <> ''`,
    ),
  ],
)

/**
 * late — бронь после дедлайна или задним числом, moved — перенос, over —
 * сверх лимита или интервала канала.
 */
export type BookingEventKind = 'late' | 'moved' | 'over'

/** Исключения и переносы брони: с какого времени на какое, почему и кто. */
export const bookingEvents = pgTable(
  'booking_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    bookingId: uuid('booking_id')
      .notNull()
      .references(() => bookings.id, { onDelete: 'cascade' }),
    kind: text('kind').$type<BookingEventKind>().notNull(),
    /** Прежние дата и время — только у переноса. */
    fromDate: date('from_date', { mode: 'string' }),
    fromTime: text('from_time'),
    toDate: date('to_date', { mode: 'string' }).notNull(),
    toTime: text('to_time').notNull(),
    /** Новое время было уже за дедлайном. */
    late: boolean('late').notNull().default(false),
    /** Дедлайн, который действовал тогда: правило могут сменить. */
    leadMinutes: integer('lead_minutes').notNull(),
    reason: text('reason').notNull().default(''),
    /** Какое правило канала превышено — словами: его потом могут сменить. */
    note: text('note').notNull().default(''),
    createdBy: text('created_by').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('booking_events_booking_idx').on(t.bookingId, t.createdAt)],
)

/**
 * Перенос прочитан: нажали «Понятно» в списке дел. Остальные дела уходят сами,
 * когда их сделали, а у переноса делать нечего, поэтому прочтение и храним.
 */
export const bookingEventReads = pgTable(
  'booking_event_reads',
  {
    eventId: uuid('event_id')
      .notNull()
      .references(() => bookingEvents.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    readAt: timestamp('read_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.eventId, t.userId] })],
)

/** Реквизиты продавца для документов. Строка одна: продавец у платформы один. */
export const seller = pgTable(
  'seller',
  {
    id: integer('id').primaryKey().default(1),
    legalName: text('legal_name').notNull(),
    /** Адрес, ИНН, счёт и банк — как их печатать. */
    requisites: text('requisites').notNull().default(''),
    /** Кто подписывает: должность и имя. */
    signer: text('signer').notNull().default(''),
    /** Строка об НДС под итогом. */
    vatNote: text('vat_note').notNull().default(''),
    updatedBy: text('updated_by').notNull(),
    updatedAt: updatedAt(),
  },
  (t) => [check('seller_single_check', sql`${t.id} = 1`)],
)

export const DOC_REQUEST_INDEX = 'documents_request_unique'
/** Скан — у одного документа: убирают его, удаляется и файл. */
export const DOC_FILE_INDEX = 'documents_file_unique'

/**
 * Счета, акты и спецификации заказа. `data` — снимок: выданный документ не
 * меняется, правка идёт новой версией с тем же номером. Действует последняя
 * версия номера; аннулировали её — прежние не оживают.
 */
export const documents = pgTable(
  'documents',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    kind: text('kind').$type<DocKind>().notNull(),
    /** Подряд по каждому виду документа. */
    number: integer('number').notNull(),
    version: integer('version').notNull(),
    contractId: uuid('contract_id')
      .notNull()
      .references(() => contracts.id),
    /** Заказ отменили — документ остаётся у договора. */
    orderId: uuid('order_id').references(() => orders.id, {
      onDelete: 'set null',
    }),
    data: jsonb('data').$type<DocData>().notNull(),
    /** Подписанный скан. Пусто — это ещё проект документа. */
    file: jsonb('file').$type<AttachedFile>(),
    signedBy: text('signed_by').notNull().default(''),
    voidedAt: timestamp('voided_at', { withTimezone: true }),
    voidedBy: text('voided_by').notNull().default(''),
    /** До какого дня документ открывается по ссылке без входа. */
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    /** Ключ открытой формы: повтор отправки второй документ не создаёт. */
    requestKey: uuid('request_key').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex(DOC_REQUEST_INDEX).on(t.requestKey),
    uniqueIndex(DOC_FILE_INDEX).on(sql`(${t.file}->>'pathname')`),
    uniqueIndex('documents_number_unique').on(t.kind, t.number, t.version),
    index('documents_contract_idx').on(t.contractId, t.createdAt),
    index('documents_order_idx').on(t.orderId),
    // Подписанное не аннулируют: сначала убирают скан.
    check(
      'documents_signed_check',
      sql`${t.file} is null or ${t.voidedAt} is null`,
    ),
  ],
)

export const REPORT_REQUEST_INDEX = 'client_reports_request_unique'
export const REPORT_VERSION_INDEX = 'client_reports_version_unique'

/**
 * Отчёты клиенту. `data` — снимок: после создания он не меняется, новые данные
 * идут новой версией. Ключа ссылки здесь нет, его считает lib/reportLink.
 */
export const clientReports = pgTable(
  'client_reports',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    contractId: uuid('contract_id')
      .notNull()
      .references(() => contracts.id),
    /** Заказ отменили — отчёт остаётся у договора. */
    orderId: uuid('order_id').references(() => orders.id, {
      onDelete: 'set null',
    }),
    /** За что отчёт: договор или заказ и период. По нему идут версии. */
    scope: text('scope').notNull(),
    version: integer('version').notNull(),
    data: jsonb('data').$type<ReportData>().notNull(),
    /** Ключ открытой формы: повтор отправки второй отчёт не создаёт. */
    requestKey: uuid('request_key').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    revokedBy: text('revoked_by').notNull().default(''),
    createdBy: text('created_by').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex(REPORT_REQUEST_INDEX).on(t.requestKey),
    uniqueIndex(REPORT_VERSION_INDEX).on(t.scope, t.version),
    index('client_reports_contract_idx').on(t.contractId, t.createdAt),
    index('client_reports_order_idx').on(t.orderId),
  ],
)

/* -------------------------------- журнал --------------------------------- */

/**
 * Журнал изменений. Строки пишут триггеры базы (миграция 0029) в транзакции
 * самой правки, поэтому сюда попадает и то, что ушло каскадом. Изменить или
 * стереть строку база не даёт. Автора задаёт `writeAs`.
 */
export const auditLog = pgTable(
  'audit_log',
  {
    id: bigint('id', { mode: 'number' })
      .primaryKey()
      .generatedAlwaysAsIdentity(),
    /** Транзакция: строки одного действия. */
    tx: bigint('tx', { mode: 'number' }).notNull(),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
    /** Без внешнего ключа: запись не зависит от учётной записи. */
    actorId: uuid('actor_id'),
    /** Имя на тот день. Пусто — правка мимо кабинета. */
    actor: text('actor').notNull().default(''),
    entity: text('entity').$type<AuditEntity>().notNull(),
    rowId: uuid('row_id').notNull(),
    action: text('action').$type<AuditAction>().notNull(),
    /** По каким полям строку узнают: номер, бренд, дата — на момент правки. */
    context: jsonb('context').$type<AuditValues>().notNull(),
    /** При правке — только изменённые поля. */
    before: jsonb('before').$type<AuditValues>().notNull(),
    after: jsonb('after').$type<AuditValues>().notNull(),
  },
  (t) => [
    index('audit_log_at_idx').on(t.at, t.tx),
    index('audit_log_row_idx').on(t.entity, t.rowId),
    check(
      'audit_log_action_check',
      sql`${t.action} in ('insert', 'update', 'delete')`,
    ),
  ],
)
