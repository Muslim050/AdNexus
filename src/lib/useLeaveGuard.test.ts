import assert from 'node:assert/strict'
import { it } from 'node:test'
import { leaveAnswer, leavingLink } from './useLeaveGuard'

const here = {
  origin: 'https://a.uz',
  pathname: '/orders/new',
  search: '?client=1',
}
const click = (
  href: string,
  {
    target = '',
    download = false,
    ...event
  }: Partial<Omit<MouseEvent, 'target'>> & {
    target?: string
    download?: boolean
  } = {},
) => {
  const { origin, pathname, search, hash } = new URL(href, here.origin)
  const link = {
    origin,
    pathname,
    search,
    hash,
    target,
    hasAttribute: () => download,
  }
  return leavingLink(
    {
      defaultPrevented: false,
      button: 0,
      metaKey: false,
      ctrlKey: false,
      shiftKey: false,
      altKey: false,
      ...event,
      target: { closest: () => link } as unknown as Element,
    },
    here,
  )
}

it('внутренняя ссылка уводит со страницы, и её параметры сохраняются', () => {
  assert.equal(click('/orders/plans?page=2#x'), '/orders/plans?page=2#x')
  assert.equal(click('/orders/new'), '/orders/new')
})

it('новая вкладка, скачивание, чужой сайт и эта же страница — не уход', () => {
  for (const [href, how] of [
    ['/orders', { metaKey: true }],
    ['/orders', { ctrlKey: true }],
    ['/orders', { shiftKey: true }],
    ['/orders', { button: 1 }],
    ['/orders', { defaultPrevented: true }],
    ['/orders', { target: '_blank' }],
    ['/orders', { download: true }],
    ['https://b.uz/orders', {}],
    ['/orders/new?client=1#main', {}],
  ] as const) {
    assert.equal(click(href, how), null, `${href} ${JSON.stringify(how)}`)
  }
})

it('клик мимо ссылок ничего не спрашивает', () => {
  const target = { closest: () => null } as unknown as Element
  const plain = {
    defaultPrevented: false,
    button: 0,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
  }
  assert.equal(leavingLink({ ...plain, target }, here), null)
  assert.equal(leavingLink({ ...plain, target: null }, here), null)
})

it('не спрашивали — остаётся; спросили — как ответит', async () => {
  const answer = leaveAnswer()
  assert.equal(await answer.staying(), true)
  for (const leaving of [false, true]) {
    let reply!: (leaving: boolean) => void
    answer.ask(new Promise((resolve) => (reply = resolve)))
    let known: boolean | undefined
    const waiting = answer.staying().then((stays) => (known = stays))
    await new Promise((resolve) => setTimeout(resolve, 5))
    assert.equal(known, undefined)
    reply(leaving)
    await waiting
    assert.equal(known, !leaving)
  }
})
