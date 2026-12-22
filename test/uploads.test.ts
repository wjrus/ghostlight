import assert from 'node:assert/strict'
import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  truncateSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buffer } from 'node:stream/consumers'
import { test, type TestContext } from 'node:test'
import { crc32 } from 'node:zlib'
import { MAX_UPLOAD_BYTES } from '../contract.ts'
import { Uploads } from '../server/uploads.ts'
import { HttpError } from '../server/validation.ts'

// Synthetic one-pixel rasters, including opaque, transparent and lossless WebP.
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABAQAAAAA3bvkkAAAACklEQVQI12NoAAAAggCB3UNq9AAAAABJRU5ErkJggg==',
  'base64',
)
const jpeg = Buffer.from(
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==',
  'base64',
)
const webp = Buffer.from('UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAgA0JaQAA3AA/vuUAAA=', 'base64')
const alpha = Buffer.from(
  'UklGRkAAAABXRUJQVlA4WAoAAAAQAAAAAAAAAAAAQUxQSAIAAAAAAFZQOCAYAAAAMAEAnQEqAQABAAIANCWkAANwAP77/VAA',
  'base64',
)
const lossless = Buffer.from('UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==', 'base64')

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'ghostlight-images-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const directory = join(root, 'uploads')
  return { root, directory, uploads: new Uploads(directory) }
}

function status(code: number) {
  return (error: unknown) => error instanceof HttpError && error.status === code
}

test('private raster files stream from independent random URLs after restart', async (t) => {
  const { uploads, directory } = fixture(t)
  for (const [data, mime, extension] of [
    [png, 'image/png', 'png'],
    [jpeg, 'image/jpeg', 'jpg'],
    [webp, 'image/webp', 'webp'],
    [alpha, 'image/webp', 'webp'],
    [lossless, 'image/webp', 'webp'],
  ] as const) {
    const name = await uploads.save(data, mime)
    assert.match(name, /^[A-Za-z0-9_-]{32}\.(png|jpg|webp)$/)
    assert.ok(name.endsWith('.' + extension))
    assert.notEqual(name, await uploads.save(data, mime))
    assert.equal(statSync(join(directory, name)).mode & 0o777, 0o600)
    const image = await new Uploads(directory).open(name)
    assert.equal(image.mime, mime)
    assert.equal(image.size, data.length)
    assert.deepEqual(await buffer(image.file.createReadStream()), data)
  }
  assert.equal(statSync(directory).mode & 0o777, 0o700)
  assert.equal(readdirSync(directory).length, 10)
})

test('unsupported, malformed, mismatched and oversized uploads leave no files', async (t) => {
  const { uploads, directory } = fixture(t)
  await uploads.prune()
  for (const hours of [0, -1, 1.5, 23, 167, 719, 721, NaN, Infinity])
    await assert.rejects(uploads.save(png, 'image/png', hours), status(400))
  await assert.rejects(uploads.save(Buffer.alloc(MAX_UPLOAD_BYTES + 1), 'image/png'), status(413))
  await assert.rejects(uploads.save(Buffer.from('<svg/>'), 'image/svg+xml'), status(415))
  await assert.rejects(uploads.save(png, 'image/jpeg'), status(415))
  for (const [bytes, mime] of [
    [png, 'image/png'],
    [jpeg, 'image/jpeg'],
    [webp, 'image/webp'],
  ] as const) {
    const fake = Buffer.from(bytes)
    fake.fill(0, 12, fake.length - 2)
    for (const data of [
      Buffer.alloc(0),
      fake,
      bytes.subarray(0, -1),
      Buffer.concat([bytes, Buffer.from('<html>')]),
    ])
      await assert.rejects(uploads.save(data, mime), status(415))
  }
  const corrupted = Buffer.from(png)
  corrupted[42] ^= 1
  await assert.rejects(uploads.save(corrupted, 'image/png'), status(415))
  const tooManyPixels = Buffer.from(webp)
  tooManyPixels.writeUInt16LE(5000, 26)
  tooManyPixels.writeUInt16LE(5000, 28)
  await assert.rejects(uploads.save(tooManyPixels, 'image/webp'), status(415))
  assert.deepEqual(readdirSync(directory), [])
})

test('shorter image lifetimes persist across restarts without changing link format', async (t) => {
  const { uploads, directory } = fixture(t)
  for (const [hours, suffix] of [
    [1, '.1h'],
    [24, '.1d'],
    [168, '.7d'],
    [720, ''],
  ] as const) {
    const name = await uploads.save(png, 'image/png', hours)
    assert.match(name, /^[A-Za-z0-9_-]{32}\.png$/)
    const filename = name + suffix
    assert.deepEqual(readdirSync(directory), [filename])
    const restarted = new Uploads(directory)
    const image = await restarted.open(name)
    assert.deepEqual(await buffer(image.file.createReadStream()), png)
    if (suffix) await assert.rejects(restarted.open(filename), status(404))
    const [info] = await restarted.list()
    assert.equal(info.name, name)
    assert.equal(info.expiresAt - info.uploadedAt, hours * 3_600_000)
    await assert.rejects(
      restarted.expire(name, () => false),
      status(401),
    )
    await restarted.expire(name, () => true)
    assert.deepEqual(readdirSync(directory), [])

    const old = await uploads.save(png, 'image/png', hours)
    const past = new Date(Date.now() - hours * 3_600_000 - 1000)
    utimesSync(join(directory, old + suffix), past, past)
    await assert.rejects(restarted.open(old), status(404))
    assert.deepEqual(await restarted.list(), [])
    await restarted.prune()
    assert.deepEqual(readdirSync(directory), [])
  }
})

test('the image size limit includes a complete PNG at exactly 8 MiB', async (t) => {
  const { uploads, directory } = fixture(t)
  const chunk = Buffer.alloc(MAX_UPLOAD_BYTES - png.length, 0x61)
  chunk.writeUInt32BE(chunk.length - 12)
  chunk.write('tEXtComment\0', 4)
  chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4)
  const data = Buffer.concat([png.subarray(0, -12), chunk, png.subarray(-12)])
  const name = await uploads.save(data, 'image/png')
  assert.equal(statSync(join(directory, name)).size, 8 * 1024 * 1024)
})

test('traversal, missing files, symlinks, hardlinks and directories uniformly return 404', async (t) => {
  const { uploads, root, directory } = fixture(t)
  await uploads.prune()
  const name = 'a'.repeat(32) + '.png'
  const outside = join(root, name)
  writeFileSync(outside, png)
  async function unavailable(path: string) {
    await assert.rejects(uploads.open(path), status(404))
    await assert.rejects(
      uploads.expire(path, () => true),
      status(404),
    )
    assert.deepEqual(await uploads.list(), [])
  }
  for (const path of [
    name,
    '../' + name,
    outside,
    '.' + name,
    name + '\0',
    'x/' + name,
    name + '\n',
  ])
    await unavailable(path)
  const link = join(directory, name)
  symlinkSync(outside, link)
  await unavailable(name)
  rmSync(link)
  symlinkSync(outside, link + '.1h')
  await unavailable(name)
  rmSync(link + '.1h')
  linkSync(outside, link)
  await unavailable(name)
  rmSync(link)
  mkdirSync(link)
  await unavailable(name)
  const alias = join(root, 'linked-directory')
  symlinkSync(root, alias)
  await assert.rejects(new Uploads(alias).open(name), status(404))
  await assert.rejects(
    new Uploads(alias).expire(name, () => true),
    status(404),
  )
  await assert.rejects(new Uploads(alias).list(), status(500))
  await assert.rejects(new Uploads(alias).save(png, 'image/png'), status(500))
  assert.equal(statSync(outside).size, png.length)
})

test('expiry applies before pruning and cleanup preserves unrelated files', async (t) => {
  const { directory, uploads } = fixture(t)
  const old = await uploads.save(png, 'image/png')
  const fresh = await uploads.save(png, 'image/png')
  const expired = new Date(Date.now() - 30 * 86_400_000 - 1000)
  utimesSync(join(directory, old), new Date(), expired)
  await assert.rejects(uploads.open(old), status(404))
  await assert.rejects(
    uploads.expire(old, () => true),
    status(404),
  )
  writeFileSync(join(directory, '.' + old), 'partial')
  writeFileSync(join(directory, 'unrelated'), 'keep')
  assert.deepEqual(
    (await uploads.list()).map((item) => item.name),
    [fresh],
  )
  assert.equal(readdirSync(directory).length, 4)
  await uploads.prune()
  await uploads.prune()
  assert.deepEqual(readdirSync(directory).sort(), [fresh, 'unrelated'].sort())
})

test('upload management lists existing images newest first and expires only the selected link', async (t) => {
  const { directory, uploads } = fixture(t)
  const first = await uploads.save(png, 'image/png')
  const older = new Date(Date.now() - 86_400_000)
  utimesSync(join(directory, first), older, older)
  const second = await uploads.save(webp, 'image/webp')
  const existing = new Uploads(directory)
  const listed = await existing.list()
  assert.deepEqual(
    listed,
    [second, first].map((name) => {
      const stat = statSync(join(directory, name))
      const uploadedAt = Math.ceil(stat.mtimeMs)
      return { name, size: stat.size, uploadedAt, expiresAt: uploadedAt + 30 * 86_400_000 }
    }),
  )
  await assert.rejects(
    existing.expire(first, () => false),
    status(401),
  )
  assert.deepEqual(await existing.list(), listed)

  const expire = () => existing.expire(first, () => true)
  await Promise.all([expire(), assert.rejects(expire(), status(404)), existing.prune()])
  assert.deepEqual(readdirSync(directory), [second])
  assert.deepEqual(await new Uploads(directory).list(), [listed[0]])
})

test('storage and file count limits include the current upload and recover after expiry', async (t) => {
  const { uploads, directory } = fixture(t)
  await uploads.prune()
  const path = (i: number) => join(directory, i.toString().padStart(32, '0') + '.png')
  // Sparse files keep the byte-quota test small on disk.
  for (let i = 0; i < 64; i++) {
    writeFileSync(path(i), png)
    truncateSync(path(i), MAX_UPLOAD_BYTES - (i === 0 ? png.length : 0))
  }
  const first = uploads.save(png, 'image/png', 24)
  const second = uploads.save(png, 'image/png')
  await Promise.all([first, assert.rejects(second, status(507))])
  for (let i = 0; i < 2047; i++) writeFileSync(path(i), png)
  await assert.rejects(uploads.save(png, 'image/png'), status(507))
  utimesSync(path(1), new Date(), new Date(0))
  await uploads.save(png, 'image/png')
  assert.equal(readdirSync(directory).length, 2048)
})
