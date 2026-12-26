import assert from 'node:assert/strict'
import { it } from 'node:test'
import {
  docHref,
  isDocKey,
  isOfferKey,
  isReportKey,
  offerHref,
  reportHref,
} from './reportLink'

it('ключ подходит только к своему id и своему виду ссылки', () => {
  const id = crypto.randomUUID()
  const keyOf = (href: string) => href.split('/')[3]
  const links = [
    { key: keyOf(reportHref(id)), fits: isReportKey },
    { key: keyOf(docHref(id)), fits: isDocKey },
    { key: keyOf(offerHref(id)), fits: isOfferKey },
  ]
  for (const { key, fits } of links) {
    for (const other of links) {
      assert.equal(other.fits(id, key), other.fits === fits)
    }
    assert.ok(!fits(crypto.randomUUID(), key))
    assert.ok(!fits(id, ''))
  }
})
