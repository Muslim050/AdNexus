import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { navFor, profileNavFor } from './nav'
import {
  LEADS,
  RIGHTS,
  ROLES,
  can,
  grantOf,
  ownsClient,
  type Right,
  type Role,
} from './roles'

/* Таблица записана отдельно: правка прав по ошибке здесь не пройдёт. */
const [A, O, _] = ['all', 'own', null] as const
const MATRIX: Record<Right, ('all' | 'own' | null)[]> = {
  // admin, директор, менеджер, финансы, редактор, данные, наблюдатель, рекламодатель
  'bookings.read': [A, A, A, A, A, A, A, O],
  'money.read': [A, A, O, A, _, _, A, O],
  'bookings.write': [A, A, O, _, _, _, _, O],
  'bookings.status': [A, A, O, _, _, _, _, _],
  'materials.upload': [A, A, O, _, A, _, _, O],
  'materials.review': [A, A, O, _, A, _, _, _],
  'facts.read': [A, A, A, A, A, A, A, _],
  'facts.write': [A, A, O, _, A, A, _, _],
  'stats.review': [A, A, _, _, _, A, _, _],
  'orders.write': [A, A, O, _, _, _, _, _],
  'services.write': [A, A, O, _, _, _, _, _],
  'payments.write': [A, _, O, A, _, _, _, _],
  'payments.remove': [A, _, _, A, _, _, _, _],
  'statements.import': [A, _, _, A, _, _, _, _],
  'payments.overdue': [A, A, _, A, _, _, _, _],
  'clearance.grant': [A, A, _, _, _, _, _, _],
  'costs.read': [A, A, _, A, _, _, _, _],
  'costs.write': [A, A, _, A, _, _, _, _],
  'costs.approve': [A, A, _, _, _, _, _, _],
  'reports.read': [A, A, O, A, _, _, A, _],
  'reports.write': [A, A, O, _, _, _, _, _],
  'documents.read': [A, A, O, A, _, _, A, _],
  'documents.write': [A, A, O, A, _, _, _, _],
  'offers.read': [A, A, O, A, _, _, A, _],
  'offers.write': [A, A, O, _, _, _, _, _],
  'seller.write': [A, A, _, A, _, _, _, _],
  'clients.read': [A, A, A, A, _, _, A, _],
  'clients.create': [A, A, A, _, _, _, _, _],
  'clients.write': [A, A, O, _, _, _, _, _],
  'contracts.write': [A, A, O, _, _, _, _, _],
  'access.write': [A, A, O, _, _, _, _, _],
  'clients.assign': [A, _, _, _, _, _, _, _],
  'catalog.read': [A, A, A, A, _, _, A, _],
  'catalog.write': [A, A, A, _, _, _, _, _],
  'channels.write': [A, A, A, _, _, _, _, _],
  'banners.read': [A, A, A, A, A, A, A, _],
  'banners.write': [A, A, _, _, _, _, _, _],
  'journal.read': [A, A, _, _, _, _, _, _],
  'staff.write': [A, _, _, _, _, _, _, _],
}

describe('права ролей', () => {
  it('каждое право каждой роли — как в таблице', () => {
    const rights = Object.keys(RIGHTS) as Right[]
    assert.deepEqual(rights.toSorted(), Object.keys(MATRIX).toSorted())
    for (const right of rights) {
      assert.deepEqual(
        ROLES.map((role) => grantOf(role, right)),
        MATRIX[right],
        right,
      )
    }
  })

  it('без пользователя прав нет', () => {
    assert.equal(can(null, 'bookings.read'), false)
    assert.equal(can(undefined, 'bookings.read'), false)
  })

  it('менеджеру — только его клиент, директору и финансам — любой', () => {
    const user = (role: Role) => ({ id: 'me', role })
    assert.ok(ownsClient(user('manager'), 'me', 'money.read'))
    assert.ok(!ownsClient(user('manager'), 'other', 'money.read'))
    assert.ok(!ownsClient(user('manager'), null, 'money.read'))
    assert.ok(ownsClient(user('director'), null, 'bookings.write'))
    assert.ok(ownsClient(user('finance'), 'other', 'payments.write'))
    assert.ok(!ownsClient(user('finance'), 'me', 'bookings.write'))
    // Редактору материал — любой, а деньги — ничьи, даже если он записан.
    assert.ok(ownsClient(user('editor'), 'other', 'materials.review'))
    assert.ok(!ownsClient(user('editor'), 'me', 'money.read'))
    assert.ok(!ownsClient(user('advertiser'), 'me', 'money.read'))
  })

  it('чтения внутри страниц и действий доступны тем, кто их открывает', () => {
    // Иначе форма, открытая по одному праву, увела бы на стартовый раздел.
    const NEEDS: [Right, Right[]][] = [
      ['bookings.write', ['money.read']],
      ['bookings.status', ['bookings.write']],
      [
        'orders.write',
        ['bookings.status', 'catalog.read', 'money.read', 'banners.read'],
      ],
      ['banners.write', ['catalog.read', 'banners.read']],
      ['facts.write', ['banners.read']],
      ['clients.assign', ['bookings.status', 'clients.read']],
      ['catalog.read', ['money.read']],
      ['catalog.write', ['catalog.read']],
      ['channels.write', ['catalog.read']],
      ['contracts.write', ['clients.read']],
      ['payments.write', ['money.read']],
      ['payments.remove', ['payments.write']],
      ['statements.import', ['payments.write', 'money.read']],
      ['payments.overdue', ['money.read']],
      ['costs.read', ['money.read']],
      ['costs.write', ['costs.read']],
      ['costs.approve', ['costs.read']],
      ['reports.write', ['reports.read']],
      ['reports.read', ['money.read']],
    ]
    for (const [right, needs] of NEEDS) {
      for (const need of needs) {
        for (const role of ROLES) {
          if (!can({ role }, right)) continue
          assert.ok(can({ role }, need), `${role}: ${right} без ${need}`)
        }
      }
    }
  })

  it('вести клиентов могут admin, директор и менеджер', () => {
    assert.deepEqual(LEADS, ['admin', 'director', 'manager'])
  })

  it('разделы меню: редактору закрыты суммы, клиенты и прайс', () => {
    const sections = (role: Role) => navFor(role).map((n) => n.href)
    for (const role of ['editor', 'data'] as const) {
      assert.deepEqual(sections(role), ['/today', '/calendar', '/facts'], role)
    }
    assert.deepEqual(sections('advertiser'), ['/calendar', '/orders'])
    for (const role of ['director', 'finance', 'viewer'] as const) {
      assert.deepEqual(sections(role), sections('admin'), role)
    }
    const profile = (role: Role) => profileNavFor(role).map((n) => n.href)
    assert.deepEqual(profile('admin'), ['/staff', '/journal'])
    assert.deepEqual(profile('director'), ['/journal'])
    for (const role of ROLES) {
      if (role === 'admin' || role === 'director') continue
      assert.deepEqual(profile(role), [], role)
    }
  })
})
