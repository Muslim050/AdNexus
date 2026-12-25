import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  approvalAtRelease,
  latestMaterial,
  materialState,
  uploadDenied,
} from './materials'

const v = (version: number, status: 'pending' | 'approved' | 'returned') => ({
  version,
  status,
})

describe('materialState', () => {
  it('без версий — нет материала', () => {
    assert.equal(materialState([]), 'none')
    assert.equal(latestMaterial([]), null)
  })

  it('одна версия — её статус', () => {
    assert.equal(materialState([v(1, 'approved')]), 'approved')
  })

  it('новая версия сбрасывает согласование, порядок списка не важен', () => {
    assert.equal(materialState([v(1, 'approved'), v(2, 'pending')]), 'pending')
    assert.equal(materialState([v(2, 'pending'), v(1, 'approved')]), 'pending')
    assert.equal(
      materialState([v(10, 'returned'), v(9, 'approved'), v(2, 'approved')]),
      'returned',
    )
  })
})

describe('approvalAtRelease', () => {
  it('новый факт запоминает согласование', () => {
    assert.equal(approvalAtRelease('published', true, null), true)
    assert.equal(approvalAtRelease('published', false, null), false)
  })

  it('факт до появления согласования остаётся без оценки', () => {
    const old = { outcome: 'published', materialApproved: null } as const
    assert.equal(approvalAtRelease('published', false, old), null)
  })

  it('«не вышла» без оценки, но переправленная в «вышла» оценивается', () => {
    assert.equal(approvalAtRelease('missed', false, null), null)
    const missed = { outcome: 'missed', materialApproved: null } as const
    assert.equal(approvalAtRelease('published', false, missed), false)
  })
})

describe('uploadDenied', () => {
  const booking = {
    advertiserId: 'brand-1' as string | null,
    contractClientId: 'brand-1' as string | null,
    clientManagerId: 'me' as string | null,
    date: '2027-01-05',
    time: '18:00',
    outcome: null as 'published' | 'missed' | null,
  }
  const at = (time: string) => new Date(`2027-01-05T${time}+05:00`)
  const brand = {
    id: 'me',
    role: 'advertiser',
    advertiserId: 'brand-1',
    isAgency: false,
  } as const
  const staff = {
    id: 'me',
    role: 'manager',
    advertiserId: null,
    isAgency: false,
  } as const

  it('рекламодатель: своя бронь до выхода, минута в минуту — уже нет', () => {
    assert.equal(uploadDenied(brand, booking, at('17:59:59')), null)
    assert.match(
      uploadDenied(brand, booking, at('18:00:00')) ?? '',
      /наступило/,
    )
  })

  it('через агентство материал загружает только сотрудник', () => {
    const now = at('10:00:00')
    const via = { ...booking, contractClientId: 'agency' }
    const agency = {
      id: 'me',
      role: 'advertiser',
      advertiserId: 'agency',
      isAgency: true,
    } as const
    assert.match(uploadDenied(brand, via, now) ?? '', /через агентство/)
    assert.match(uploadDenied(agency, via, now) ?? '', /только смотрит/)
    assert.equal(uploadDenied(staff, via, now), null)
    assert.match(
      uploadDenied(staff, { ...via, clientManagerId: 'other' }, now) ?? '',
      /не ваш клиент/,
    )
  })

  it('чужая бронь и учётка без бренда — нет доступа', () => {
    const foreign = {
      id: 'me',
      role: 'advertiser',
      advertiserId: 'brand-2',
      isAgency: false,
    } as const
    const none = {
      id: 'me',
      role: 'advertiser',
      advertiserId: null,
      isAgency: false,
    } as const
    const now = at('10:00:00')
    assert.match(uploadDenied(foreign, booking, now) ?? '', /Нет доступа/)
    assert.match(
      uploadDenied(none, { ...booking, advertiserId: null }, now) ?? '',
      /Нет доступа/,
    )
  })

  it('сотрудник — и после времени выхода, но не после факта «вышла»', () => {
    const now = at('19:00:00')
    assert.equal(uploadDenied(staff, booking, now), null)
    assert.equal(
      uploadDenied(staff, { ...booking, outcome: 'missed' }, now),
      null,
    )
    assert.match(
      uploadDenied(staff, { ...booking, outcome: 'published' }, now) ?? '',
      /уже вышла/,
    )
  })
})
