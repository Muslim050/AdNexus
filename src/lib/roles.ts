/**
 * Роли платформы. Что кому можно — только в `RIGHTS` ниже: сервер, экраны и
 * вкладка «Роли и права» читают один список.
 */
export const ROLES = [
  'admin',
  'director',
  'manager',
  'finance',
  'editor',
  'data',
  'viewer',
  'advertiser',
] as const
export type Role = (typeof ROLES)[number]

/** Сотрудники площадки. */
export const STAFF = [
  'admin',
  'director',
  'manager',
  'finance',
  'editor',
  'data',
  'viewer',
] as const
export type StaffRole = (typeof STAFF)[number]

export const isRole = (value: unknown): value is Role =>
  ROLES.includes(value as Role)
export const isStaffRole = (value: unknown): value is StaffRole =>
  STAFF.includes(value as StaffRole)

export const ROLE_INFO: Record<Role, { label: string; about: string }> = {
  admin: {
    label: 'Администратор',
    about: 'Полный доступ, включая сотрудников и роли.',
  },
  director: {
    label: 'Коммерческий директор',
    about:
      'Ведёт брони, заказы и договоры всех клиентов, меняет цены, подтверждает затраты. Оплаты видит, но не вносит.',
  },
  manager: {
    label: 'Менеджер',
    about:
      'Видит суммы и меняет брони, заказы и договоры только своих клиентов. Кто за кого отвечает, решает администратор.',
  },
  finance: {
    label: 'Финансы',
    about:
      'Видит суммы и договоры всех клиентов, вносит и удаляет оплаты и затраты. Брони и условия не меняет.',
  },
  editor: {
    label: 'Редактор',
    about:
      'Загружает и согласовывает материалы, вносит факт публикации. Сумм, договоров и заказов не видит.',
  },
  data: {
    label: 'Менеджер данных',
    about:
      'Вносит факт публикации и проверяет показы, прежде чем их увидит клиент. Отчёт по заказу смотрит без цен. Сумм, договоров и заказов не видит.',
  },
  viewer: {
    label: 'Наблюдатель',
    about: 'Видит всё, кроме затрат, но ничего не меняет.',
  },
  advertiser: {
    label: 'Рекламодатель',
    about: 'Только свой бренд: свои заявки, договоры и оплаты.',
  },
}

/** Коммерция всех клиентов. */
const COMMERCE = ['admin', 'director'] as const
/** Материалы всех клиентов. */
const CONTENT = ['admin', 'director', 'editor'] as const
/** Деньги всех клиентов. */
const MONEY = ['admin', 'director', 'finance', 'viewer'] as const

interface Grant {
  label: string
  /** По всем клиентам. */
  all: readonly Role[]
  /** Только своё: менеджер — своих клиентов, рекламодатель — себя. */
  own?: readonly Role[]
}

/**
 * Что кому можно. Роль, которой в строке нет, этого не может: новая роль без
 * записи не увидит и не изменит ничего.
 */
export const RIGHTS = {
  'bookings.read': {
    label: 'Смотреть календарь и публикации',
    all: STAFF,
    own: ['advertiser'],
  },
  'money.read': {
    label: 'Видеть суммы, договоры и заказы',
    all: MONEY,
    own: ['manager', 'advertiser'],
  },
  'bookings.write': {
    label: 'Бронировать слоты, менять и снимать брони',
    all: COMMERCE,
    own: ['manager', 'advertiser'],
  },
  'bookings.status': {
    label: 'Менять статусы броней',
    all: COMMERCE,
    own: ['manager'],
  },
  'materials.upload': {
    label: 'Загружать материалы брони',
    all: CONTENT,
    own: ['manager', 'advertiser'],
  },
  'materials.review': {
    label: 'Согласовывать материалы',
    all: CONTENT,
    own: ['manager'],
  },
  'facts.read': {
    label: 'Смотреть «Главную» и «Размещения»',
    all: STAFF,
  },
  'facts.write': {
    label: 'Вносить факт публикации и показы баннера',
    all: [...CONTENT, 'data'],
    own: ['manager'],
  },
  'stats.review': {
    label: 'Проверять показы, которые внёс другой',
    all: [...COMMERCE, 'data'],
  },
  'orders.write': {
    label: 'Оформлять заказы, менять позиции и срок оплаты, отменять',
    all: COMMERCE,
    own: ['manager'],
  },
  'services.write': {
    label: 'Отмечать выполнение услуг',
    all: COMMERCE,
    own: ['manager'],
  },
  'payments.write': {
    label: 'Вносить оплаты и зачитывать аванс',
    all: ['admin', 'finance'],
    own: ['manager'],
  },
  // Менеджеру нельзя: переложив зачёт, он вывел бы просроченную публикацию из
  // долга и вернул деньги на место.
  'payments.remove': {
    label: 'Снимать зачёты и удалять поступления',
    all: ['admin', 'finance'],
  },
  // Менеджеру нельзя: в выписке платежи и чужих клиентов.
  'statements.import': {
    label: 'Загружать банковскую выписку',
    all: ['admin', 'finance'],
  },
  'payments.overdue': {
    label: 'Получать просрочки оплаты в списке дел',
    all: ['admin', 'director', 'finance'],
  },
  'clearance.grant': {
    label:
      'Разрешать публикации при просрочке, менять при ней срок оплаты, снижать предоплату',
    all: COMMERCE,
  },
  'costs.read': {
    label: 'Видеть прямые затраты заказов и результат',
    all: ['admin', 'director', 'finance'],
  },
  'costs.write': {
    label: 'Вносить и удалять прямые затраты',
    all: ['admin', 'director', 'finance'],
  },
  'costs.approve': {
    label: 'Подтверждать прямые затраты',
    all: COMMERCE,
  },
  // Кому суммы закрыты, получает его без сумм, договора и номера заказа.
  'reports.preview': {
    label: 'Смотреть и печатать отчёт по заказу',
    all: [...MONEY, 'data'],
    own: ['manager'],
  },
  'reports.read': {
    label: 'Смотреть отчёты клиенту и ссылки на них',
    all: MONEY,
    own: ['manager'],
  },
  'reports.write': {
    label: 'Создавать и отзывать отчёты клиенту',
    all: COMMERCE,
    own: ['manager'],
  },
  'documents.read': {
    label: 'Смотреть счета, акты и спецификации',
    all: MONEY,
    own: ['manager'],
  },
  'documents.write': {
    label: 'Создавать и аннулировать документы, прикладывать подписанный скан',
    all: ['admin', 'director', 'finance'],
    own: ['manager'],
  },
  'offers.read': {
    label: 'Смотреть коммерческие предложения',
    all: MONEY,
    own: ['manager'],
  },
  'offers.write': {
    label: 'Составлять КП, отмечать согласие клиента и аннулировать',
    all: COMMERCE,
    own: ['manager'],
  },
  'seller.write': {
    label: 'Менять реквизиты продавца для документов',
    all: ['admin', 'director', 'finance'],
  },
  'clients.read': {
    label: 'Смотреть карточки клиентов',
    all: [...MONEY, 'manager'],
  },
  'clients.create': {
    label: 'Добавлять клиентов',
    all: [...COMMERCE, 'manager'],
  },
  'clients.write': {
    label: 'Менять клиентов и их связи с брендами',
    all: COMMERCE,
    own: ['manager'],
  },
  'contracts.write': {
    label: 'Добавлять и менять договоры',
    all: COMMERCE,
    own: ['manager'],
  },
  'access.write': {
    label: 'Выдавать доступ рекламодателям',
    all: COMMERCE,
    own: ['manager'],
  },
  'clients.assign': {
    label: 'Назначать клиенту ответственного менеджера',
    all: ['admin'],
  },
  'catalog.read': {
    label: 'Смотреть каталог и цены',
    all: [...MONEY, 'manager'],
  },
  'catalog.write': {
    label: 'Менять форматы, пакеты и цены в каталоге',
    all: [...COMMERCE, 'manager'],
  },
  'channels.write': {
    label: 'Менять правила каналов и закрывать даты',
    all: [...COMMERCE, 'manager'],
  },
  'banners.read': {
    label: 'Смотреть занятость баннеров',
    all: STAFF,
  },
  // Менеджеру нельзя: он поднял бы ёмкость под свою продажу.
  'banners.write': {
    label: 'Заводить места баннеров и вносить их ёмкость',
    all: COMMERCE,
  },
  'rules.read': {
    label: 'Смотреть правила площадки',
    all: [...COMMERCE, 'manager'],
  },
  'journal.read': {
    label: 'Смотреть журнал изменений',
    all: COMMERCE,
  },
  'staff.write': {
    label: 'Добавлять сотрудников и менять роли',
    all: ['admin'],
  },
} satisfies Record<string, Grant>
export type Right = keyof typeof RIGHTS

/** Право роли: по всем клиентам, только по своим или никак. */
export function grantOf(role: Role, right: Right): 'all' | 'own' | null {
  const { all, own }: Grant = RIGHTS[right]
  if (all.includes(role)) return 'all'
  return own?.includes(role) ? 'own' : null
}

/** Есть ли право вообще. Чей это клиент, решают `reaches` и `ownsClient`. */
export const can = (
  user: { role: Role } | null | undefined,
  right: Right,
): boolean => !!user && grantOf(user.role, right) !== null

/** Достаёт ли право до записи; `own` — своя ли она. */
export const reaches = (role: Role, right: Right, own: boolean) => {
  const grant = grantOf(role, right)
  return grant === 'all' || (grant === 'own' && own)
}

/** Вправе ли сотрудник делать это с клиентом, за которого отвечает managerId. */
export const ownsClient = (
  user: Pick<SessionUser, 'id' | 'role'>,
  managerId: string | null,
  right: Right,
) => isStaffRole(user.role) && reaches(user.role, right, managerId === user.id)

/** Ведут брони и клиентов: кого можно назначить менеджером. */
export const LEADS = STAFF.filter((role) => can({ role }, 'bookings.write'))
export const isLead = (role: Role) => (LEADS as readonly Role[]).includes(role)

/** Что о пользователе знает интерфейс. Без соли, хэша и служебных полей. */
export interface SessionUser {
  id: string
  login: string
  name: string
  role: Role
  /** Бренд или агентство клиента; у сотрудников — null. */
  advertiserId: string | null
  /** Клиент — агентство: видит всё по своим договорам, но ничего не меняет. */
  isAgency: boolean
}

/** Бронирует: сотрудник или сам бренд. Агентство только смотрит. */
export const isBooker = (user: Pick<SessionUser, 'role' | 'isAgency'>) =>
  can(user, 'bookings.write') && !user.isAgency
