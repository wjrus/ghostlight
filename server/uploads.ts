import { randomBytes } from 'node:crypto'
import { constants } from 'node:fs'
import * as fs from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { crc32 } from 'node:zlib'
import { MAX_UPLOAD_BYTES } from '../contract.ts'
import { check, HttpError } from './validation.ts'

const lifetime = 30 * 24 * 60 * 60 * 1000
const imageName = /^[A-Za-z0-9_-]{32}\.(png|jpg|webp)$/
const readFlags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
const formats = [
  { extension: 'png', mime: 'image/png', valid: png },
  { extension: 'jpg', mime: 'image/jpeg', valid: jpeg },
  { extension: 'webp', mime: 'image/webp', valid: webp },
]

// The browser re-encodes pasted images. Check the container and dimensions
// independently here without decompressing untrusted pixels on the server.
function dimensions(width: number, height: number) {
  return width > 0 && height > 0 && width <= 8192 && height <= 8192 && width * height <= 24_000_000
}

function png(data: Buffer) {
  if (
    data.length < 57 ||
    data.toString('hex', 0, 8) !== '89504e470d0a1a0a' ||
    data.readUInt32BE(8) !== 13 ||
    data.toString('latin1', 12, 16) !== 'IHDR' ||
    !dimensions(data.readUInt32BE(16), data.readUInt32BE(20))
  )
    return false
  let pixels = false
  for (let p = 8; p + 12 <= data.length;) {
    const size = data.readUInt32BE(p)
    const type = data.toString('latin1', p + 4, p + 8)
    const end = p + 8 + size
    if (end + 4 > data.length || crc32(data.subarray(p + 4, end)) !== data.readUInt32BE(end))
      return false
    if (type === 'IDAT' && size) pixels = true
    if (type === 'IEND') return pixels && !size && end + 4 === data.length
    p = end + 4
  }
  return false
}

function jpeg(data: Buffer) {
  const end = data.length - 2
  if (end < 4 || data.readUInt16BE(0) !== 0xffd8 || data.readUInt16BE(end) !== 0xffd9) return false
  let frame = false
  for (let p = 2; p + 4 <= end && data[p] === 0xff;) {
    const marker = data[p + 1]
    const size = data.readUInt16BE(p + 2)
    if (size < 2 || p + 2 + size > end) return false
    if (marker >= 0xc0 && marker <= 0xc2) {
      if (size < 11 || !dimensions(data.readUInt16BE(p + 7), data.readUInt16BE(p + 5))) return false
      frame = true
    }
    p += size + 2
    if (marker === 0xda) return frame && size >= 8 && p < end // Start of scan
  }
  return false
}

function webp(data: Buffer) {
  if (
    data.length < 25 ||
    data.toString('latin1', 0, 4) !== 'RIFF' ||
    data.readUInt32LE(4) !== data.length - 8 ||
    data.toString('latin1', 8, 12) !== 'WEBP'
  )
    return false
  for (let p = 12; p + 8 <= data.length;) {
    const type = data.toString('latin1', p, p + 4)
    const size = data.readUInt32LE(p + 4)
    const end = p + 8 + size + (size & 1)
    if (end > data.length) return false
    const chunk = data.subarray(p + 8, p + 8 + size)
    if (type === 'VP8 ' && size > 10 && chunk.readUIntBE(3, 3) === 0x9d012a)
      return (
        end === data.length &&
        dimensions(chunk.readUInt16LE(6) & 0x3fff, chunk.readUInt16LE(8) & 0x3fff)
      )
    if (type === 'VP8L' && size > 5 && chunk[0] === 0x2f) {
      const packed = chunk.readUInt32LE(1)
      return (
        end === data.length && dimensions((packed & 0x3fff) + 1, ((packed >>> 14) & 0x3fff) + 1)
      )
    }
    if (type === 'VP8X') {
      if (size !== 10 || !dimensions(chunk.readUIntLE(4, 3) + 1, chunk.readUIntLE(7, 3) + 1))
        return false
    } else if (type !== 'ALPH' && type !== 'ICCP') return false
    p = end
  }
  return false
}

export class Uploads {
  readonly #directory: string
  #idle = Promise.resolve()

  constructor(directory: string) {
    this.#directory = resolve(directory)
  }

  // Serialize quota checks, atomic publication and cleanup of interrupted
  // uploads. Each caller gets its own result even if a previous upload failed.
  async #mutate<T>(run: () => Promise<T>) {
    const previous = this.#idle
    const next = Promise.withResolvers<void>()
    this.#idle = next.promise
    await previous
    try {
      return await run()
    } finally {
      next.resolve()
    }
  }

  async #scan() {
    await fs.mkdir(this.#directory, { recursive: true, mode: 0o700 })
    check((await fs.lstat(this.#directory)).isDirectory(), 'Image storage unavailable.', 500)
    const cutoff = Date.now() - lifetime
    let count = 0
    let bytes = 0
    for (const name of await fs.readdir(this.#directory)) {
      const temporary = name.startsWith('.')
      if (!imageName.test(temporary ? name.slice(1) : name)) continue
      const path = join(this.#directory, name)
      const stat = await fs.lstat(path)
      if (!stat.isFile()) continue
      if (temporary || stat.mtimeMs <= cutoff) await fs.unlink(path)
      else {
        count++
        bytes += stat.size
      }
    }
    return { count, bytes }
  }

  async prune() {
    await this.#mutate(() => this.#scan())
  }

  async save(data: Buffer, mime: string): Promise<string> {
    check(data.length <= MAX_UPLOAD_BYTES, 'Image exceeds 8 MiB.', 413)
    const format = formats.find((entry) => entry.mime === mime)
    check(format && format.valid(data), 'Expected a valid PNG, JPEG or WebP image.', 415)
    return this.#mutate(async () => {
      const { count, bytes } = await this.#scan()
      check(count < 2048 && bytes + data.length <= 512 * 1024 * 1024, 'Image storage is full.', 507)
      const name = randomBytes(24).toString('base64url') + '.' + format.extension
      const temporary = join(this.#directory, '.' + name)
      try {
        await fs.writeFile(temporary, data, { flag: 'wx', mode: 0o600 })
        await fs.rename(temporary, join(this.#directory, name))
      } catch (error) {
        await fs.rm(temporary, { force: true })
        throw error
      }
      return name
    })
  }

  async open(name: string) {
    const extension = imageName.exec(name)?.[1]
    const mime = formats.find((entry) => entry.extension === extension)?.mime
    check(mime, 'Image not found.', 404)
    let file: fs.FileHandle | undefined
    try {
      check((await fs.lstat(this.#directory)).isDirectory(), 'Image not found.', 404)
      // Check the same descriptor that the HTTP handler will stream.
      file = await fs.open(join(this.#directory, name), readFlags)
      const stat = await file.stat()
      if (
        stat.isFile() &&
        stat.nlink === 1 &&
        stat.size > 0 &&
        stat.size <= MAX_UPLOAD_BYTES &&
        stat.mtimeMs > Date.now() - lifetime
      )
        return { file, mime, size: stat.size }
    } catch {
      // Missing, unreadable and unsafe paths have the same public response.
    }
    await file?.close()
    throw new HttpError(404, 'Image not found.')
  }
}
