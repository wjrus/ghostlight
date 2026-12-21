import assert from 'node:assert/strict'
import { test } from 'node:test'
import { MAX_UPLOAD_BYTES } from '../../contract.ts'
import { bytesLeft } from '../src/composer.ts'
import { checkImage, expectedImageUrl, imageMessage, validUploadUrl } from '../src/uploads.ts'

const origin = 'https://irc.example.org'
const key = 'aB4_7-zQ'.repeat(4)

test('attachments count the full URL and UTF-8 caption against the normal IRC limit', () => {
  for (const [type, extension] of [
    ['image/jpeg', 'jpg'],
    ['image/webp', 'webp'],
    ['image/png', 'png'],
  ]) {
    const url = origin + '/uploads/' + key + '.' + extension
    const estimate = expectedImageUrl(origin, type)
    assert.equal(estimate.length, url.length)
    assert.ok(validUploadUrl(url, origin))
    assert.equal(imageMessage(url, '   '), url)
    assert.equal(imageMessage(url, '  test 🙂  '), url + ' test 🙂')
    assert.equal(imageMessage(url, '/join #demo'), url + ' /join #demo')
    const room = '#demo'
    const caption = 'x'.repeat(bytesLeft(room, estimate) - 1)
    assert.equal(bytesLeft(room, imageMessage(url, caption)), 0)
    assert.equal(bytesLeft(room, imageMessage(url, caption + '🙂')), -4)
  }
})

test('only absolute same-origin image links can become IRC messages', () => {
  const path = '/uploads/' + key + '.png'
  for (const url of [
    undefined,
    null,
    4,
    [],
    path,
    'https://example.net' + path,
    'http://irc.example.org' + path,
    origin + '.example.net' + path,
    origin + '@example.net' + path,
    origin + path + '#caption',
    origin + path + '?token=another',
    origin + path + '\n/msg someone',
    origin + path + '; text',
    origin + '/uploads/' + key.slice(1) + '.jpg',
    origin + '/uploads/' + key + '.svg',
    origin + '/other/' + key + '.png',
    origin + '/uploads/../' + key + '.png',
  ])
    assert.equal(validUploadUrl(url, origin), false)
})

test('image staging checks the declared type, signature and size before decoding', async () => {
  const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])
  const jpeg = new Uint8Array([255, 216, 255])
  const webp = 'RIFF0000WEBP'
  await checkImage(new Blob([png], { type: 'image/png' }))
  await checkImage(new Blob([jpeg], { type: 'image/jpeg' }))
  await checkImage(new Blob([webp], { type: 'image/webp' }))
  for (const [content, type] of [
    [png, 'text/plain'],
    [jpeg, 'image/png'],
    ['<svg/>', 'image/svg+xml'],
    ['<svg/>', 'image/jpeg'],
    ['RIFF0000WAVE', 'image/webp'],
    ['', 'image/png'],
  ]) {
    await assert.rejects(checkImage(new Blob([content], { type })), /PNG, JPEG or WebP/)
  }
  const oversized = new Blob([png, new Uint8Array(MAX_UPLOAD_BYTES)], { type: 'image/png' })
  await assert.rejects(checkImage(oversized), /8 MiB/)
})
