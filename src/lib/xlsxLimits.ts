import { inflateRawSync } from 'node:zlib'

/*
  Проверка `.xlsx` до разбора. Файл в сотню килобайт может развернуться в
  гигабайты, а одна ячейка в конце листа — в миллион пустых строк: разбор занял
  бы всю память сервера раньше, чем мы посчитали бы строки.
*/

/** Все части файла вместе после распаковки. */
const MAX_UNPACKED = 20 * 1024 * 1024
/** Самая дальняя ячейка: с запасом на шапку и пустые строки. */
const MAX_ROW = 5000
const MAX_COLUMN = 200

const END = 0x06054b50
const ENTRY = 0x02014b50
const LOCAL = 0x04034b50
const ZIP64 = 0x07064b50
const ZIP64_END = 0x06064b50
/** «Настоящее число — в дополнении ZIP64». */
const ELSEWHERE = 0xffffffff

/** Оглавление ищем там же и так же, как распаковщик: с конца файла. */
function endOfZip(data: Buffer) {
  for (let at = data.length - 22; at >= 0; at--) {
    if (data.length - at > 65558) return -1
    if (data.readUInt32LE(at) === END) return at
  }
  return -1
}

/**
 * Где оглавление и сколько в нём файлов. ZIP64 пишут и в маленьких архивах —
 * читаем его так же, как распаковщик.
 */
function contents(data: Buffer, end: number) {
  if (end >= 20 && data.readUInt32LE(end - 20) === ZIP64) {
    const at = big(data, end - 12)
    if (data.readUInt32LE(at) === ZIP64_END) {
      return { count: data.readUInt32LE(at + 32), at: big(data, at + 48) }
    }
  }
  return { count: data.readUInt16LE(end + 8), at: data.readUInt32LE(end + 16) }
}

const big = (data: Buffer, at: number) => Number(data.readBigUInt64LE(at))

/** Размеры и место файла из записи оглавления. */
function sizes(data: Buffer, entry: number) {
  const own = [24, 20, 42].map((shift) => data.readUInt32LE(entry + shift))
  let at = entry + 46 + data.readUInt16LE(entry + 28)
  const end = at + data.readUInt16LE(entry + 30)
  while (own.includes(ELSEWHERE) && at + 4 < end) {
    if (data.readUInt16LE(at) === 1) {
      // В дополнении — только те числа, которым не хватило места, по порядку.
      let next = at + 4
      for (const [i, value] of own.entries()) {
        if (value !== ELSEWHERE) continue
        own[i] = big(data, next)
        next += 8
      }
      break
    }
    at += 4 + data.readUInt16LE(at + 2)
  }
  const [promised, packed, local] = own
  return { promised, packed, local }
}

const column = (letters: string) =>
  [...letters].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0)

/*
  Лист принимаем, только если он весь из простых тегов, которые любой разборщик
  прочтёт одинаково: угадывать, как библиотека поймёт кривой XML, ненадёжно.
*/
// Двоеточие одно: имена вроде «x:y:r» библиотека обрезает в несколько шагов.
const WORD = `[^\\s<>/="'!?:]+`
const NAME = `${WORD}(?::${WORD})?`
const VALUE = `"[^"<>]*"|'[^'<>]*'`
const TOKEN = new RegExp(
  [
    '[^<]+',
    '<\\?[^<>]*\\?>',
    '<!--[^<>]*-->',
    '<!\\[CDATA\\[[^<>]*\\]\\]>',
    `<(/?)(${NAME})((?:[ \\t\\r\\n]+${NAME}=(?:${VALUE}))*)[ \\t\\r\\n]*(/?)>`,
  ].join('|'),
  'y',
)
const ATTRIBUTES = new RegExp(`(${NAME})=(${VALUE})`, 'g')

/** Имя без префикса — так же, как его обрезает библиотека. */
const plainName = (name: string) => name.slice(name.indexOf(':') + 1)

/** «B12», «12» или «B» в разумных пределах; «1e9» и «&#49;» — нет. */
function nearAddress(value: string) {
  const found = /^([A-Z]{0,3})(\d{0,7})$/.exec(value)
  return (
    !!found && Number(found[2]) <= MAX_ROW && column(found[1]) <= MAX_COLUMN
  )
}

/** Лист, который займёт больше разумного или записан непонятно. */
function hugeSheet(xml: string) {
  // Строки раскладываются только внутри sheetData; в прочих частях — тексты.
  if (!xml.includes('sheetData')) return false
  let tables = 0
  let rows = 0
  let cells = 0
  TOKEN.lastIndex = 0
  while (TOKEN.lastIndex < xml.length) {
    const token = TOKEN.exec(xml)
    if (!token) return true
    const [, closing, name, attributes, empty] = token
    if (!name) continue
    const tag = plainName(name)
    // Строкам и ячейкам без адреса библиотека даёт следующий по порядку.
    if (!closing) {
      if (tag === 'sheetData') tables++
      if (tag === 'row') rows++
      if (tag === 'c') cells++
    }
    // Счёт столбцов она начинает заново, только когда строка закрыта.
    if (tag === 'row' && (closing || empty)) cells = 0
    if (tables > 1 || rows > MAX_ROW || cells > MAX_COLUMN) return true
    // Место в таблице задаёт только «r» у строк и ячеек.
    if (tag !== 'row' && tag !== 'c') continue
    for (const [, key, quoted] of attributes.matchAll(ATTRIBUTES)) {
      if (key.startsWith('xmlns:') || plainName(key) !== 'r') continue
      if (!nearAddress(quoted.slice(1, -1))) return true
    }
  }
  return false
}

/** Развернётся ли файл в разумную таблицу; `broken` — это не целый архив. */
export function checkXlsx(data: Buffer): 'ok' | 'huge' | 'broken' {
  try {
    const end = endOfZip(data)
    if (end < 0) return 'broken'
    let { count, at } = contents(data, end)
    let left = MAX_UNPACKED
    for (; count > 0; count--) {
      if (data.readUInt32LE(at) !== ENTRY) return 'broken'
      const method = data.readUInt16LE(at + 10)
      const { promised, packed, local } = sizes(data, at)
      if (data.readUInt32LE(local) !== LOCAL) return 'broken'
      const start =
        local +
        30 +
        data.readUInt16LE(local + 26) +
        data.readUInt16LE(local + 28)
      const body = data.subarray(start, start + packed)
      if (body.length !== packed || (method !== 0 && method !== 8)) {
        return 'broken'
      }
      // Обещанному размеру не верим, но память распаковщик отведёт по нему.
      if (promised > left) return 'huge'
      const xml = method
        ? inflateRawSync(body, { maxOutputLength: left + 1 })
        : body
      left -= Math.max(xml.length, promised)
      if (left < 0 || hugeSheet(new TextDecoder().decode(xml))) return 'huge'
      at +=
        46 +
        data.readUInt16LE(at + 28) +
        data.readUInt16LE(at + 30) +
        data.readUInt16LE(at + 32)
    }
    return 'ok'
  } catch (err) {
    return (err as { code?: string }).code === 'ERR_BUFFER_TOO_LARGE'
      ? 'huge'
      : 'broken'
  }
}
