'use server'

import { revalidatePath } from 'next/cache'
import { and, eq, inArray, isNull, lte } from 'drizzle-orm'
import { getDb } from '@/db'
import { AGENCY_LINK_INDEX, advertisers, agencyBrands } from '@/db/schema'
import { linksOverlap } from '@/lib/agencies'
import { requireRight } from '@/lib/auth'
import { writeAs } from '@/lib/data/audit'
import { notYourClient } from '@/lib/data/ownership'
import { formatDay } from '@/lib/dates'
import { dateField, isUniqueViolation, text, type FormState } from '@/lib/forms'
import { isUuid } from '@/lib/packages'

function refresh() {
  revalidatePath('/advertisers')
  revalidatePath('/advertisers/agencies')
  revalidatePath('/calendar')
  revalidatePath('/today')
  revalidatePath('/facts')
  revalidatePath('/facts/list')
  revalidatePath('/orders')
  revalidatePath('/orders/plans')
  revalidatePath('/orders/plans/[id]', 'page')
}

const ALREADY = {
  errors: { brandId: 'Агентство уже ведёт этот бренд в эти дни' },
}

/** Агентство начинает вести бренд: с этого дня бренд идёт по его договору. */
export async function linkBrand(
  _prev: FormState,
  fd: FormData,
): Promise<FormState> {
  const user = await requireRight('clients.write')
  const agencyId = text(fd, 'agencyId', 36)
  const brandId = text(fd, 'brandId', 36)
  const startDate = dateField(fd, 'startDate')
  const endDate = dateField(fd, 'endDate')

  const errors: Record<string, string> = {}
  if (!isUuid(brandId)) errors.brandId = 'Выберите бренд'
  if (!startDate) errors.startDate = 'Укажите, с какого дня'
  if (endDate === false) errors.endDate = 'Неверная дата'
  if (startDate && endDate && endDate < startDate) {
    errors.endDate = 'Окончание раньше начала'
  }
  if (Object.keys(errors).length || !startDate || endDate === false) {
    return { errors }
  }
  if (!isUuid(agencyId)) return { error: 'Агентство не найдено' }
  // Размещать бренд по договору агентства будет его ответственный.
  const foreign = await notYourClient('clients.write', 'client', agencyId, user)
  if (foreign) return foreign

  const db = getDb()
  const [clients, links] = await Promise.all([
    db
      .select({
        id: advertisers.id,
        name: advertisers.name,
        kind: advertisers.kind,
      })
      .from(advertisers)
      .where(inArray(advertisers.id, [agencyId, brandId])),
    db
      .select()
      .from(agencyBrands)
      .where(
        and(
          eq(agencyBrands.agencyId, agencyId),
          eq(agencyBrands.brandId, brandId),
        ),
      ),
  ])
  const agency = clients.find((c) => c.id === agencyId && c.kind === 'agency')
  const brand = clients.find((c) => c.id === brandId && c.kind === 'brand')
  if (!agency) return { error: 'Агентство не найдено' }
  if (!brand) return { errors: { brandId: 'Бренд не найден' } }
  if (links.some((l) => linksOverlap(l, { startDate, endDate }))) {
    return ALREADY
  }

  try {
    await writeAs(user, [
      db.insert(agencyBrands).values({
        agencyId,
        brandId,
        startDate,
        endDate,
        createdBy: user.name,
      }),
    ])
  } catch (err) {
    if (isUniqueViolation(err, AGENCY_LINK_INDEX)) return ALREADY
    throw err
  }
  refresh()
  return {
    ok: true,
    message: `${agency.name} ведёт бренд ${brand.name} с ${formatDay(startDate)}`,
  }
}

/** Последний день связи. Прежние заказы и брони остаются как были. */
export async function closeLink(
  _prev: FormState,
  fd: FormData,
): Promise<FormState> {
  const user = await requireRight('clients.write')
  const id = text(fd, 'id', 36)
  const endDate = dateField(fd, 'endDate')
  if (!endDate) return { errors: { endDate: 'Укажите последний день' } }
  if (!isUuid(id)) return { error: 'Связь не найдена' }
  const foreign = await notYourClient('clients.write', 'link', id, user)
  if (foreign) return foreign

  const db = getDb()
  const [closed] = await writeAs(user, [
    db
      .update(agencyBrands)
      .set({ endDate })
      .where(
        and(
          eq(agencyBrands.id, id),
          isNull(agencyBrands.endDate),
          lte(agencyBrands.startDate, endDate),
        ),
      )
      .returning({ id: agencyBrands.id }),
  ])
  if (!closed.length) {
    const [link] = await db
      .select({
        startDate: agencyBrands.startDate,
        endDate: agencyBrands.endDate,
      })
      .from(agencyBrands)
      .where(eq(agencyBrands.id, id))
    refresh()
    if (!link) return { error: 'Связь не найдена' }
    if (link.endDate) {
      return { error: `Связь уже закрыта: по ${formatDay(link.endDate)}` }
    }
    return {
      errors: {
        endDate: `Раньше начала: агентство ведёт бренд с ${formatDay(link.startDate)}`,
      },
    }
  }
  refresh()
  return {
    ok: true,
    message: `Агентство ведёт бренд по ${formatDay(endDate)} включительно`,
  }
}
