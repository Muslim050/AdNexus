'use server'

import { revalidatePath } from 'next/cache'
import { and, eq, isNull, sql } from 'drizzle-orm'
import { getDb } from '@/db'
import { COST_FILE_INDEX, COST_REQUEST_INDEX, orderCosts } from '@/db/schema'
import { requireRight } from '@/lib/auth'
import { dropFile } from '@/lib/blob'
import { WHOLE_ORDER, isCostCategory } from '@/lib/costs'
import { lockOrder } from '@/lib/data/payments'
import { parseAttachedFile } from '@/lib/files'
import {
  dateField,
  formatSum,
  isUniqueViolation,
  numberField,
  text,
  type FormState,
} from '@/lib/forms'
import { isUuid } from '@/lib/packages'
import { can } from '@/lib/roles'
import { todayTashkent } from '@/lib/week'

const COST_GONE = 'Затрата уже удалена'

/** «2026-02-31» проходит `dateField`, а Postgres на ней падает. */
const isRealDay = (day: string) =>
  new Date(`${day}T00:00:00Z`).toISOString().startsWith(day) &&
  !day.startsWith('0000')

function refresh() {
  revalidatePath('/orders/plans/[id]', 'page')
  revalidatePath('/orders/finance')
  revalidatePath('/orders/finance/[contractId]', 'page')
}

/** Записать понесённый расход заказа или его позиции. */
export async function addCost(
  _prev: FormState,
  fd: FormData,
): Promise<FormState> {
  const user = await requireRight('costs.write')
  const requestKey = text(fd, 'requestKey', 36)
  if (!isUuid(requestKey)) {
    return { error: 'Форма устарела — закройте её и откройте заново' }
  }
  const orderId = text(fd, 'orderId', 36)
  const target = text(fd, 'itemId', 36)
  const itemId = target && target !== WHOLE_ORDER ? target : null
  const category = text(fd, 'category', 20)
  const amount = numberField(fd, 'amount')
  const spentOn = dateField(fd, 'spentOn')
  const supplier = text(fd, 'supplier', 200)
  const basis = text(fd, 'basis', 300)

  const errors: Record<string, string> = {}
  if (!isCostCategory(category)) errors.category = 'Выберите категорию'
  if (amount === false) errors.amount = 'Неверная сумма'
  else if (!amount) errors.amount = 'Сумма больше нуля'
  if (!spentOn || !isRealDay(spentOn)) errors.spentOn = 'Укажите дату'
  else if (spentOn > todayTashkent()) {
    errors.spentOn = 'Дата ещё не наступила: вносят только понесённые расходы'
  }
  if (!basis) errors.basis = 'Укажите основание: акт, счёт или договор'
  if (Object.keys(errors).length || !amount || !spentOn) return { errors }
  if (!isUuid(orderId) || (itemId !== null && !isUuid(itemId))) {
    return { error: 'Заказ или позиция не найдены' }
  }

  const file = parseAttachedFile(fd.get('file'), 'costs')
  let result: FormState
  try {
    // Заказ заперт: отмена, которая идёт сейчас, либо увидит эту затрату, либо
    // уже удалит заказ — и писать будет некуда.
    const [, { rowCount }] = await getDb().batch([
      lockOrder(orderId),
      getDb().execute(sql`
        insert into order_costs (order_id, order_item_id, category, amount, spent_on, supplier, basis, file, request_key, created_by)
        select o.id, ${itemId}::uuid, ${category}, ${amount.toFixed(2)}::numeric, ${spentOn}::date, ${supplier}, ${basis}, ${file && JSON.stringify(file)}::jsonb, ${requestKey}::uuid, ${user.name}
        from orders o where o.id = ${orderId}::uuid and (${itemId}::uuid is null
          or exists (select 1 from order_items i where i.id = ${itemId}::uuid and i.order_id = o.id))`),
    ])
    result = rowCount
      ? { ok: true, message: `Затрата ${formatSum(amount)} внесена` }
      : { error: 'Заказ отменили или позицию сняли. Обновите страницу' }
  } catch (err) {
    const taken = isUniqueViolation(err, COST_FILE_INDEX)
    if (!taken && !isUniqueViolation(err, COST_REQUEST_INDEX)) throw err
    // Двойной клик или потерянный ответ: первая отправка уже записана. С
    // документом Postgres мог назвать любой из двух индексов.
    const [saved] = await getDb()
      .select({ amount: orderCosts.amount })
      .from(orderCosts)
      .where(eq(orderCosts.requestKey, requestKey))
    result = saved
      ? {
          ok: true,
          message: `Затрата ${formatSum(saved.amount)} уже внесена прошлой отправкой. Правки, внесённые после неё, не вошли`,
        }
      : {
          error: taken
            ? 'Этот документ уже приложен к другой затрате. Загрузите файл заново'
            : 'Не удалось внести затрату. Попробуйте ещё раз',
        }
  }
  refresh()
  return result
}

/** Подтвердить затрату или снять подтверждение. Повтор ничего не меняет. */
export async function setCostApproved(
  id: string,
  approved: boolean,
): Promise<FormState> {
  const user = await requireRight('costs.approve')
  if (!isUuid(id)) return { error: COST_GONE }
  const db = getDb()
  await db
    .update(orderCosts)
    .set(
      approved === true
        ? { approvedBy: user.name, approvedAt: new Date() }
        : { approvedBy: null, approvedAt: null },
    )
    .where(
      and(
        eq(orderCosts.id, id),
        // Кто подтвердил первым, тот и записан.
        approved === true ? isNull(orderCosts.approvedAt) : undefined,
      ),
    )
  const [left] = await db
    .select({ id: orderCosts.id })
    .from(orderCosts)
    .where(eq(orderCosts.id, id))
  refresh()
  if (!left) return { error: COST_GONE }
  return {
    ok: true,
    message: approved === true ? 'Затрата подтверждена' : 'Подтверждение снято',
  }
}

/** Удалить ошибочную затрату. Подтверждённую — только тот, кто подтверждает. */
export async function deleteCost(id: string): Promise<FormState> {
  const user = await requireRight('costs.write')
  if (!isUuid(id)) return { error: COST_GONE }
  const db = getDb()
  const [removed] = await db
    .delete(orderCosts)
    .where(
      and(
        eq(orderCosts.id, id),
        can(user, 'costs.approve') ? undefined : isNull(orderCosts.approvedAt),
      ),
    )
    .returning({ file: orderCosts.file })
  if (removed) await dropFile(removed.file)
  const [left] = removed
    ? []
    : await db
        .select({ id: orderCosts.id })
        .from(orderCosts)
        .where(eq(orderCosts.id, id))
  refresh()
  if (removed) return { ok: true, message: 'Затрата удалена' }
  return {
    error: left
      ? 'Затрата уже подтверждена — удалить её может директор'
      : COST_GONE,
  }
}
