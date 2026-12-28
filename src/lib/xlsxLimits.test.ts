import assert from 'node:assert/strict'
import { it } from 'node:test'
import { deflateRawSync } from 'node:zlib'
import writeExcelFile from 'write-excel-file/node'
import { checkXlsx } from './xlsxLimits'

/** Архив из одного файла; `promised` — размер, который назван в оглавлении. */
function zip(content: string | Buffer, promised?: number) {
  const raw = Buffer.from(content)
  const body = deflateRawSync(raw)
  const name = Buffer.from('xl/worksheets/sheet1.xml')
  const local = Buffer.alloc(30)
  local.writeUInt32LE(0x04034b50, 0)
  local.writeUInt16LE(name.length, 26)
  const entry = Buffer.alloc(46)
  entry.writeUInt32LE(0x02014b50, 0)
  entry.writeUInt16LE(8, 10)
  entry.writeUInt32LE(body.length, 20)
  entry.writeUInt32LE(promised ?? raw.length, 24)
  entry.writeUInt16LE(name.length, 28)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(1, 8)
  end.writeUInt32LE(30 + name.length + body.length, 16)
  return Buffer.concat([local, name, body, entry, name, end])
}

const sheet = (rows: string) =>
  zip(`<worksheet><sheetData>${rows}</sheetData></worksheet>`)

it('обычная выписка проходит', async () => {
  const row = Array.from({ length: 8 }, (_, i) => ({ value: `ячейка ${i}` }))
  const file = await writeExcelFile(Array(1040).fill(row)).toBuffer()
  assert.equal(checkXlsx(Buffer.from(file)), 'ok')
  assert.equal(checkXlsx(sheet('<row r="5000"><c r="GR5000"/></row>')), 'ok')
})

it('маленький архив с огромным содержимым — нет', () => {
  const bomb = Buffer.alloc(21 * 1024 * 1024, 'a')
  assert.ok(zip(bomb).length < 900 * 1024)
  assert.equal(checkXlsx(zip(bomb)), 'huge')
  // Оглавление врёт в обе стороны.
  assert.equal(checkXlsx(zip(bomb, 10)), 'huge')
  assert.equal(checkXlsx(zip('мало', 0xffffffff)), 'huge')
})

it('ячейка на краю листа — нет, как бы её ни записали', () => {
  for (const xml of [
    '<row r="5001"/>',
    '<c r="A1048576"/>',
    "<c s='1' r = 'XFD1'/>",
    '<c x=">" r="GS1"/>',
    '<dimension ref="A1:C1048576"/>',
    '<x:c r="A&#49;048576"/>',
    '<row r="1e9"/>',
    '<row r="0xFFFFF"/>',
    '<c r="A1e6"/>',
    '<c x:r="A1048576"/>',
    '<c r="A1" x:r="A1048576"/>',
    '<c axmlns:r="A1048576"/>',
    `<c x=' r="A1' r="A1048576"/>`,
    '<row éxmlns:r="1048576"/>',
    '<row xmlns:a:r="1048576"/>',
    '<row\u00a0r="1048576"/>',
    '<row x:y:r="1048576" y:r="1"/>',
    '<c x:y:r="A1048576" y:r="A1"/>',
    '<x:y:row/>',
    '<row\f/>',
    '<row \fr="1048576"/>',
  ]) {
    assert.equal(checkXlsx(sheet(xml)), 'huge', xml)
  }
})

it('строки и ячейки без адреса считает по тегам', () => {
  const cells = (n: number) => `<row>${'<c/>'.repeat(n)}</row>`
  assert.equal(checkXlsx(sheet('<row/>'.repeat(5000))), 'ok')
  assert.equal(checkXlsx(sheet('<row/>'.repeat(5001))), 'huge')
  assert.equal(checkXlsx(sheet('<x:row></x:row>'.repeat(5001))), 'huge')
  assert.equal(checkXlsx(sheet(cells(200) + cells(200))), 'ok')
  assert.equal(checkXlsx(sheet(cells(201))), 'huge')
  assert.equal(checkXlsx(sheet('<à:row/>'.repeat(5001))), 'huge')
  assert.equal(checkXlsx(sheet(`<row>${'<à:c/>'.repeat(201)}</row>`)), 'huge')
  // Счёт столбцов не сбросить ни комментарием, ни незакрытой строкой.
  const part = '<c/>'.repeat(150)
  for (const reset of ['<!--<row>-->', '<![CDATA[</row>]]>', '<row>']) {
    const xml = `<row>${part}${reset}${part}</row>`
    assert.equal(checkXlsx(sheet(xml)), 'huge', reset)
  }
  assert.equal(checkXlsx(sheet('</sheetData><sheetData>')), 'huge')
})

it('обычные комментарии, префиксы и объявления не мешают', () => {
  const xml =
    '<?xml version="1.0"?><!-- банк --><x:worksheet xmlns:x="u" xmlns:r="http://a/b">' +
    '<x:sheetData><x:row r=\'1\'><x:c r="A1" t="inlineStr"><x:is><x:t>r="1e9" &lt;</x:t></x:is></x:c></x:row></x:sheetData>' +
    '</x:worksheet>'
  assert.equal(checkXlsx(zip(xml)), 'ok')
})

it('текст, похожий на адрес, в общих строках не мешает', () => {
  assert.equal(
    checkXlsx(zip('<sst><si><t>договор r="1e9"</t></si></sst>')),
    'ok',
  )
})

it('числа в теме оформления — не адреса', () => {
  const theme = '<a:fillToRect l="50000" t="-80000" r="50000" b="180000"/>'
  assert.equal(checkXlsx(zip(theme)), 'ok')
})

it('не архив и обрезанный архив', () => {
  assert.equal(
    checkXlsx(Buffer.from('просто текст, длиннее оглавления')),
    'broken',
  )
  assert.equal(checkXlsx(Buffer.alloc(0)), 'broken')
  assert.equal(checkXlsx(zip('<c r="A1"/>').subarray(40)), 'broken')
})
