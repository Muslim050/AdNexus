import assert from 'node:assert/strict'
import { it } from 'node:test'
import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime'
import { PathnameContext } from 'next/dist/shared/lib/hooks-client-context.shared-runtime'
import * as React from 'react'
import { createElement, isValidElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ClientsPage } from '@/app/(cabinet)/advertisers/ClientsPage'
import Directory from '@/app/(cabinet)/directory/page'
import Packages from '@/app/(cabinet)/directory/packages/page'
import Finance from '@/app/(cabinet)/orders/finance/page'
import { ConfirmProvider } from '@/components/ui/Confirm'
import { ToastProvider } from '@/components/ui/Toast'
import type { AdvertiserKind } from '@/lib/advertisers'
import {
  agency,
  as,
  assign,
  brand,
  day,
  format,
  pack,
  person,
  placed,
  setupStand,
  slot,
} from './db/stand'

/* «Клиенты», «Каталог» и «Финансы», какими их отдаёт сервер разным ролям. */

// .jsx tsx собирает по-старому: им нужен React в глобальной области.
Object.assign(globalThis, { React })

type Person = Awaited<ReturnType<typeof person>>
let manager: Person
let viewer: Person
let finance: Person
let mine: Awaited<ReturnType<typeof brand>>
let foreign: typeof mine
let media: Awaited<ReturnType<typeof agency>>
let post: Awaited<ReturnType<typeof format>>
let bundled: typeof post
let box: Awaited<ReturnType<typeof pack>>
let plan: Awaited<ReturnType<typeof placed>>
setupStand(async () => {
  manager = await person('manager')
  viewer = await person('viewer')
  finance = await person('finance')
  mine = await brand()
  await assign(mine, manager)
  foreign = await brand()
  // Первый менеджер стенда ведёт всех, пока не назначат другого.
  await assign(foreign, await person('manager'))
  media = await agency()
  post = await format()
  bundled = await format({ packageOnly: true })
  box = await pack([post, bundled])
  plan = await placed(mine, manager, [slot(post, day(0))])
})

/** Ждёт серверные компоненты внутри; остальное рисует React. */
async function resolved(node: ReactNode): Promise<ReactNode> {
  if (Array.isArray(node)) return Promise.all(node.map(resolved))
  if (!isValidElement<{ children?: ReactNode }>(node)) return node
  const { type, props } = node
  if (typeof type === 'function' && type.constructor.name === 'AsyncFunction') {
    return resolved(await (type as (p: object) => Promise<ReactNode>)(props))
  }
  if (props.children === undefined) return node
  const children = await resolved(props.children)
  return createElement(type as string, { ...props, key: node.key }, children)
}

const html = (who: Person, page: () => ReactNode) =>
  as(who, async () =>
    renderToStaticMarkup(
      createElement(
        PathnameContext.Provider,
        { value: '/' },
        createElement(
          AppRouterContext.Provider,
          { value: {} as never },
          createElement(
            ToastProvider,
            null,
            createElement(ConfirmProvider, null, await resolved(page())),
          ),
        ),
      ),
    ),
  )
const text = (page: string) =>
  page.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ')
const clients = (who: Person, kind: AdvertiserKind = 'brand') =>
  html(who, () => ClientsPage({ kind }))
const search = {
  params: Promise.resolve({}),
  searchParams: Promise.resolve({}),
}

it('«Заказ» — тем, кто оформляет заказы, и только своим клиентам', async () => {
  const page = await clients(manager)
  assert.ok(page.includes(`/orders/new?client=${mine.id}`))
  assert.ok(!page.includes(`client=${foreign.id}`))
  assert.ok(page.includes(mine.contract.number))
  // Номер чужого договора менеджеру не показываем.
  assert.ok(!page.includes(foreign.contract.number))
  assert.match(text(page), /Договоров: 1/)

  const seen = await clients(viewer)
  assert.ok(seen.includes(foreign.contract.number))
  assert.match(text(seen), /Действует/)
  assert.ok(!seen.includes('/orders/new'))
})

it('у агентства — его договор', async () => {
  const page = await clients(viewer, 'agency')
  assert.match(text(page), /Клиенты и агентства/)
  assert.ok(page.includes(media.contract.number))
})

it('«Выбрать» — тому, что можно заказать, и тем, кто заказывает', async () => {
  const formats = () => Directory(search as never)
  const page = await html(manager, formats)
  const link = (kind: string, id: string) =>
    `/orders/new?product=${encodeURIComponent(`${kind}:${id}`)}`
  assert.ok(page.includes(link('format', post.id)))
  assert.ok(!page.includes(link('format', bundled.id)))
  assert.ok((await html(manager, Packages)).includes(link('package', box.id)))
  for (const open of [formats, Packages]) {
    const seen = await html(viewer, open)
    assert.match(text(seen), /Каталог и цены/)
    assert.ok(!seen.includes('/orders/new'))
  }
})

it('«Финансы»: заказы со ссылкой, затраты — по праву', async () => {
  const open = () => Finance(search as never)
  const page = await html(finance, open)
  assert.ok(page.includes(`/orders/plans/${plan.order.id}`))
  assert.match(text(page), /Взаиморасчёты.*Не оплачен.*По договорам/)
  assert.match(text(page), /Фактические прямые затраты/)

  const buyer = await person('advertiser', foreign.id)
  for (const [who, count] of [
    [manager, 1],
    [buyer, 0],
  ] as const) {
    const seen = text(await html(who, open))
    assert.doesNotMatch(seen, /затраты/)
    assert.match(seen, new RegExp(`Заказов ${count} `))
  }
})
