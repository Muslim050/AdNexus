import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { eq, inArray } from 'drizzle-orm'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { getDb } from '@/db'
import { documents, orderServices, orders, seller } from '@/db/schema'
import {
  issueDocument,
  saveSeller,
  signDocument,
  unsignDocument,
  voidDocument,
} from '@/app/actions/documents'
import { cancelOrder } from '@/app/actions/orders'
import { DocumentPage } from '@/components/documents/DocumentPage'
import { documentsOf, openedDocument } from '@/lib/data/documents'
import type { AttachedFile } from '@/lib/files'
import type { Role } from '@/lib/roles'
import { openFile } from './db/market'
import {
  as,
  assign,
  brand,
  changesNothing,
  day,
  during,
  file,
  forbidden,
  formData,
  format,
  pack,
  pay,
  person,
  placed,
  publish,
  service,
  setupStand,
  slot,
  succeeded,
} from './db/stand'
import { deleted } from './stubs/blob'

/* Счёт, акт и спецификация: снимок, номера, версии, скан и доступ. */

type Person = Awaited<ReturnType<typeof person>>
const staff = {} as Record<Role, Person>
let other: Person
const DETAILS = {
  legalName: 'ООО «Продавец»',
  requisites: 'ИНН 000000000',
  signer: 'Директор',
  vatNote: 'НДС не взимается',
}
setupStand(async () => {
  for (const role of [
    'admin',
    'director',
    'manager',
    'finance',
    'editor',
    'viewer',
  ] as const) {
    staff[role] = await person(role)
  }
  other = await person('manager')
  await getDb()
    .insert(seller)
    .values({ ...DETAILS, updatedBy: 'тест' })
})

/** Заказ клиента этого менеджера: две публикации по 500 000 и услуга за 200 000. */
async function deal() {
  const client = await brand()
  await assign(client, staff.manager)
  const plan = await placed(client, staff.admin, [
    slot(await format(), day(0)),
    slot(await format(), day(1)),
    service(await format({ kind: 'service' })),
  ])
  return { client, plan }
}
const form = (
  orderId: string,
  kind: string,
  more: Record<string, string> = {},
) =>
  formData({
    requestKey: crypto.randomUUID(),
    orderId,
    kind,
    replaces: '',
    toPay: '1 200 000',
    until: '',
    note: '',
    ...more,
  })
const issue = (
  who: Person,
  orderId: string,
  kind: string,
  more?: Record<string, string>,
) => as(who, () => issueDocument({}, form(orderId, kind, more)))
const listed = (orderId: string, who = staff.manager) =>
  as(who, () => documentsOf({ orderId }))
/** Выдать и вернуть строку списка. */
async function issued(
  orderId: string,
  kind: string,
  more?: Record<string, string>,
) {
  succeeded(await issue(staff.manager, orderId, kind, more))
  return (await listed(orderId))[0]
}
const dataOf = async (id: string) => {
  const [row] = await getDb()
    .select()
    .from(documents)
    .where(eq(documents.id, id))
  return row.data
}
const open = (href: string) => {
  const [, , id, key] = href.split('/')
  return openedDocument(id, key)
}
const scan = (): AttachedFile => ({
  ...file(),
  name: 'скан.pdf',
  pathname: `documents/scan-${crypto.randomUUID()}.pdf`,
})
const sign = (id: string, attached = scan()) =>
  as(staff.manager, () =>
    signDocument({}, formData({ id, file: JSON.stringify(attached) })),
  )

describe('кто выдаёт и видит', () => {
  it('менеджер — по своему клиенту, директор и финансы — по любому', async () => {
    const { plan } = await deal()
    for (const role of ['manager', 'director', 'finance', 'admin'] as const) {
      succeeded(await issue(staff[role], plan.id, 'spec'))
    }
    const refused = await changesNothing(() => issue(other, plan.id, 'spec'))
    assert.match(refused.error ?? '', /клиент/i)
    assert.deepEqual(await listed(plan.id, other), [])
    assert.equal((await listed(plan.id, staff.viewer)).length, 4)
    for (const role of ['editor', 'viewer'] as const) {
      await forbidden(staff[role], () =>
        issueDocument({}, form(plan.id, 'spec')),
      )
    }
    await forbidden(staff.editor, () => documentsOf({ orderId: plan.id }))
  })

  it('чужой документ не аннулировать, не подписать, скан не снять', async () => {
    const { plan } = await deal()
    const doc = await issued(plan.id, 'invoice')
    const tries = [
      () => voidDocument(doc.id),
      () => unsignDocument(doc.id),
      () =>
        signDocument(
          {},
          formData({ id: doc.id, file: JSON.stringify(scan()) }),
        ),
    ]
    for (const act of tries) {
      const { error } = await changesNothing(() => as(other, act))
      assert.match(error ?? '', /клиент/i)
      await forbidden(staff.viewer, act)
    }
  })

  it('скан видят те, кому виден документ', async () => {
    const { plan, client } = await deal()
    const attached = scan()
    succeeded(await sign((await issued(plan.id, 'spec')).id, attached))
    const status = (who: Person) => openFile(who, attached.pathname)
    for (const role of ['manager', 'finance', 'viewer'] as const) {
      assert.notEqual(await status(staff[role]), 403, role)
    }
    for (const who of [other, staff.editor, client.user]) {
      assert.equal(await status(who), 403)
    }
  })
})

describe('снимок, номер и версия', () => {
  it('реквизиты и заказ поменялись — выданное прежнее', async () => {
    const { plan } = await deal()
    const doc = await issued(plan.id, 'invoice', { toPay: '500 000' })
    const was = await dataOf(doc.id)
    assert.equal(was.total, 1_200_000)
    assert.equal(was.toPay, 500_000)
    assert.equal(was.seller.name, DETAILS.legalName)
    const save = (legalName: string) =>
      as(staff.finance, () =>
        saveSeller({}, formData({ ...DETAILS, legalName })),
      )
    succeeded(await save('Другое'))
    await getDb()
      .update(orders)
      .set({ campaignName: 'Лето' })
      .where(eq(orders.id, plan.id))
    assert.deepEqual(await dataOf(doc.id), was)
    const next = await issued(plan.id, 'invoice', { replaces: doc.id })
    assert.deepEqual([next.number, next.version], [doc.number, 2])
    const now = await dataOf(next.id)
    assert.deepEqual([now.seller.name, now.campaign], ['Другое', 'Лето'])
    assert.deepEqual(
      (await listed(plan.id)).map((d) => d.state),
      ['draft', 'old'],
    )
    succeeded(await save(DETAILS.legalName))
  })

  it('новая версия — только от последней действующей', async () => {
    const { plan } = await deal()
    const first = await issued(plan.id, 'spec')
    const second = await issued(plan.id, 'spec', { replaces: first.id })
    const again = (id: string, kind = 'spec') =>
      changesNothing(() =>
        issue(staff.manager, plan.id, kind, { replaces: id }),
      )
    assert.ok((await again(first.id)).error)
    // Вид и заказ у версии прежние.
    const alien = await issued((await deal()).plan.id, 'spec')
    assert.ok((await again(alien.id)).error)
    succeeded(await as(staff.manager, () => voidDocument(second.id)))
    assert.ok((await again(second.id)).error)
    // Последнюю аннулировали — прежняя не ожила.
    assert.deepEqual(
      (await listed(plan.id))
        .filter((d) => d.kind === 'spec')
        .map((d) => [d.state, d.linkLive]),
      [
        ['void', false],
        ['old', false],
      ],
    )
    // И клиенту по старой ссылке не открывается.
    assert.equal(await open(first.href), null)
    assert.equal(
      (await as(staff.manager, () => open(first.href)))?.state,
      'old',
    )
  })

  it('счёт не станет версией спецификации с тем же номером', async () => {
    const { plan } = await deal()
    const spec = await issued(plan.id, 'spec')
    const bill = await issued(plan.id, 'invoice')
    await getDb()
      .update(documents)
      .set({ number: 9000 })
      .where(inArray(documents.id, [spec.id, bill.id]))
    const refused = await changesNothing(() =>
      issue(staff.manager, plan.id, 'spec', { replaces: bill.id }),
    )
    assert.match(refused.error ?? '', /не найден/)
  })

  it('две новые версии сразу: проходит одна', async () => {
    const { plan } = await deal()
    const base = await issued(plan.id, 'spec')
    const made = await during(
      (tx) => tx.query(`select pg_advisory_xact_lock(hashtext('documents'))`),
      () =>
        Promise.all(
          [staff.manager, staff.finance].map((who) =>
            issue(who, plan.id, 'spec', { replaces: base.id }),
          ),
        ),
      2,
    )
    assert.deepEqual(made.map((r) => !!r.ok).sort(), [false, true])
    assert.match(made.find((r) => !r.ok)?.error ?? '', /изменились/)
    assert.equal((await listed(plan.id)).length, 2)
  })

  it('двое сразу получают разные номера, повтор — тот же документ', async () => {
    const { plan } = await deal()
    const made = await during(
      (tx) => tx.query(`select pg_advisory_xact_lock(hashtext('documents'))`),
      () =>
        Promise.all([
          issue(staff.manager, plan.id, 'spec'),
          issue(staff.finance, plan.id, 'spec'),
        ]),
      2,
    )
    made.forEach(succeeded)
    const numbers = (await listed(plan.id)).map((d) => d.number)
    assert.equal(new Set(numbers).size, 2)

    const same = form(plan.id, 'invoice')
    const twice = await during(
      (tx) => tx.query(`select pg_advisory_xact_lock(hashtext('documents'))`),
      () =>
        Promise.all(
          [1, 2].map(() => as(staff.manager, () => issueDocument({}, same))),
        ),
      2,
    )
    twice.forEach(succeeded)
    succeeded(await as(staff.manager, () => issueDocument({}, same)))
    assert.equal((await listed(plan.id)).length, 3)
  })

  it('отказы: сумма, вид, дата, нет реквизитов', async () => {
    const { plan } = await deal()
    const refused = async (kind: string, more: Record<string, string> = {}) =>
      changesNothing(() => issue(staff.manager, plan.id, kind, more))
    for (const toPay of ['', '0', 'abc', '1 200 000,01']) {
      assert.ok((await refused('invoice', { toPay })).errors?.toPay, toPay)
    }
    assert.ok((await refused('offer')).errors?.kind)
    assert.ok((await refused('act', { until: '2026-02-31' })).errors?.until)
    assert.ok((await refused('spec', { requestKey: 'x' })).error)
    await getDb().delete(seller)
    assert.match((await refused('spec')).error ?? '', /реквизиты продавца/)
    succeeded(await as(staff.director, () => saveSeller({}, formData(DETAILS))))
    await forbidden(staff.manager, () => saveSeller({}, formData(DETAILS)))
    const empty = await changesNothing(() =>
      as(staff.admin, () => saveSeller({}, formData({ legalName: ' ' }))),
    )
    assert.deepEqual(Object.keys(empty.errors ?? {}), [
      'legalName',
      'requisites',
    ])
  })
})

describe('акт', () => {
  it('закрывает сделанное, и каждую строку — один раз', async () => {
    const { plan } = await deal()
    const act = (more?: Record<string, string>) =>
      issue(staff.manager, plan.id, 'act', more)
    const nothing = await changesNothing(() => act())
    assert.match(nothing.error ?? '', /нечего/)

    await publish(plan.slots[0].id)
    const first = await issued(plan.id, 'act')
    assert.deepEqual(
      (await dataOf(first.id)).rows.map((r) => r.key),
      [plan.slots[0].id],
    )
    assert.ok((await changesNothing(() => act())).error)

    await publish(plan.slots[1].id)
    await getDb()
      .update(orderServices)
      .set({ doneAt: new Date(), doneBy: 'тест' })
      .where(eq(orderServices.id, plan.services[0].id))
    const second = await issued(plan.id, 'act')
    assert.notEqual(second.number, first.number)
    assert.equal((await dataOf(second.id)).total, 700_000)

    // Новая версия первого акта чужих строк не забирает, а свои сохраняет.
    const again = await issued(plan.id, 'act', { replaces: first.id })
    assert.equal((await dataOf(again.id)).total, 500_000)

    // Аннулировали — строки можно закрыть новым актом.
    succeeded(await as(staff.manager, () => voidDocument(second.id)))
    const third = await issued(plan.id, 'act')
    assert.equal((await dataOf(third.id)).total, 700_000)
  })

  it('готова только услуга из пакета — акта на 0 не будет', async () => {
    const client = await brand()
    await assign(client, staff.manager)
    const [post, work] = [await format(), await format({ kind: 'service' })]
    const bundle = await pack([post, work])
    const plan = await placed(client, staff.admin, [
      {
        id: bundle.id,
        kind: 'package',
        slots: [{ formatId: post.id, date: day(0) }],
        services: [{ formatId: work.id, due: day(1) }],
        amount: 3_000_000,
      },
    ])
    await getDb()
      .update(orderServices)
      .set({ doneAt: new Date(), doneBy: 'тест' })
      .where(eq(orderServices.id, plan.services[0].id))
    const early = await changesNothing(() =>
      issue(staff.manager, plan.id, 'act'),
    )
    assert.match(early.error ?? '', /Сумма акта — 0/)
    await publish(plan.slots[0].id)
    const doc = await issued(plan.id, 'act')
    const { rows, total } = await dataOf(doc.id)
    assert.deepEqual([rows.length, total], [2, 3_000_000])
  })

  it('два акта сразу одну публикацию не закроют', async () => {
    const { plan } = await deal()
    await publish(plan.slots[0].id)
    const results = await during(
      (tx) => tx.query(`select pg_advisory_xact_lock(hashtext('documents'))`),
      () =>
        Promise.all([
          issue(staff.manager, plan.id, 'act'),
          issue(staff.finance, plan.id, 'act'),
        ]),
      2,
    )
    assert.equal(results.filter((r) => r.ok).length, 1)
    assert.equal(results.filter((r) => r.error).length, 1)
    assert.equal((await listed(plan.id)).length, 1)
  })
})

describe('скан и аннулирование', () => {
  it('скан делает проект подписанным; подписанный не аннулировать', async () => {
    const { plan } = await deal()
    const doc = await issued(plan.id, 'spec')
    const attached = scan()
    assert.ok((await sign(doc.id, file())).errors?.file, 'чужая папка')
    succeeded(await sign(doc.id, attached))
    // Повтор после потерянного ответа — не ошибка, другой скан — отказ.
    succeeded(await sign(doc.id, attached))
    assert.ok((await changesNothing(() => sign(doc.id))).error)
    assert.equal((await listed(plan.id))[0].state, 'signed')
    const refuse = await changesNothing(() =>
      as(staff.manager, () => voidDocument(doc.id)),
    )
    assert.ok(refuse.error)

    // Тот же файл к другому документу не приложить: его стёрли бы дважды.
    const twin = await issued(plan.id, 'spec')
    const taken = await changesNothing(() => sign(twin.id, attached))
    assert.match(taken.error ?? '', /уже приложен к другому/)

    succeeded(await as(staff.manager, () => unsignDocument(doc.id)))
    assert.deepEqual(deleted, [attached.pathname])
    const gone = await changesNothing2(() =>
      as(staff.manager, () => unsignDocument(doc.id)),
    )
    assert.ok(gone.error)
    succeeded(await as(staff.manager, () => voidDocument(doc.id)))
    assert.ok((await sign(doc.id)).error)
  })

  it('подписанный не заменить, а к заменённому скан не приложить', async () => {
    const { plan } = await deal()
    const first = await issued(plan.id, 'spec')
    const replace = (id: string) =>
      issue(staff.manager, plan.id, 'spec', { replaces: id })
    succeeded(await sign(first.id))
    const refused = await changesNothing(() => replace(first.id))
    assert.match(refused.error ?? '', /подписан/)

    succeeded(await as(staff.manager, () => unsignDocument(first.id)))
    succeeded(await replace(first.id))
    assert.ok((await changesNothing2(() => sign(first.id))).error)

    // Скан приложили, пока новая версия ждала очереди.
    const [last] = await listed(plan.id)
    const late = await during(
      async (tx) => {
        await tx.query(`select pg_advisory_xact_lock(hashtext('documents'))`)
        await tx.query(
          `update documents set file = $1::jsonb, signed_by = 'тест' where id = $2`,
          [JSON.stringify(scan()), last.id],
        )
      },
      () => replace(last.id),
      1,
    )
    assert.match(late.error ?? '', /изменились/)
    assert.equal((await listed(plan.id)).length, 2)
  })

  it('заказ отменили — документ остался у договора', async () => {
    const { plan, client } = await deal()
    const doc = await issued(plan.id, 'invoice')
    succeeded(await as(staff.manager, () => cancelOrder(plan.id, plan.seen)))
    const left = await as(staff.manager, () =>
      documentsOf({ contractId: client.contract.id }),
    )
    assert.deepEqual(
      left.map((d) => [d.id, d.orderId]),
      [[doc.id, null]],
    )
  })
})

/** Как `changesNothing`, но файл уже стёрли раньше в этом же тесте. */
async function changesNothing2<T>(act: () => Promise<T>) {
  deleted.length = 0
  return changesNothing(act)
}

describe('ссылка клиента', () => {
  it('без входа — пока действует; потом только сотруднику', async () => {
    const { plan } = await deal()
    const doc = await issued(plan.id, 'invoice')
    assert.equal((await open(doc.href))?.title, doc.title)
    assert.equal(await open(doc.href.slice(0, -1) + '!'), null)
    assert.equal(
      await open(doc.href.replace(doc.id, crypto.randomUUID())),
      null,
    )

    const later = async () => ({
      guest: await open(doc.href),
      other: await as(other, () => open(doc.href)),
      editor: await as(staff.editor, () => open(doc.href)),
      own: (await as(staff.manager, () => open(doc.href)))?.state,
      finance: (await as(staff.finance, () => open(doc.href)))?.state,
    })
    const closed = { guest: null, other: null, editor: null }
    await getDb()
      .update(documents)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(documents.id, doc.id))
    assert.deepEqual(await later(), {
      ...closed,
      own: 'draft',
      finance: 'draft',
    })
    assert.equal((await listed(plan.id))[0].linkLive, false)
    await getDb()
      .update(documents)
      .set({ expiresAt: new Date(Date.now() + 86_400_000) })
      .where(eq(documents.id, doc.id))
    succeeded(await as(staff.manager, () => voidDocument(doc.id)))
    assert.deepEqual(await later(), { ...closed, own: 'void', finance: 'void' })
  })

  it('оплаченное в счёт не мешает: сумму пишет сотрудник', async () => {
    const { plan } = await deal()
    await pay(plan.slots[0].id, '500000')
    const doc = await issued(plan.id, 'invoice', { toPay: '700 000' })
    assert.equal(doc.toPay, '700000')
  })
})

it('бланк: дата по Ташкенту, строки, итог и пометка проекта', async () => {
  const { plan } = await deal()
  const { id, href, number } = await issued(plan.id, 'invoice', {
    toPay: '700 000',
  })
  await getDb()
    .update(documents)
    .set({
      // В Ташкенте уже 27-е.
      data: { ...(await dataOf(id)), takenAt: '2026-12-26T21:30:00.000Z' },
    })
    .where(eq(documents.id, id))
  const doc = await open(href)
  assert.ok(doc)
  const html = renderToStaticMarkup(createElement(DocumentPage, { doc }))
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
  assert.match(html, new RegExp(`Счёт № ${number} от 27\\.12\\.2026 `))
  assert.match(html, /Это проект документа/)
  assert.match(html, /Итого: 1 200 000 сум/)
  assert.match(html, /К оплате: 700 000 сум/)
  assert.match(html, /НДС не взимается/)
})
