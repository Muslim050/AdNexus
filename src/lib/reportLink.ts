import { timingSafeEqual } from 'node:crypto'
import { sign } from './token'

/**
 * Ключ ссылки на отчёт — подпись его id. В базе ключа нет: по её копии ссылку
 * не открыть, а сотрудник может скопировать адрес снова. Приставка отделяет
 * ключ от подписи сессии: одно вместо другого не подставить.
 */
const reportKey = (id: string) => sign(`client-report:${id}`)

export const reportHref = (id: string) => `/report/${id}/${reportKey(id)}`

export function isReportKey(id: string, key: string) {
  const expected = Buffer.from(reportKey(id))
  const given = Buffer.from(key)
  return expected.length === given.length && timingSafeEqual(expected, given)
}
