/** Таблицы, правки которых попадают в журнал. */
export const AUDIT_ENTITIES = [
  'prices',
  'placement_formats',
  'contracts',
  'orders',
  'order_items',
  'order_services',
  'bookings',
  'booking_events',
  'payments',
  'payment_allocations',
  'users',
  'advertisers',
  'agency_brands',
] as const

export type AuditEntity = (typeof AUDIT_ENTITIES)[number]
export type AuditAction = 'insert' | 'update' | 'delete'

/** Поля строки базы: имена колонок и значения, как их отдаёт `to_jsonb`. */
export type AuditValues = Record<string, string | number | boolean | null>
