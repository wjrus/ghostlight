import assert from 'node:assert/strict'
import { test } from 'node:test'
import { MAX_UPLOAD_BYTES } from '../../contract.ts'
import { bytesLeft } from '../src/composer.ts'
import { createPaste, uploadImage } from '../src/api.ts'
import { expiredPreview, expirePreview } from '../src/usePreview.ts'
import { checkImage, expectedImageUrl, imageMessage, validUploadUrl } from '../src/uploads.ts'

const origin = 'https://irc.example.org'
const key = 'aB4_7-zQ'.repeat(4)

test('a pasted link goes at the UTF-16 caret, separated from either side of the caption', () => {
  const url = expectedImageUrl(origin, 'image/png')
  const start = 'Look 🙂'
  assert.equal(imageMessage(url, start, start.length), start + ' ' + url)
  assert.equal(imageMessage(url, start + 'here', start.length), start + ' ' + url + ' here')
  assert.equal(imageMessage(url, 'look  here', 5), 'look ' + url + ' here')
  assert.equal(imageMessage(url, '  look    here  ', 8), 'look  ' + url + '  here')
  assert.equal(imageMessage(url, '  /quit', 7), url + ' /quit')
  assert.equal(imageMessage(url, 'here', 0), url + ' here')
  assert.equal(imageMessage(url, '', 0), url)
})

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

test('member uploads and pastes are confined to their own sharing path', async (t) => {
  const shareId = '0123456789abcdef'.repeat(2)
  const prefix = origin + '/shared/' + shareId + '/'
  const image = new Blob(['fixture'], { type: 'image/png' })
  globalThis.location = new URL(origin)
  t.after(() => {
    delete globalThis.location
  })
  let base = prefix
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.method, 'POST')
    assert.equal(options.credentials, 'same-origin')
    assert.equal(options.redirect, 'error')
    assert.ok(url === '/api/upload' || url === '/api/paste')
    return Response.json({ url: base + key + (url === '/api/upload' ? '.png' : '.txt') })
  })
  const uploaded = await uploadImage(image, 1, shareId)
  assert.equal(uploaded, prefix + key + '.png')
  const estimate = expectedImageUrl(origin, 'image/png', shareId)
  assert.equal(estimate.length, uploaded.length)
  const caption = 'x'.repeat(bytesLeft('#demo', estimate) - 1)
  assert.equal(bytesLeft('#demo', imageMessage(uploaded, caption)), 0)
  assert.equal(bytesLeft('#demo', imageMessage(uploaded, caption + '🙂')), -4)
  assert.equal(await createPaste('fixture', 1, shareId), prefix + 'p/' + key)
  assert.ok(!validUploadUrl(uploaded, origin))
  for (base of [
    origin + '/uploads/',
    origin + '/shared/' + 'b'.repeat(32) + '/',
    prefix + '../',
    prefix.replace(origin, 'https://other.example.org'),
  ]) {
    await assert.rejects(uploadImage(image, 1, shareId), /invalid image link/)
    await assert.rejects(createPaste('fixture', 1, shareId), /invalid paste link/)
  }
  expirePreview(key + '.png', shareId)
  assert.ok(expiredPreview(uploaded + '#image'))
  assert.ok(!expiredPreview(origin + '/uploads/' + key + '.png'))
  assert.ok(!expiredPreview(uploaded.replace(shareId, 'b'.repeat(32))))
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
