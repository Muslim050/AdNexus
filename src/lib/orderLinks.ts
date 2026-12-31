import { contractsFor, orderBrands } from './agencies'
import { orderRefusal, type Target } from './orders'

/** Страница нового заказа с уже выбранным клиентом или продуктом. */
export const orderHref = (start: { client?: string; product?: string }) =>
  `/orders/new?${new URLSearchParams(start)}`

/** Договор, который показываем у клиента: действующий, а среди равных — первый. */
export const mainContract = <C extends { status: string }>(contracts: C[]) =>
  contracts.find((c) => c.status === 'active') ?? contracts.at(0)

/**
 * Кого подставит кнопка «Заказ» у клиента; кого в ответе нет, тому заказ сейчас
 * не оформить. Отбор тот же, что в форме заказа. У агентства с одним брендом —
 * этот бренд, с несколькими — само агентство: страница попросит выбрать бренд.
 */
export function orderClients(
  advertisers: Parameters<typeof orderBrands>[0],
  contracts: { id: string; advertiserId: string; brandIds: string[] }[],
): Record<string, string> {
  const brands = orderBrands(advertisers, contracts).map((a) => a.id)
  const targets = Object.fromEntries(brands.map((id) => [id, id]))
  for (const { id, kind } of advertisers) {
    if (kind !== 'agency') continue
    const own = contracts.filter((c) => c.advertiserId === id)
    const led = brands.filter((b) => contractsFor(b, own).length > 0)
    if (led.length) targets[id] = led.length === 1 ? led[0] : id
  }
  return targets
}

/** Продукт для кнопки «Выбрать»; null — отдельно его не заказать. */
export function pickHref(target: Target) {
  const min = target.kind === 'format' ? target.format.minQuantity : 1
  if (orderRefusal(target, min)) return null
  const id = target.kind === 'format' ? target.format.id : target.pkg.id
  return orderHref({ product: `${target.kind}:${id}` })
}
