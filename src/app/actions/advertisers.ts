'use server'

import { revalidatePath } from 'next/cache'
import { eq } from 'drizzle-orm'
import { del } from '@vercel/blob'
import { getDb } from '@/db'
import { advertisers } from '@/db/schema'
import { NO_MANAGER, isAdvertiserStatus, isBrandColor } from '@/lib/advertisers'
import { requireRight } from '@/lib/auth'
import { writeAs } from '@/lib/data/audit'
import { parseAttachedFile } from '@/lib/files'
import { notYourClient } from '@/lib/data/ownership'
import { leadsBookings } from '@/lib/data/parties'
import { isEmail, text, type FormState } from '@/lib/forms'
import { isUuid } from '@/lib/packages'
import { can, grantOf, type SessionUser } from '@/lib/roles'

/** Поля рекламодателя из формы — общие для создания и правки. */
function readAdvertiser(fd: FormData) {
  const status = text(fd, 'status', 20)
  const color = text(fd, 'color', 7)
  const logo = parseAttachedFile(fd.get('logo'), 'logos')
  const values = {
    name: text(fd, 'name', 200),
    legalName: text(fd, 'legalName', 300),
    contact: text(fd, 'contact', 200),
    email: text(fd, 'email', 200).toLowerCase(),
    requisites: text(fd, 'requisites', 4000),
    creativeRequired: fd.get('creativeRequired') === 'on',
  }

  const errors: Record<string, string> = {}
  if (!values.name) errors.name = 'Укажите название'
  if (values.email && !isEmail(values.email)) {
    errors.email = 'Проверьте адрес почты'
  }
  if (!isAdvertiserStatus(status)) errors.status = 'Выберите статус'
  if (!isBrandColor(color)) errors.color = 'Выберите цвет'
  if (logo && !logo.contentType.startsWith('image/')) {
    errors.logo = 'Логотип — только картинка'
  }
  if (Object.keys(errors).length || !isAdvertiserStatus(status)) {
    return { ok: false as const, errors }
  }
  return { ok: true as const, values: { ...values, status, color, logo } }
}

/**
 * Ответственный из формы admin; undefined — не менять: у остальных поля нет, а
 * присланное не учитываем, иначе менеджер взял бы себе чужого клиента.
 */
async function readManager(
  fd: FormData,
  user: SessionUser,
  current: string | null = null,
): Promise<{ managerId?: string | null; error?: string }> {
  if (!can(user, 'clients.assign') || !fd.has('managerId')) return {}
  const id = text(fd, 'managerId', 36)
  if (!id || id === NO_MANAGER) return { managerId: null }
  // Прежнего могли отключить — остальную правку клиента это не держит.
  if (id === current || (isUuid(id) && (await leadsBookings(id)))) {
    return { managerId: id }
  }
  return { error: 'Этот сотрудник не ведёт клиентов — выберите другого' }
}

function refresh() {
  revalidatePath('/advertisers')
  revalidatePath('/advertisers/agencies')
  revalidatePath('/advertisers/contracts')
  revalidatePath('/calendar')
  revalidatePath('/orders')
  revalidatePath('/orders/plans')
  revalidatePath('/orders/plans/[id]', 'page')
  revalidatePath('/reports')
}

export async function createAdvertiser(
  _prev: FormState,
  fd: FormData,
): Promise<FormState> {
  const user = await requireRight('clients.create')
  const read = readAdvertiser(fd)
  if (!read.ok) return { errors: read.errors }
  const picked = await readManager(fd, user)
  if (picked.error) return { errors: { managerId: picked.error } }
  // Менеджер отвечает за клиента, которого завёл; admin назначает сам, а у
  // директора видны все клиенты — ответственного назначат позже.
  const mine = grantOf(user.role, 'clients.write') === 'own'
  const managerId = mine ? user.id : picked.managerId
  // Вид — только здесь: правка его не меняет.
  const kind = text(fd, 'kind', 10) === 'agency' ? 'agency' : 'brand'

  await writeAs(user, [
    getDb()
      .insert(advertisers)
      .values({ ...read.values, kind, managerId }),
  ])
  refresh()
  return {
    ok: true,
    message: `${kind === 'agency' ? 'Агентство' : 'Рекламодатель'} ${read.values.name} ${kind === 'agency' ? 'добавлено' : 'добавлен'}${mine ? ', ответственный — вы' : ''}`,
  }
}

/** Правка рекламодателя; заменённый логотип удаляем из Blob. */
export async function updateAdvertiser(
  _prev: FormState,
  fd: FormData,
): Promise<FormState> {
  const user = await requireRight('clients.write')
  const id = text(fd, 'id', 36)
  const foreign = await notYourClient('clients.write', 'client', id, user)
  if (foreign) return foreign
  const read = readAdvertiser(fd)
  if (!read.ok) return { errors: read.errors }

  const db = getDb()
  const [existing] = await db
    .select({
      logo: advertisers.logo,
      kind: advertisers.kind,
      managerId: advertisers.managerId,
    })
    .from(advertisers)
    .where(eq(advertisers.id, id))
    .limit(1)
  if (!existing) return { error: 'Рекламодатель не найден' }

  const picked = await readManager(fd, user, existing.managerId)
  if (picked.error) return { errors: { managerId: picked.error } }

  await writeAs(user, [
    db
      .update(advertisers)
      // managerId: undefined Drizzle не пишет — остаётся прежний.
      .set({ ...read.values, managerId: picked.managerId })
      .where(eq(advertisers.id, id)),
  ])

  if (existing.logo && existing.logo.pathname !== read.values.logo?.pathname) {
    try {
      await del(existing.logo.pathname)
    } catch (err) {
      console.error('Не удалось удалить логотип из Blob', err)
    }
  }
  refresh()
  return {
    ok: true,
    message:
      existing.kind === 'agency'
        ? `Агентство ${read.values.name} сохранено`
        : `Рекламодатель ${read.values.name} сохранён`,
  }
}
