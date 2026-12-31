import {
  Briefcase,
  CalendarDays,
  FileChartColumn,
  Home,
  Send,
  SlidersHorizontal,
  Tag,
  Users,
  Wallet,
  type LucideIcon,
} from 'lucide-react'
import { can, type Right, type Role } from './roles'

export interface NavTab {
  href: string
  label: string
  right: Right
}

export interface NavItem extends NavTab {
  /** Пояснение раздела — подзаголовок страницы. */
  description: string
  icon: LucideIcon
  /** Страницы раздела с разными правами: пункт ведёт на первую доступную. */
  tabs?: NavTab[]
}

/**
 * Первым открывается реестр заказов. `clients.read` — сотрудники, которым видны
 * деньги; рекламодателю раздел открывается на «Публикациях»: там его заявки. Это право —
 * только о том, куда ведёт меню: страницы реестра проверяют право «Заказов».
 */
const ORDERS_ENTRIES: NavTab[] = [
  { href: '/orders/plans', label: 'Заказы', right: 'clients.read' },
  { href: '/orders', label: 'Публикации', right: 'money.read' },
]

export const SETTINGS_TABS: NavTab[] = [
  { href: '/settings', label: 'Правила', right: 'rules.read' },
  { href: '/staff', label: 'Сотрудники', right: 'staff.write' },
  { href: '/staff/roles', label: 'Роли и права', right: 'staff.write' },
  { href: '/journal', label: 'Журнал изменений', right: 'journal.read' },
]

/** Разделы — названия и порядок как в прототипе MEDIA ADS. */
export const NAV: NavItem[] = [
  {
    href: '/today',
    label: 'Главная',
    description: 'Размещения на сегодня и что требует внимания',
    icon: Home,
    right: 'facts.read',
  },
  {
    href: '/orders',
    label: 'Заказы',
    description: 'Реестр заказов, публикации и КП',
    icon: Briefcase,
    right: 'money.read',
    tabs: ORDERS_ENTRIES,
  },
  {
    href: '/calendar',
    label: 'Календарь',
    description: 'Бронирование временных слотов',
    icon: CalendarDays,
    right: 'bookings.read',
  },
  {
    href: '/facts',
    label: 'Размещения',
    description: 'План публикаций и что вышло на самом деле',
    icon: Send,
    right: 'facts.read',
  },
  {
    href: '/advertisers',
    label: 'Клиенты',
    description: 'Рекламодатели и агентства, их договоры и реквизиты',
    icon: Users,
    right: 'clients.read',
  },
  {
    href: '/directory',
    label: 'Каталог',
    description: 'Форматы публикаций, услуги, пакеты и цены',
    icon: Tag,
    right: 'catalog.read',
  },
  {
    href: '/orders/finance',
    label: 'Финансы',
    description: 'Начислено, оплачено и осталось по договорам',
    icon: Wallet,
    right: 'money.read',
  },
  {
    href: '/reports',
    label: 'Отчёты',
    description: 'Отчёты клиентам и ссылки на них',
    icon: FileChartColumn,
    right: 'reports.preview',
  },
  {
    ...SETTINGS_TABS[0],
    label: 'Настройки',
    description: 'Правила площадки, сотрудники, роли и журнал изменений',
    icon: SlidersHorizontal,
    tabs: SETTINGS_TABS,
  },
]

/**
 * Роли, чьё меню короче их прав, — как в прототипе MEDIA ADS. Первым стоит
 * стартовый раздел. Доступ это не закрывает: ссылки изнутри разделов ведут и на
 * страницы, которых в меню нет, их открывают по праву.
 */
const MENU: Partial<Record<Role, string[]>> = {
  finance: ['/orders/finance', '/orders'],
  editor: ['/facts'],
  data: ['/facts', '/reports'],
}

/** Разделы меню. */
export const navFor = (role: Role | undefined): NavItem[] => {
  const menu = role && MENU[role]
  const items = menu
    ? menu.flatMap((href) => NAV.find((item) => item.href === href) ?? [])
    : NAV
  return items.flatMap((item) => {
    const open = (item.tabs ?? [item]).find(
      (t) => role && can({ role }, t.right),
    )
    return open ? [{ ...item, href: open.href, right: open.right }] : []
  })
}

/** Стартовый раздел роли — первый в её меню. */
export const homeOf = (role: Role) => navFor(role)[0].href

/** Право, с которым открывают страницу раздела. */
export const sectionRight = (href: string): Right | undefined =>
  NAV.flatMap((item) => item.tabs ?? [item]).find((t) => t.href === href)?.right

/**
 * Раздел, в котором открыт адрес. «Финансы» лежат внутри адреса «Заказов»,
 * поэтому подходит самое длинное совпадение, а не первое.
 */
export function activeSection(items: NavItem[], pathname: string) {
  let best: NavItem | undefined
  let length = 0
  for (const item of items) {
    for (const { href } of item.tabs ?? [item]) {
      const inside = pathname === href || pathname.startsWith(`${href}/`)
      if (inside && href.length > length) {
        best = item
        length = href.length
      }
    }
  }
  return best
}

/** Панель на телефоне: пять мест, лишние разделы уходят в «Ещё». */
export const bottomNav = (items: NavItem[]) =>
  items.length > 5
    ? { shown: items.slice(0, 4), more: items.slice(4) }
    : { shown: items, more: [] }
