/**
 * Роли платформы. Сотрудники: admin — всё, manager — вся работа с бронями,
 * брендами и справочником, viewer — только просмотр. advertiser — свой бренд.
 */
export const ROLES = ['admin', 'manager', 'viewer', 'advertiser'] as const
export type Role = (typeof ROLES)[number]

/** Сотрудники площадки. */
export const STAFF = ['admin', 'manager', 'viewer'] as const
export type StaffRole = (typeof STAFF)[number]
/** Ведут брони, бренды, договоры и справочник. */
export const EDITORS = ['admin', 'manager'] as const
/** Бронируют: рекламодатель — только за свой бренд. */
export const BOOKERS = ['admin', 'manager', 'advertiser'] as const
/** Сотрудники и роли — только admin: иначе менеджер выдал бы себе любую. */
export const OWNERS = ['admin'] as const

export const isRole = (value: unknown): value is Role =>
  ROLES.includes(value as Role)
export const isStaffRole = (value: unknown): value is StaffRole =>
  STAFF.includes(value as StaffRole)
export const isEditor = (role: Role) =>
  (EDITORS as readonly Role[]).includes(role)

export const ROLE_INFO: Record<Role, { label: string; about: string }> = {
  admin: {
    label: 'Администратор',
    about: 'Полный доступ, включая сотрудников и роли.',
  },
  manager: {
    label: 'Менеджер',
    about:
      'Видит суммы и меняет брони, заказы и договоры только своих клиентов. Кто за кого отвечает, решает администратор.',
  },
  viewer: { label: 'Наблюдатель', about: 'Видит всё, но ничего не меняет.' },
  advertiser: {
    label: 'Рекламодатель',
    about: 'Только свой бренд: свои заявки, договоры и оплаты.',
  },
}

/**
 * Видят деньги всех клиентов. Остальные — только своих: менеджер тех, за кого
 * отвечает, рекламодатель — себя. Новая роль без записи здесь чужого не увидит.
 */
export const SEES_ALL = ['admin', 'viewer'] as const
export const seesAllClients = (role: Role) =>
  (SEES_ALL as readonly Role[]).includes(role)

/** Клиент этого человека: по нему видны суммы и доступны действия. */
export const ownsClient = (
  user: Pick<SessionUser, 'id' | 'role'>,
  managerId: string | null,
) =>
  seesAllClients(user.role) ||
  (user.role === 'manager' && managerId === user.id)

/** Admin: сотрудники, роли и чей клиент. */
export const isOwner = (role: Role) =>
  (OWNERS as readonly Role[]).includes(role)

/** Что кому можно — для вкладки «Роли и права». own — только своё. */
export const PERMISSIONS: {
  label: string
  roles: readonly Role[]
  /** Только своё: менеджер — своих клиентов, рекламодатель — себя. */
  own?: readonly Role[]
}[] = [
  { label: 'Смотреть календарь и заказы', roles: STAFF, own: ['advertiser'] },
  {
    label: 'Видеть суммы, договоры и заказы',
    roles: SEES_ALL,
    own: ['manager', 'advertiser'],
  },
  {
    label: 'Бронировать слоты, менять и снимать брони',
    roles: OWNERS,
    own: ['manager', 'advertiser'],
  },
  {
    label: 'Загружать материалы брони',
    roles: OWNERS,
    own: ['manager', 'advertiser'],
  },
  { label: 'Согласовывать материалы', roles: OWNERS, own: ['manager'] },
  { label: 'Менять статусы броней', roles: OWNERS, own: ['manager'] },
  {
    label: 'Оформлять заказы, менять позиции и срок оплаты, отменять',
    roles: OWNERS,
    own: ['manager'],
  },
  { label: 'Отмечать выполнение услуг', roles: OWNERS, own: ['manager'] },
  { label: 'Вносить и удалять выплаты', roles: OWNERS, own: ['manager'] },
  {
    label: 'Создавать и отзывать отчёты клиенту',
    roles: OWNERS,
    own: ['manager'],
  },
  { label: 'Смотреть стыковку публикаций', roles: STAFF, own: ['advertiser'] },
  { label: 'Вносить факт публикации', roles: OWNERS, own: ['manager'] },
  { label: 'Смотреть бренды и справочник', roles: STAFF },
  { label: 'Добавлять клиентов', roles: EDITORS },
  {
    label: 'Менять клиентов, их договоры и связи с брендами',
    roles: OWNERS,
    own: ['manager'],
  },
  {
    label: 'Выдавать доступ рекламодателям',
    roles: OWNERS,
    own: ['manager'],
  },
  { label: 'Назначать клиенту ответственного менеджера', roles: OWNERS },
  { label: 'Менять форматы, пакеты и цены в справочнике', roles: EDITORS },
  { label: 'Менять правила каналов и закрывать даты', roles: EDITORS },
  { label: 'Добавлять сотрудников и менять роли', roles: OWNERS },
]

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

/** Бронирует и загружает материалы: сотрудник или сам бренд. */
export const isBooker = (user: Pick<SessionUser, 'role' | 'isAgency'>) =>
  isEditor(user.role) || (user.role === 'advertiser' && !user.isAgency)
