import assert from 'node:assert/strict'
import { it } from 'node:test'
import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime'
import { PathnameContext } from 'next/dist/shared/lib/hooks-client-context.shared-runtime'
import * as React from 'react'
import { createElement, isValidElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import Reports from '@/app/(cabinet)/reports/page'
import Settings from '@/app/(cabinet)/settings/page'
import { ConfirmProvider } from '@/components/ui/Confirm'
import { ToastProvider } from '@/components/ui/Toast'
import {
  as,
  brand,
  day,
  forbidden,
  format,
  person,
  placed,
  setupStand,
  slot,
} from './db/stand'

/* «Отчёты» и «Правила», какими их отдаёт сервер разным ролям. */

// .jsx tsx собирает по-старому: им нужен React в глобальной области.
Object.assign(globalThis, { React })

type Person = Awaited<ReturnType<typeof person>>
let manager: Person
let viewer: Person
setupStand(async () => {
  manager = await person('manager')
  viewer = await person('viewer')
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
const reports = (who: Person, order?: string) =>
  html(who, () =>
    Reports({
      params: Promise.resolve({}),
      searchParams: Promise.resolve(order ? { order } : {}),
    }),
  )

it('заказов нет — пустое состояние, ссылки ниже на месте', async () => {
  const page = await reports(manager)
  assert.match(
    text(page),
    /Клиентские отчёты.*Заказов пока нет.*Новый заказ.*Ссылки для клиентов.*Отчётов пока нет/,
  )
  assert.ok(!page.includes('Печать / PDF'))
  assert.doesNotMatch(text(await reports(viewer)), /Новый заказ/)
})

it('заказ есть — отчёт по нему, суммы скрыты, печать доступна', async () => {
  const own = await brand()
  const plan = await placed(own, manager, [slot(await format(), day(0))])
  const page = await reports(viewer)
  assert.match(text(page), /Печать \/ PDF/)
  assert.match(text(page), /Промежуточный.*Публикации/)
  assert.ok(page.includes(own.name))
  assert.ok(page.includes(`/orders/plans/${plan.id}`))
  assert.match(text(page), /Показывать стоимость/)
  assert.doesNotMatch(text(page), /500\s000|Осталось оплатить/)

  const lost = text(await reports(viewer, crypto.randomUUID()))
  assert.match(lost, /Заказ не найден/)
  assert.doesNotMatch(lost, /Печать \/ PDF/)
})

it('«Правила» — админу и директору, остальных уводит', async () => {
  for (const role of ['admin', 'director'] as const) {
    const page = text(await html(await person(role), Settings))
    assert.match(page, /Asia\/Tashkent.*180 минут.*причиной.*Согласование/)
  }
  await forbidden(manager, () => html(manager, Settings))
})
