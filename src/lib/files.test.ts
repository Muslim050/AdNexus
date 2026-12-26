import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { isStoredPath, parseAttachedFile, safeName } from './files'

const parse = (pathname: string) =>
  parseAttachedFile(
    JSON.stringify({ name: 'a.pdf', pathname, size: 1, contentType: '' }),
    'bookings',
  )?.pathname ?? null

describe('parseAttachedFile: путь в хранилище', () => {
  it('принимает имена, которые даёт загрузка', () => {
    for (const ok of [
      'bookings/video-AbC123.mp4',
      'bookings/Ролик_весна-x7.mp4',
      'bookings/file-x7',
    ]) {
      assert.equal(parse(ok), ok)
    }
  })

  it('не принимает путь, который хранилище прочитает иначе', () => {
    for (const bad of [
      'bookings/%2e%2e/contracts/scan.pdf',
      'bookings/video%2Dx7.mp4',
      'bookings/video.mp4?x=1',
      'bookings/video.mp4#x',
      'bookings\\video.mp4',
      'bookings/./video.mp4',
      'bookings//video.mp4',
      'bookings/../contracts/scan.pdf',
      'bookings/',
      'contracts/scan.pdf',
      `bookings/${'a'.repeat(600)}.mp4`,
    ]) {
      assert.equal(parse(bad), null, bad)
    }
  })
})

describe('safeName', () => {
  it('любое имя с диска даёт допустимый путь', () => {
    for (const name of [
      'Иванов И.И..pdf',
      'Договор № 12 — ФИНАЛ (правки).pdf',
      'a%2e%2e?x#y.png',
      '../../contracts/scan.pdf',
      `${'д'.repeat(300)}.mp4`,
      '№',
    ]) {
      const path = `bookings/${safeName(name)}`
      assert.ok(isStoredPath(path), path)
    }
  })

  it('расширение остаётся', () => {
    assert.equal(safeName('Иванов И.И..pdf'), 'Иванов_И.И.pdf')
  })
})
