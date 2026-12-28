import assert from 'node:assert/strict'
import { it } from 'node:test'
import { deflateRawSync } from 'node:zlib'
import { readSheet } from 'read-excel-file/universal-single-thread'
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

it('фильтр и размер листа до последней строки не мешают', () => {
  const far =
    '<dimension ref="A1:XFD1048576"/><sheetData/><autoFilter ref="A1:F1048576"/>'
  assert.equal(checkXlsx(zip(far)), 'ok')
})

/** Тот же архив, как его пишут с ZIP64: числа — в дополнении и своём конце. */
function zip64(file: Buffer, promised?: number) {
  const end = file.length - 22
  const start = file.readUInt32LE(end + 16)
  const count = file.readUInt16LE(end + 8)
  const parts = [file.subarray(0, start)]
  for (let at = start, i = 0; i < count; i++) {
    const length = 46 + file.readUInt16LE(at + 28)
    assert.equal(file.readUInt32LE(at + 30), 0)
    const entry = Buffer.from(file.subarray(at, at + length))
    const extra = Buffer.alloc(28)
    extra.writeUInt16LE(1, 0)
    extra.writeUInt16LE(24, 2)
    extra.writeBigUInt64LE(BigInt(promised ?? entry.readUInt32LE(24)), 4)
    extra.writeBigUInt64LE(BigInt(entry.readUInt32LE(20)), 12)
    extra.writeBigUInt64LE(BigInt(entry.readUInt32LE(42)), 20)
    for (const shift of [20, 24, 42]) entry.writeUInt32LE(0xffffffff, shift)
    entry.writeUInt16LE(28, 30)
    parts.push(entry, extra)
    at += length
  }
  const big = Buffer.alloc(56)
  big.writeUInt32LE(0x06064b50, 0)
  big.writeUInt32LE(count, 32)
  big.writeBigUInt64LE(BigInt(start), 48)
  const pointer = Buffer.alloc(20)
  pointer.writeUInt32LE(0x07064b50, 0)
  pointer.writeBigUInt64LE(BigInt(Buffer.concat(parts).length), 8)
  const last = Buffer.from(file.subarray(end))
  last.writeUInt16LE(0xffff, 8)
  last.writeUInt32LE(0xffffffff, 16)
  return Buffer.concat([...parts, big, pointer, last])
}

it('ZIP64 читает так же, как библиотека', async () => {
  const plain = await writeExcelFile([[{ value: 'приход' }]]).toBuffer()
  const file = zip64(Buffer.from(plain))
  assert.deepEqual(await readSheet(file), [['приход']])
  assert.equal(checkXlsx(file), 'ok')
  assert.equal(checkXlsx(zip64(zip('мало'), 2 ** 40)), 'huge')
  assert.equal(checkXlsx(zip64(sheet('<row r="5001"/>'))), 'huge')
  const bomb = Buffer.alloc(21 * 1024 * 1024, 'a')
  assert.equal(checkXlsx(zip64(zip(bomb), 10)), 'huge')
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
