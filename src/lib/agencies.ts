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
