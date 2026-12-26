import {
  BookOpen,
  Building2,
  CalendarDays,
  ClipboardList,
  GitCompareArrows,
  History,
  ListTodo,
  Users,
  type LucideIcon,
} from 'lucide-react'
import { can, type Right, type Role } from './roles'

export { HOME } from './routes'

export interface NavItem {
  href: string
  label: string
  /** Пояснение раздела — подзаголовок страницы. */
  description: string
  icon: LucideIcon
  right: Right
  /** Пункт меню профиля, а не строки разделов. */
  inProfile?: boolean
}

export const NAV: NavItem[] = [
  {
    href: '/today',
    label: 'Рабочий день',
    description: 'Публикации на сегодня и что требует внимания',
    icon: ListTodo,
    right: 'facts.read',
  },
  {
    href: '/calendar',
    label: 'Календарь публикаций',
    description: 'Бронирование временных слотов',
    icon: CalendarDays,
    right: 'bookings.read',
  },
  {
    href: '/orders',
    label: 'Заказы и медиапланы',
    description: 'Публикации брендов: оплаты и статусы',
    icon: ClipboardList,
    right: 'money.read',
  },
  {
    href: '/facts',
    label: 'Стыковка публикаций',
    description: 'План публикаций и что вышло на самом деле',
    icon: GitCompareArrows,
    right: 'facts.read',
  },
  {
    href: '/advertisers',
    label: 'Рекламодатели и бренды',
    description: 'Бренды, их договоры и реквизиты',
    icon: Building2,
    right: 'clients.read',
  },
  {
    href: '/directory',
    label: 'Справочник',
    description: 'Форматы публикаций, услуги, пакеты и цены',
    icon: BookOpen,
    right: 'catalog.read',
  },
  {
    href: '/staff',
    label: 'Сотрудники и роли',
    description: 'Кто работает на площадке и что ему можно',
    icon: Users,
    right: 'staff.write',
    inProfile: true,
  },
  {
    href: '/journal',
    label: 'Журнал изменений',
    description: 'Кто и когда менял цены, договоры, заказы, оплаты и права',
    icon: History,
    right: 'journal.read',
    inProfile: true,
  },
]

const allowed = (role: Role | undefined, inProfile: boolean) =>
  NAV.filter(
    (item) =>
      !!role && can({ role }, item.right) && !!item.inProfile === inProfile,
  )

/** Разделы в шапке. */
export const navFor = (role: Role | undefined) => allowed(role, false)
/** Пункты меню профиля — под именем пользователя. */
export const profileNavFor = (role: Role | undefined) => allowed(role, true)

/** Номер раздела на «указателе»: 01, 02… */
export const sectionNo = (index: number) => String(index + 1).padStart(2, '0')
