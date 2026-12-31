import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, it, mock } from 'node:test'
import { askServer, slotWatch, type CheckState } from './slotWatch'

const done = (blocked: Record<string, string> = {}): CheckState => ({
  status: 'done',
  blocked,
  over: {},
})

/** Сервер, которому отвечаем сами: по порядку, не по порядку или никак. */
function manual() {
  const asked: {
    body: string
    signal: AbortSignal
    answer: (state: CheckState) => void
    fail: () => void
  }[] = []
  const send = (body: string, signal: AbortSignal) =>
    new Promise<CheckState>((answer, reject) => {
      asked.push({
        body,
        signal,
        answer,
        fail: () => reject(new Error('сеть')),
      })
    })
  return { asked, send }
}

/** Дать выполниться уже завершённым промисам. */
const settle = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve()
}

describe('slotWatch', () => {
  beforeEach(() => mock.timers.enable({ apis: ['setTimeout'] }))
  afterEach(() => mock.timers.reset())

  const pause = (ms: number) => mock.timers.tick(ms)

  it('ждёт паузу во вводе и спрашивает один раз — о последнем наборе', async () => {
    const { asked, send } = manual()
    const watch = slotWatch({ send })
    watch.check('a')
    pause(300)
    watch.check('b')
    pause(300)
    assert.equal(asked.length, 0)
    assert.equal(watch.state().status, 'checking')
    pause(100)
    assert.deepEqual(
      asked.map((a) => a.body),
      ['b'],
    )
    asked[0].answer(done())
    await settle()
    assert.deepEqual(watch.state(), done())
  })

  it('медленный ответ о прежних датах не затирает ответ о новых', async () => {
    const { asked, send } = manual()
    const watch = slotWatch({ send })
    watch.check('старые')
    pause(400)
    watch.check('новые')
    pause(400)
    assert.equal(asked[0].signal.aborted, true)
    asked[1].answer(done({ 'slots.1.time': 'Слот занят' }))
    await settle()
    asked[0].answer(done())
    await settle()
    assert.deepEqual(watch.state(), done({ 'slots.1.time': 'Слот занят' }))
  })

  it('прежний ответ не показывается, пока новый в пути', async () => {
    const { asked, send } = manual()
    const watch = slotWatch({ send })
    watch.check('старые')
    pause(400)
    watch.check('новые')
    asked[0].answer(done())
    await settle()
    assert.equal(watch.state().status, 'checking')
  })

  it('обрыв сети — «не удалось», а «Повторить» спрашивает о том же', async () => {
    const { asked, send } = manual()
    const watch = slotWatch({ send })
    watch.check('a')
    pause(400)
    asked[0].fail()
    await settle()
    assert.equal(watch.state().status, 'failed')
    watch.retry()
    assert.equal(watch.state().status, 'checking')
    pause(0)
    assert.equal(asked[1].body, 'a')
    asked[1].answer(done())
    await settle()
    assert.deepEqual(watch.state(), done())
  })

  it('сервер молчит дольше предела — «не удалось», поздний ответ не нужен', async () => {
    const { asked, send } = manual()
    const watch = slotWatch({ send, limit: 1000 })
    watch.check('a')
    pause(400)
    pause(999)
    await settle()
    assert.equal(watch.state().status, 'checking')
    pause(1)
    await settle()
    assert.equal(watch.state().status, 'failed')
    assert.equal(asked[0].signal.aborted, true)
    asked[0].answer(done())
    await settle()
    assert.equal(watch.state().status, 'failed')
  })

  it('ушли со страницы — запрос отменён, вернулись — спрашивает заново', async () => {
    const { asked, send } = manual()
    const watch = slotWatch({ send })
    watch.check('a')
    pause(400)
    watch.stop()
    assert.equal(asked[0].signal.aborted, true)
    asked[0].answer(done())
    await settle()
    assert.notEqual(watch.state().status, 'done')
    watch.check('a')
    pause(400)
    assert.equal(asked.length, 2)
  })

  it('дат не осталось — ответ о них не держится', async () => {
    const { asked, send } = manual()
    const watch = slotWatch({ send })
    let calls = 0
    watch.subscribe(() => calls++)
    watch.check('a')
    pause(400)
    asked[0].answer(done({ 'slots.1.time': 'Слот занят' }))
    await settle()
    watch.check('')
    assert.deepEqual(watch.state(), { status: 'idle' })
    assert.equal(calls, 3)
    pause(1000)
    assert.equal(asked.length, 1)
  })
})

describe('askServer', () => {
  const answered = async (response: Response) => {
    mock.method(globalThis, 'fetch', async () => response)
    try {
      return await askServer('[]', new AbortController().signal)
    } catch {
      // Так же решает и `slotWatch`: исключение — сбой проверки.
      return { status: 'failed' }
    } finally {
      mock.restoreAll()
    }
  }

  it('принимает только ответ ожидаемого вида', async () => {
    assert.deepEqual(
      await answered(Response.json({ blocked: { a: 'занято' }, over: {} })),
      { status: 'done', blocked: { a: 'занято' }, over: {} },
    )
  })

  for (const [name, response] of [
    ['401', () => Response.json({ error: 'Нужен вход' }, { status: 401 })],
    ['500', () => new Response('', { status: 500 })],
    [
      '500 с телом успеха',
      () => Response.json({ blocked: {}, over: {} }, { status: 500 }),
    ],
    ['200 со страницей входа', () => new Response('<!doctype html>')],
    ['200 с ошибкой внутри', () => Response.json({ error: 'сбой' })],
    ['200 с null', () => Response.json(null)],
    ['200 без over', () => Response.json({ blocked: {} })],
    ['200 со списком', () => Response.json({ blocked: [], over: [] })],
  ] as const) {
    it(`${name} — не «свободно»`, async () => {
      assert.deepEqual(await answered(response()), { status: 'failed' })
    })
  }
})
