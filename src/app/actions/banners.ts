'use server'

import { revalidatePath } from 'next/cache'
import { and, asc, eq, inArray, isNotNull, isNull, max, sql } from 'drizzle-orm'
import { getDb } from '@/db'
import {
  BANNER_CAPACITY_INDEX,
  BANNER_POOL_INDEX,
  bannerCapacity,
  bannerPoolFormats,
  bannerPools,
  placementFormats,
} from '@/db/schema'
import { requireRight } from '@/lib/auth'
import {
  MAX_BANNER_DAYS,
  PERIOD_TOO_LONG,
  daysIn,
  isBannerDevice,
  periodsText,
  poolName,
  type BannerDevice,
} from '@/lib/banners'
import { ruleNumber } from '@/lib/channels'
import { keepsActive, keepsPeriods, lockPools } from '@/lib/data/banners'
import { isRuleBroken } from '@/lib/data/channels'
import { formatPeriod } from '@/lib/dates'
import {
  isUniqueViolation,
  numberField,
  text,
  type FormState,
} from '@/lib/forms'
import { isUuid, uuids } from '@/lib/packages'
import { isIsoDate, todayTashkent } from '@/lib/week'

/** Остаток показывают справочник, календарь и формы заказа. */
function refresh() {
  revalidatePath('/directory/banners')
  revalidatePath('/calendar')
  revalidatePath('/orders')
  revalidatePath('/orders/plans')
  revalidatePath('/orders/offers')
  revalidatePath('/orders/plans/[id]', 'page')
}

/* --------------------------------- места --------------------------------- */

const GONE: FormState = { error: 'Место не найдено — обновите страницу' }
const TAKEN: FormState = {
  errors: { place: 'Такое место для этого устройства уже есть' },
}

/** Поля места — общие для создания и правки. */
async function readPool(fd: FormData) {
  const place = text(fd, 'place', 120).replace(/\s+/g, ' ')
  const viewability = ruleNumber(text(fd, 'viewability', 10), 100)
  const formatIds = uuids(fd.getAll('formats'))
  const errors: Record<string, string> = {}
  if (!place) errors.place = 'Укажите, где на сайте стоит баннер'
  if (!viewability) errors.viewability = 'Целое число от 1 до 100'
  const found = await getDb()
    .select({ id: placementFormats.id })
    .from(placementFormats)
    .where(
      and(
        inArray(placementFormats.id, formatIds),
        isNotNull(placementFormats.banner),
      ),
    )
  if (found.length < formatIds.length) {
    errors.formats = 'Продукт больше не считается показами — обновите страницу'
  }
  if (Object.keys(errors).length || !viewability) {
    return { ok: false as const, errors }
  }
  return { ok: true as const, values: { place, viewability }, formatIds }
}

/**
 * «главная» рядом с «Главная» — то же место, а индекс регистр различает.
 * Сравниваем здесь: `lower` в базе с кириллицей зависит от её локали.
 */
async function placeTaken(
  place: string,
  device: BannerDevice,
  exceptId?: string,
) {
  const pools = await getDb()
    .select({ id: bannerPools.id, place: bannerPools.place })
    .from(bannerPools)
    .where(eq(bannerPools.device, device))
  return pools.some(
    (p) => p.id !== exceptId && p.place.toLowerCase() === place.toLowerCase(),
  )
}

const links = (poolId: string, formatIds: string[]) =>
  formatIds.length
    ? [
        getDb()
          .insert(bannerPoolFormats)
          .values(formatIds.map((formatId) => ({ poolId, formatId }))),
      ]
    : []

export async function createPool(
  _prev: FormState,
  fd: FormData,
): Promise<FormState> {
  const user = await requireRight('banners.write')
  const read = await readPool(fd)
  const device = text(fd, 'device', 10)
  if (!isBannerDevice(device)) {
    return {
      errors: { ...(!read.ok && read.errors), device: 'Выберите устройство' },
    }
  }
  if (!read.ok) return { errors: read.errors }

  const db = getDb()
  const { values, formatIds } = read
  const [[{ last }], taken] = await Promise.all([
    db.select({ last: max(bannerPools.position) }).from(bannerPools),
    placeTaken(values.place, device),
  ])
  if (taken) return TAKEN

  const id = crypto.randomUUID()
  try {
    await db.batch([
      db.insert(bannerPools).values({
        ...values,
        id,
        device,
        position: (last ?? 0) + 1,
        updatedBy: user.name,
      }),
      ...links(id, formatIds),
    ])
  } catch (err) {
    if (isUniqueViolation(err, BANNER_POOL_INDEX)) return TAKEN
    throw err
  }
  refresh()
  return {
    ok: true,
    message: `Место «${poolName({ place: values.place, device })}» добавлено`,
  }
}

/**
 * Правка места. Устройство не меняется: под ним уже могли продать показы.
 * Проданное хранит свой снимок, новая доля видимых его не трогает.
 */
export async function updatePool(
  _prev: FormState,
  fd: FormData,
): Promise<FormState> {
  const user = await requireRight('banners.write')
  const id = text(fd, 'id', 36)
  if (!isUuid(id)) return GONE
  const read = await readPool(fd)
  if (!read.ok) return { errors: read.errors }

  const db = getDb()
  const { values, formatIds } = read
  const [existing] = await db
    .select({ device: bannerPools.device })
    .from(bannerPools)
    .where(eq(bannerPools.id, id))
  if (!existing) return GONE
  if (await placeTaken(values.place, existing.device, id)) return TAKEN

  try {
    // Заказ, который пишут прямо сейчас, ляжет раньше — или дождётся правки и
    // проверит себя уже по ней.
    await db.batch([
      lockPools([id]),
      db
        .update(bannerPools)
        .set({
          ...values,
          isActive: fd.get('isActive') === 'on',
          updatedBy: user.name,
        })
        .where(eq(bannerPools.id, id)),
      db.delete(bannerPoolFormats).where(eq(bannerPoolFormats.poolId, id)),
      ...links(id, formatIds),
    ])
  } catch (err) {
    if (isUniqueViolation(err, BANNER_POOL_INDEX)) return TAKEN
    throw err
  }
  refresh()
  return {
    ok: true,
    message: `Место «${poolName({ place: values.place, device: existing.device })}» сохранено`,
  }
}

/* -------------------------------- ёмкость -------------------------------- */

function readCapacity(fd: FormData) {
  const [startDate, endDate, measuredOn] = [
    text(fd, 'startDate', 10),
    text(fd, 'endDate', 10),
    text(fd, 'measuredOn', 10),
  ]
  const impressions = numberField(fd, 'impressions', { integer: true })
  const source = text(fd, 'source', 300)
  const errors: Record<string, string> = {}
  if (!isIsoDate(startDate)) errors.startDate = 'Укажите первый день'
  if (!isIsoDate(endDate)) errors.endDate = 'Укажите последний день'
  else if (!errors.startDate) {
    if (endDate < startDate) errors.endDate = 'Окончание раньше начала'
    else if (daysIn(startDate, endDate) > MAX_BANNER_DAYS) {
      errors.endDate = PERIOD_TOO_LONG
    }
  }
  // Ноль вписывают сами: пустое поле — это «не знаем», а не «показов нет».
  if (impressions === false || !text(fd, 'impressions', 32)) {
    errors.impressions = 'Целое число показов за весь период'
  }
  if (!isIsoDate(measuredOn)) errors.measuredOn = 'Укажите дату прогноза'
  else if (measuredOn > todayTashkent()) {
    errors.measuredOn = 'Этот день ещё не наступил'
  }
  if (!source) errors.source = 'Напишите, откуда это число'
  if (Object.keys(errors).length || impressions === false) {
    return { ok: false as const, errors }
  }
  return {
    ok: true as const,
    values: { startDate, endDate, impressions, measuredOn, source },
  }
}

const ALREADY_CHANGED: FormState = {
  error:
    'Эту ёмкость уже заменили или убрали. Закройте форму и проверьте карточку места',
}

/**
 * Внести ёмкость на период или заменить запись `id`. Прежняя не правится, а
 * остаётся с отметкой, кто и когда её заменил. Меньше проданного — можно:
 * продажи остаются, место покажет, на сколько перепродано.
 */
export async function saveCapacity(
  _prev: FormState,
  fd: FormData,
): Promise<FormState> {
  const user = await requireRight('banners.write')
  const poolId = text(fd, 'poolId', 36)
  const replaced = text(fd, 'id', 36)
  if (!isUuid(poolId) || (replaced && !isUuid(replaced))) return GONE
  const read = readCapacity(fd)
  if (!read.ok) return { errors: read.errors }

  const db = getDb()
  const { values } = read
  const [pool] = await db
    .select({ id: bannerPools.id })
    .from(bannerPools)
    .where(eq(bannerPools.id, poolId))
  if (!pool) return GONE

  const id = crypto.randomUUID()
  try {
    await db.batch([
      lockPools([poolId]),
      ...(replaced
        ? [keepsActive(replaced, poolId), voided(replaced, user)]
        : []),
      db
        .insert(bannerCapacity)
        .values({ ...values, id, poolId, createdBy: user.name }),
      keepsPeriods(id),
    ])
  } catch (err) {
    if (!isRuleBroken(err) && !isUniqueViolation(err, BANNER_CAPACITY_INDEX)) {
      throw err
    }
    refresh()
    return capacityRefusal(poolId, replaced, values)
  }
  refresh()
  return {
    ok: true,
    message: `Ёмкость ${replaced ? 'заменена' : 'внесена'}: ${formatPeriod(values.startDate, values.endDate)}`,
  }
}

const voided = (id: string, user: { name: string }) =>
  getDb()
    .update(bannerCapacity)
    .set({ voidedAt: sql`now()`, voidedBy: user.name })
    .where(and(eq(bannerCapacity.id, id), isNull(bannerCapacity.voidedAt)))

/** Почему транзакция не прошла: запись уже сменили или период занят. */
async function capacityRefusal(
  poolId: string,
  replaced: string,
  { startDate, endDate }: { startDate: string; endDate: string },
): Promise<FormState> {
  const active = await getDb()
    .select({
      id: bannerCapacity.id,
      startDate: bannerCapacity.startDate,
      endDate: bannerCapacity.endDate,
    })
    .from(bannerCapacity)
    .where(
      and(eq(bannerCapacity.poolId, poolId), isNull(bannerCapacity.voidedAt)),
    )
    .orderBy(asc(bannerCapacity.startDate))
  if (replaced && !active.some((c) => c.id === replaced)) return ALREADY_CHANGED
  const crossed = active.filter(
    (c) =>
      c.id !== replaced && c.startDate <= endDate && c.endDate >= startDate,
  )
  return crossed.length
    ? {
        errors: {
          startDate: `Ёмкость уже внесена: ${periodsText(crossed)}. Замените её или возьмите другие дни`,
        },
      }
    : { error: 'Ёмкость только что изменилась. Отправьте форму ещё раз' }
}

/** Убрать ёмкость: продажи остаются. Повтор после обрыва связи — тоже успех. */
export async function removeCapacity(id: string): Promise<FormState> {
  const user = await requireRight('banners.write')
  const db = getDb()
  const [row] = isUuid(id)
    ? await db
        .select({ poolId: bannerCapacity.poolId })
        .from(bannerCapacity)
        .where(eq(bannerCapacity.id, id))
    : []
  if (!row) return { error: 'Ёмкость не найдена — обновите страницу' }
  await db.batch([lockPools([row.poolId]), voided(id, user)])
  refresh()
  return { ok: true, message: 'Ёмкость убрана: на эти дни не продаём' }
}
