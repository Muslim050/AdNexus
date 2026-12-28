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

/** Оглавление ищем там же и так же, как распаковщик: с конца файла. */
function endOfZip(data: Buffer) {
  for (let at = data.length - 22; at >= 0; at--) {
    if (data.length - at > 65558) return -1
    if (data.readUInt32LE(at) === END) return at
  }
  return -1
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
  return value.split(':').every((cell) => {
    const found = /^([A-Z]{0,3})(\d{0,7})$/.exec(cell)
    return (
      !!found && Number(found[2]) <= MAX_ROW && column(found[1]) <= MAX_COLUMN
    )
  })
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
    for (const [, key, quoted] of attributes.matchAll(ATTRIBUTES)) {
      // «xmlns:r» — объявление, оно есть в каждом файле.
      if (key.startsWith('xmlns:')) continue
      if (!['r', 'ref'].includes(plainName(key))) continue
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
    // Архив больше 4 ГБ в сотнях килобайт не бывает.
    if (end >= 20 && data.readUInt32LE(end - 20) === ZIP64) return 'huge'
    let at = data.readUInt32LE(end + 16)
    let left = MAX_UNPACKED
    for (let i = data.readUInt16LE(end + 8); i > 0; i--) {
      if (data.readUInt32LE(at) !== ENTRY) return 'broken'
      const method = data.readUInt16LE(at + 10)
      const packed = data.readUInt32LE(at + 20)
      const promised = data.readUInt32LE(at + 24)
      const local = data.readUInt32LE(at + 42)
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
