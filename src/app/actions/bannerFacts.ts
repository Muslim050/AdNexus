'use server'

import { revalidatePath } from 'next/cache'
import { and, eq, sql } from 'drizzle-orm'
import { getDb } from '@/db'
import {
  BANNER_FACT_REQUEST_INDEX,
  bannerFacts,
  orderServices,
} from '@/db/schema'
import { requireRight } from '@/lib/auth'
import { notYourClient } from '@/lib/data/ownership'
import { formatDay } from '@/lib/dates'
import {
  isUniqueViolation,
  numberField,
  text,
  type FormState,
} from '@/lib/forms'
import { isUuid } from '@/lib/packages'
import { isIsoDate, todayTashkent } from '@/lib/week'

function refresh() {
  revalidatePath('/calendar')
  revalidatePath('/facts')
  revalidatePath('/orders/plans/[id]', 'page')
}

const GONE: FormState = {
  error: 'Баннер не найден — возможно, позицию уже сняли',
}

/**
 * Первый запрос батча: держит строку услуги до конца транзакции. Две версии
 * идут по очереди, а снятие позиции запирает её же: факт ляжет раньше и не
 * даст снять — или позже и баннера уже не найдёт.
 */
const lockService = (id: string) =>
  getDb()
    .select({ id: orderServices.id })
    .from(orderServices)
    .where(eq(orderServices.id, id))
    .for('update')

/** Показы, которые уже записала эта форма: двойной клик, потерянный ответ. */
async function repeated(
  serviceId: string,
  requestKey: string,
): Promise<FormState | null> {
  const [saved] = await getDb()
    .select({ impressions: bannerFacts.impressions })
    .from(bannerFacts)
    .where(
      and(
        eq(bannerFacts.requestKey, requestKey),
        eq(bannerFacts.serviceId, serviceId),
      ),
    )
  return (
    saved && {
      ok: true,
      message: `Показы ${saved.impressions.toLocaleString('ru-RU')} уже внесены прошлой отправкой. Правки, внесённые после неё, не вошли`,
    }
  )
}

/**
 * Внести показы баннера: всего с начала периода на день замера. Новое число —
 * новая версия, прежние остаются.
 */
export async function saveBannerFact(
  _prev: FormState,
  fd: FormData,
): Promise<FormState> {
  const user = await requireRight('facts.write')
  const serviceId = text(fd, 'serviceId', 36)
  if (!isUuid(serviceId)) return GONE
  const foreign = await notYourClient('facts.write', 'service', serviceId, user)
  if (foreign) return foreign
  const requestKey = text(fd, 'requestKey', 36)
  if (!isUuid(requestKey)) {
    return { error: 'Форма устарела — откройте её заново' }
  }

  const impressions = numberField(fd, 'impressions', { integer: true })
  const measuredOn = text(fd, 'measuredOn', 10)
  const source = text(fd, 'source', 200)
  const errors: Record<string, string> = {}
  // Ноль вписывают сами: пустое поле — это «не знаем», а не «не показали».
  if (impressions === false || !text(fd, 'impressions', 32)) {
    errors.impressions = 'Целое число, например 25 000'
  }
  if (!isIsoDate(measuredOn)) errors.measuredOn = 'Укажите, на какую дату число'
  else if (measuredOn > todayTashkent()) {
    errors.measuredOn = 'Этот день ещё не наступил'
  }
  if (!source) errors.source = 'Укажите, откуда число'

  const db = getDb()
  const [banner] = await db
    .select({ startDate: orderServices.startDate })
    .from(orderServices)
    .where(eq(orderServices.id, serviceId))
  if (!banner?.startDate) return GONE
  if (!errors.measuredOn && measuredOn < banner.startDate) {
    errors.measuredOn = `Показ начинается ${formatDay(banner.startDate)}`
  }
  if (Object.keys(errors).length) return { errors }

  const before = await repeated(serviceId, requestKey)
  if (before) {
    refresh()
    return before
  }
  let written: number
  try {
    const [, { rows }] = await db.batch([
      lockService(serviceId),
      db.execute(sql`
        insert into banner_facts
          (service_id, version, impressions, measured_on, source, request_key, created_by)
        select s.id,
          coalesce((select max(f.version) from banner_facts f where f.service_id = s.id), 0) + 1,
          ${impressions}::bigint, ${measuredOn}::date, ${source},
          ${requestKey}::uuid, ${user.name}
        from order_services s
        where s.id = ${serviceId}::uuid
        returning version`),
    ])
    written = rows.length
  } catch (err) {
    if (!isUniqueViolation(err, BANNER_FACT_REQUEST_INDEX)) throw err
    refresh()
    return (
      (await repeated(serviceId, requestKey)) ?? {
        error: 'Форма устарела — откройте её заново',
      }
    )
  }
  refresh()
  if (!written) return GONE
  return {
    ok: true,
    message: `Показы внесены на ${formatDay(measuredOn)}`,
  }
}

/**
 * Удалить факт целиком, со всеми версиями: без этого позицию не снять. `seen` —
 * версия, которую видел сотрудник: внесённое после неё молча не стираем.
 */
export async function deleteBannerFact(
  serviceId: string,
  seen: string,
): Promise<FormState> {
  const user = await requireRight('facts.write')
  if (!isUuid(serviceId) || !isUuid(seen)) return GONE
  const foreign = await notYourClient('facts.write', 'service', serviceId, user)
  if (foreign) return foreign
  const db = getDb()
  const [, removed, left] = await db.batch([
    lockService(serviceId),
    db
      .delete(bannerFacts)
      .where(
        and(
          eq(bannerFacts.serviceId, serviceId),
          sql`${seen}::uuid = (select f.id from banner_facts f where f.service_id = ${serviceId}::uuid order by f.version desc limit 1)`,
        ),
      )
      .returning({ id: bannerFacts.id }),
    db
      .select({ id: bannerFacts.id })
      .from(bannerFacts)
      .where(eq(bannerFacts.serviceId, serviceId))
      .limit(1),
  ])
  refresh()
  if (removed.length) return { ok: true, message: 'Факт удалён' }
  return {
    error: left.length
      ? 'Показы только что изменили. Проверьте новое число, прежде чем удалять'
      : 'Факт уже удалён',
  }
}
