import assert from 'node:assert/strict'
import { it } from 'node:test'
import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime'
import * as React from 'react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  NewOrderPage,
  type NewOrderProps,
} from '@/components/orders/NewOrderPage'
import { OrderChecks } from '@/components/orders/OrderSummary'
import type { CheckState } from '@/components/orders/slotWatch'
import { ConfirmProvider } from '@/components/ui/Confirm'
import { ToastProvider } from '@/components/ui/Toast'
import { advertiserOptions } from '@/lib/data/advertisers'
import { managerOptions } from '@/lib/data/bookings'
import { contractOptions } from '@/lib/data/contracts'
import { orderCatalog } from '@/lib/data/orderCatalog'
import { agency, as, brand, format, person, setupStand } from './db/stand'

/* Страница «Новый заказ», какой её отдаёт сервер. */

// .jsx tsx собирает по-старому: им нужен React в глобальной области.
Object.assign(globalThis, { React })

let manager: Awaited<ReturnType<typeof person>>
let client: Awaited<ReturnType<typeof brand>>
let media: Awaited<ReturnType<typeof agency>>
let post: Awaited<ReturnType<typeof format>>
setupStand(async () => {
  manager = await person('manager')
  client = await brand()
  media = await agency()
  post = await format()
})

async function html(asked: Partial<NewOrderProps>) {
  const props = await as(manager, async () => ({
    catalog: await orderCatalog(),
    managers: await managerOptions(),
    advertisers: await advertiserOptions(),
    contracts: await contractOptions(),
    currentUserId: manager.id,
    client: '',
    product: '',
    offer: null,
    offerRefusal: '',
    ...asked,
  }))
  const router = {} as NonNullable<React.ContextType<typeof AppRouterContext>>
  return renderToStaticMarkup(
    createElement(
      AppRouterContext.Provider,
      { value: router },
      createElement(
        ToastProvider,
        null,
        createElement(
          ConfirmProvider,
          null,
          createElement(NewOrderPage, props),
        ),
      ),
    ),
  )
}
const hidden = (page: string, name: string) =>
  page
    .match(/<input[^>]*>/g)
    ?.find((tag) => tag.includes(`name="${name}"`))
    ?.match(/value="([^"]*)"/)?.[1]
const text = (page: string) =>
  page.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ')

it('клиент и продукт из адреса стоят в полях', async () => {
  const page = await html({ client: client.id, product: `format:${post.id}` })
  assert.equal(hidden(page, 'advertiserId'), client.id)
  assert.equal(hidden(page, 'contractId'), client.contract.id)
  assert.match(hidden(page, 'positions') ?? '', new RegExp(post.id))
  assert.match(
    text(page),
    /1\. Клиент и продукт .*2\. График обязательств .*3\. Проверка и цена/,
  )
})

it('агентство бренд не подставляет: поле пустое, причина на странице', async () => {
  const page = await html({
    client: media.id,
    product: 'format:нет',
    offerRefusal: 'КП из ссылки не найдено',
  })
  assert.equal(hidden(page, 'advertiserId') ?? '', '')
  assert.match(text(page), /агентство\. Выберите бренд/)
  assert.match(text(page), /Продукт из ссылки не найден/)
  assert.match(text(page), /КП из ссылки не найдено/)
})

it('у каждой открытой формы свой ключ', async () => {
  const [a, b] = [await html({}), await html({})]
  assert.ok(hidden(a, 'requestKey'))
  assert.notEqual(hidden(a, 'requestKey'), hidden(b, 'requestKey'))
})

it('сбой проверки не выглядит как «свободно»', () => {
  const seen = (check: CheckState, blocked: string[] = [], waiting = 0) =>
    text(
      renderToStaticMarkup(
        createElement(OrderChecks, {
          check,
          blocked,
          soft: [],
          waiting,
          onRetry: () => {},
        }),
      ),
    )
  const done = { status: 'done', blocked: {}, over: {} } as const
  assert.match(seen(done), /места свободны/)
  assert.match(seen(done, [], 3), /Осталось назначить дат и сроков: 3/)
  assert.match(seen({ status: 'failed' }), /Не удалось проверить.*Повторить/)
  for (const check of [
    { status: 'failed' },
    { status: 'checking' },
    { status: 'idle' },
  ] as const) {
    assert.doesNotMatch(seen(check), /места свободны\./, check.status)
  }
  assert.doesNotMatch(seen(done, ['Занято']), /места свободны/)
})
