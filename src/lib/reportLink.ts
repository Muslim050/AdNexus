import { timingSafeEqual } from 'node:crypto'
import { sign } from './token'

/**
 * Ключ ссылки на отчёт — подпись его id. В базе ключа нет: по её копии ссылку
 * не открыть, а сотрудник может скопировать адрес снова. Приставка отделяет
 * ключ от подписи сессии: одно вместо другого не подставить.
 */
const reportKey = (id: string) => sign(`client-report:${id}`)
const docKey = (id: string) => sign(`document:${id}`)
const offerKey = (id: string) => sign(`offer:${id}`)

export const reportHref = (id: string) => `/report/${id}/${reportKey(id)}`
export const docHref = (id: string) => `/doc/${id}/${docKey(id)}`
export const offerHref = (id: string) => `/offer/${id}/${offerKey(id)}`

function same(own: string, asked: string) {
  const expected = Buffer.from(own)
  const given = Buffer.from(asked)
  return expected.length === given.length && timingSafeEqual(expected, given)
}

export const isReportKey = (id: string, key: string) => same(reportKey(id), key)
export const isDocKey = (id: string, key: string) => same(docKey(id), key)
export const isOfferKey = (id: string, key: string) => same(offerKey(id), key)
