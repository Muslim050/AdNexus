import { connect as openSocket, type Socket } from 'node:net'
import { Client, neonConfig } from '@neondatabase/serverless'
import { PG_USER } from './server'

/*
  Приложение ходит в базу драйвером neon-http. Здесь его HTTP-запросы выполняет
  локальный Postgres: сам драйвер, Drizzle и `db.batch` — настоящие, в сеть не
  уходит ничего.
*/

/** Такого хоста не существует: мимо подмены запрос не попал бы никуда. */
const URL = `postgresql://${PG_USER}@stand.invalid/${PG_USER}`

let path = ''

/** Сокет Postgres с лицом WebSocket: Client драйвера умеет только их. */
class SocketAsWebSocket {
  readyState = 1
  binaryType = 'arraybuffer'
  private socket: Socket = openSocket(path)

  addEventListener(type: string, listener: (event: unknown) => void) {
    if (type === 'open') this.socket.on('connect', () => listener({}))
    if (type === 'message') {
      this.socket.on('data', (data) => listener({ data }))
    }
    if (type === 'error') this.socket.on('error', listener)
    if (type === 'close') this.socket.on('close', () => listener({}))
  }

  send(data: Uint8Array) {
    this.socket.write(data)
  }

  close() {
    this.socket.end()
  }
}

/** Отдельное соединение: держать транзакцию открытой, смотреть в базу. */
export async function openClient() {
  const client = new Client(URL)
  client.neonConfig.webSocketConstructor = SocketAsWebSocket
  client.neonConfig.pipelineConnect = false
  await client.connect()
  return client
}

interface Query {
  query: string
  params: unknown[]
}

/** Как отвечает Neon: значения строками, разбирает их драйвер. */
async function run(client: Client, { query, params }: Query) {
  const { fields, rows, command, rowCount } = await client.query({
    text: query,
    values: params,
    rowMode: 'array',
    types: { getTypeParser: () => (value: unknown) => value },
  })
  return { fields, rows, command, rowCount }
}

async function answer(
  _url: string,
  init: { body: string; headers: Record<string, string> },
) {
  if (!path) throw new Error('База не поднята: вызовите setupStand')
  const option = Object.keys(init.headers).find((h) => /^neon-batch/i.test(h))
  if (option) throw new Error(`Стенд не поддерживает ${option}`)

  const body = JSON.parse(init.body) as Query | { queries: Query[] }
  // Своё соединение на запрос: параллельные действия идут параллельно.
  const client = await openClient()
  try {
    if (!('queries' in body)) return Response.json(await run(client, body))
    // Батч — одна транзакция: ошибка или конец соединения отменяют всё.
    await client.query('begin')
    const results = []
    for (const query of body.queries) results.push(await run(client, query))
    await client.query('commit')
    return Response.json({ results })
  } catch (err) {
    const { message } = err as Error
    // С кодом и именем индекса: по ним действия узнают занятый слот.
    return Response.json({ ...(err as object), message }, { status: 400 })
  } finally {
    await client.end()
  }
}

// Сразу при импорте: какой бы адрес ни стоял в оболочке, туда не пойдём.
process.env.DATABASE_URL = URL
neonConfig.fetchFunction = answer

/** Направляет `getDb()` в Postgres за этим сокетом. */
export function connectTo(socket: string) {
  path = socket
}
