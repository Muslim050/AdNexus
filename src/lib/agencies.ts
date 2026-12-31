import type { AdvertiserKind, AdvertiserStatus } from './advertisers'

/** Период, в который агентство ведёт бренд. */
export interface AgencyLink {
  agencyId: string
  brandId: string
  startDate: string
  /** Последний день связи; null — действует. */
  endDate: string | null
}

/** Действует ли связь в этот день: первый и последний день входят. */
export const linkActive = (
  link: Pick<AgencyLink, 'startDate' | 'endDate'>,
  day: string,
) => link.startDate <= day && (!link.endDate || day <= link.endDate)

/** Общие дни у двух периодов. */
export const linksOverlap = (
  a: Pick<AgencyLink, 'startDate' | 'endDate'>,
  b: Pick<AgencyLink, 'startDate' | 'endDate'>,
) =>
  (!b.endDate || a.startDate <= b.endDate) &&
  (!a.endDate || b.startDate <= a.endDate)

/**
 * Можно ли разместить бренд по договору: договор его собственный или
 * агентства, которое ведёт бренд в этот день.
 */
export const contractFits = (
  brandId: string,
  contract: { advertiserId: string },
  links: AgencyLink[],
  day: string,
) =>
  contract.advertiserId === brandId ||
  links.some(
    (l) =>
      l.agencyId === contract.advertiserId &&
      l.brandId === brandId &&
      linkActive(l, day),
  )

/** Где связь относительно этого дня. */
export const linkState = (
  link: Pick<AgencyLink, 'startDate' | 'endDate'>,
  day: string,
): 'active' | 'future' | 'past' =>
  linkActive(link, day) ? 'active' : link.startDate > day ? 'future' : 'past'

/**
 * Кого человек может выбрать в форме заказа и брони: своих клиентов и бренды,
 * которые ведут или вели его агентства.
 */
export const placeable = <A extends { id: string; own: boolean }>(
  advertisers: A[],
  contracts: { ledBrandIds: string[] }[],
): A[] =>
  advertisers.filter(
    (a) => a.own || contracts.some((c) => c.ledBrandIds.includes(a.id)),
  )

/**
 * Договоры, по которым бренд можно разместить сейчас: сначала его
 * собственные, потом агентств. `keptId` — договор правимой брони: он остаётся
 * в списке, даже если агентство бренд уже не ведёт.
 */
export const contractsFor = <
  T extends { id: string; advertiserId: string; brandIds: string[] },
>(
  brandId: string,
  contracts: T[],
  keptId?: string | null,
): T[] => {
  const own = contracts.filter((c) => c.advertiserId === brandId)
  const others = contracts.filter(
    (c) =>
      c.advertiserId !== brandId &&
      (c.brandIds.includes(brandId) || c.id === keptId),
  )
  return [...own, ...others]
}

/**
 * Кого можно выбрать в заказе: без договора его не оформить, отключённым не
 * продаём, а агентство — сторона договора, не бренд.
 */
export const orderBrands = <
  A extends { id: string; kind: AdvertiserKind; status: AdvertiserStatus },
>(
  advertisers: A[],
  contracts: { id: string; advertiserId: string; brandIds: string[] }[],
) =>
  advertisers.filter(
    (a) =>
      a.kind === 'brand' &&
      a.status === 'active' &&
      contractsFor(a.id, contracts).length > 0,
  )
