import 'server-only'
import { revalidatePath } from 'next/cache'

/** Страницы, где видны деньги: обновить после любого поступления и зачёта. */
export function refreshMoney() {
  revalidatePath('/today')
  revalidatePath('/calendar')
  revalidatePath('/orders')
  revalidatePath('/orders/plans')
  revalidatePath('/orders/plans/[id]', 'page')
  revalidatePath('/orders/finance')
  revalidatePath('/orders/finance/[contractId]', 'page')
  revalidatePath('/orders/finance/import')
  revalidatePath('/facts')
}
