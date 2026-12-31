import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { describe, it, mock } from 'node:test'
import { NextRequest } from 'next/server'
import { SESSION_COOKIE, SESSION_MAX_AGE, encodeSession } from './lib/token'
import { proxy } from './proxy'
import type { Right } from './lib/roles'

const cookie = `${SESSION_COOKIE}=${encodeSession({ sub: 'u1', role: 'admin' })}`

/** Куда proxy отправил запрос; null — пропустил дальше. */
function target(
  path: string,
  {
    method = 'GET',
    headers = {},
  }: { method?: string; headers?: HeadersInit } = {},
) {
  const response = proxy(
    new NextRequest(`https://adnexus.test${path}`, { method, headers }),
  )
  const location = response.headers.get('location')
  return location && new URL(location).pathname
}

describe('proxy', () => {
  it('без сессии страницы и API ведут на вход', () => {
    assert.equal(target('/calendar'), '/login')
    assert.equal(target('/api/files/upload', { method: 'POST' }), '/login')
    assert.equal(target('/login'), null)
  })

  it('без сессии открыты только ссылки клиенту и скриншоты отчёта', () => {
    for (const open of [
      '/report/a/b',
      '/api/report/a/b/0',
      '/doc/a/b',
      '/offer/a/b',
    ]) {
      assert.equal(target(open), null)
      assert.equal(target(open, { headers: { cookie } }), null)
    }
    for (const closed of [
      '/report',
      '/report/a',
      '/report/a/b/c',
      '/reports/a/b',
      '/api/report/a/b/0/1',
      '/api/files/report/a/b',
      '/doc',
      '/doc/a',
      '/doc/a/b/c',
      '/doc/a/b/0',
      '/docs/a/b',
      '/offer',
      '/offer/a',
      '/offer/a/b/c',
      '/offers/a/b',
      '/api/offer/a/b',
      '/api/doc/a/b',
      '/orders/doc/a/b',
      '/orders/report/a/b',
      '/api/files',
    ]) {
      assert.equal(target(closed), '/login', closed)
    }
  })

  it('с сессией вход ведёт в кабинет', () => {
    assert.equal(target('/calendar', { headers: { cookie } }), null)
    assert.equal(target('/login', { headers: { cookie } }), '/calendar')
  })

  it('поддельная cookie — как без сессии', () => {
    const headers = { cookie: `${cookie}x` }
    assert.equal(target('/calendar', { headers }), '/login')
  })

  it('истёкшая cookie — как без сессии', () => {
    const now = Date.now()
    mock.timers.enable({ apis: ['Date'], now })
    try {
      mock.timers.setTime(now + (SESSION_MAX_AGE - 60) * 1000)
      assert.equal(target('/calendar', { headers: { cookie } }), null)
      mock.timers.setTime(now + (SESSION_MAX_AGE + 60) * 1000)
      assert.equal(target('/calendar', { headers: { cookie } }), '/login')
    } finally {
      mock.timers.reset()
    }
  })

  it('серверное действие без сессии пропускает: на вход отправит оно само', () => {
    const headers = { 'next-action': 'abc' }
    assert.equal(target('/calendar', { method: 'POST', headers }), null)
  })

  it('вход из старой вкладки, когда сессия уже есть, доходит до действия', () => {
    const headers = { cookie, 'next-action': 'abc' }
    assert.equal(target('/login', { method: 'POST', headers }), null)
  })

  it('на API заголовок действия не действует: действий там нет', () => {
    const headers = { 'next-action': 'abc' }
    assert.equal(
      target('/api/files/upload', { method: 'POST', headers }),
      '/login',
    )
  })

  it('заголовок действия без POST ничего не открывает', () => {
    const headers = { 'next-action': 'abc' }
    assert.equal(target('/calendar', { headers }), '/login')
  })
})

describe('серверные действия', () => {
  // proxy их пропускает, поэтому доступ держится только на первой строке.
  const PUBLIC = ['login', 'logout']
  /** Проверяет вошедшего, а не право: иначе из чужой роли не вернуться. */
  const SWITCH = 'switchRole'
  const dir = new URL('./app/actions/', import.meta.url)
  const actions = readdirSync(dir).flatMap((file) =>
    readFileSync(new URL(file, dir), 'utf8')
      .split(/^export async function /m)
      .slice(1)
      .map((code) => ({
        name: code.slice(0, code.indexOf('(')),
        code,
        // Первая строка тела: после `{` в конце строки с типом ответа.
        first: code
          .slice(code.search(/\{\n/) + 1)
          .trim()
          .split('\n')[0],
      })),
  )

  it('каждое первым делом проверяет право', () => {
    assert.ok(actions.length > PUBLIC.length)
    const open = actions
      .filter((a) => !/^(const \w+ = )?await requireRight\('/.test(a.first))
      .map((a) => a.name)
    assert.deepEqual(open.sort(), [...PUBLIC, SWITCH])
  })

  it('роль меняет только администратор: проверка раньше всего остального', () => {
    const { code } = actions.find((a) => a.name === SWITCH)!
    assert.match(
      code,
      /> \{\n {2}const account = await getAccount\(\)\n {2}if \(!account \|\| !canSwitchRole\(account\)\) \{\n {4}return \{ error/,
    )
  })

  it('право у каждого — своё; новое действие без записи здесь не пройдёт', () => {
    const EXPECTED: Record<string, Right> = {
      createBooking: 'bookings.write',
      updateBooking: 'bookings.write',
      deleteBooking: 'bookings.write',
      setBookingStatus: 'bookings.status',
      readMoves: 'bookings.status',
      uploadMaterial: 'materials.upload',
      saveMaterialText: 'materials.upload',
      reviewMaterial: 'materials.review',
      saveFact: 'facts.write',
      saveImpressions: 'facts.write',
      deleteFact: 'facts.write',
      reviewStat: 'stats.review',
      revokePermit: 'clearance.grant',
      createOrder: 'orders.write',
      addOrderItem: 'orders.write',
      removeOrderItem: 'orders.write',
      cancelOrder: 'orders.write',
      setPaymentDue: 'orders.write',
      setServiceDone: 'services.write',
      addContractPayment: 'payments.write',
      addBookingPayment: 'payments.write',
      addOrderPayment: 'payments.write',
      creditOrder: 'payments.write',
      creditBooking: 'payments.write',
      returnToAdvance: 'payments.remove',
      deletePayment: 'payments.remove',
      previewStatement: 'statements.import',
      importStatement: 'statements.import',
      addCost: 'costs.write',
      deleteCost: 'costs.write',
      setCostApproved: 'costs.approve',
      grantPermit: 'clearance.grant',
      issueDocument: 'documents.write',
      voidDocument: 'documents.write',
      signDocument: 'documents.write',
      unsignDocument: 'documents.write',
      saveSeller: 'seller.write',
      createOffer: 'offers.write',
      acceptOffer: 'offers.write',
      voidOffer: 'offers.write',
      createReport: 'reports.write',
      revokeReport: 'reports.write',
      createAdvertiser: 'clients.create',
      updateAdvertiser: 'clients.write',
      linkBrand: 'clients.write',
      closeLink: 'clients.write',
      createContract: 'contracts.write',
      updateContract: 'contracts.write',
      createAdvertiserUser: 'access.write',
      updateAdvertiserUser: 'access.write',
      createFormat: 'catalog.write',
      updateFormat: 'catalog.write',
      createPackage: 'catalog.write',
      updatePackage: 'catalog.write',
      saveChannelRule: 'channels.write',
      blockChannel: 'channels.write',
      unblockChannel: 'channels.write',
      createPool: 'banners.write',
      updatePool: 'banners.write',
      saveCapacity: 'banners.write',
      removeCapacity: 'banners.write',
      saveBannerFact: 'facts.write',
      deleteBannerFact: 'facts.write',
      createStaff: 'staff.write',
      updateStaff: 'staff.write',
    }
    const rights = Object.fromEntries(
      actions
        .filter((a) => ![...PUBLIC, SWITCH].includes(a.name))
        .map((a) => [a.name, a.first.match(/requireRight\('([\w.]+)'\)/)?.[1]]),
    )
    assert.deepEqual(rights, EXPECTED)
  })

  it('владельца проверяют по тому же праву, что и вход', () => {
    for (const { name, first, code } of actions) {
      for (const [, right] of code.matchAll(/notYourClient\(\s*'([\w.]+)'/g)) {
        assert.ok(first.includes(`'${right}'`), `${name}: ${right}`)
      }
    }
  })
})
