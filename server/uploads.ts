import { randomBytes } from 'node:crypto'
import { constants, type Stats } from 'node:fs'
import * as fs from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { MAX_UPLOAD_BYTES, type UploadInfo } from '../contract.ts'
import { uploadFormats } from './raster.ts'
import { check, HttpError } from './validation.ts'

const hour = 60 * 60 * 1000
const maxCount = 2048
const maxBytes = 512 * 1024 * 1024
// Existing links keep their on-disk names and 30-day lifetime. The shorter
// lifetimes are private suffixes, published atomically with the image.
const suffixes = new Map([
  [720, ''],
  [1, '.1h'],
  [24, '.1d'],
  [168, '.7d'],
])
const imageName = /^[A-Za-z0-9_-]{32}\.(png|jpg|webp)$/
const readFlags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK

function storedName(filename: string) {
  const temporary = filename.startsWith('.')
  const value = temporary ? filename.slice(1) : filename
  for (const [hours, suffix] of suffixes) {
    if (!value.endsWith(suffix)) continue
    const name = value.slice(0, value.length - suffix.length)
    if (imageName.test(name)) return { name, lifetime: hours * hour, temporary }
  }
}

function available(stat: Stats, lifetime: number) {
  return (
    stat.isFile() &&
    stat.nlink === 1 &&
    stat.size > 0 &&
    stat.size <= MAX_UPLOAD_BYTES &&
    stat.mtimeMs > Date.now() - lifetime
  )
}

export class Uploads {
  readonly #directory: string
  #idle = Promise.resolve()
  #usage?: { checkedAt: number; removed: number; count: number; bytes: number }
  #cleanupFailed = false

  constructor(directory: string) {
    this.#directory = resolve(directory)
  }

  // Keep directory scans, publication and removal in order. Each caller
  // gets its own result even if a previous upload failed.
  async #serialize<T>(run: () => Promise<T>) {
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

  async #scan(mode: 'prune' | 'list') {
    await fs.mkdir(this.#directory, { recursive: true, mode: 0o700 })
    check((await fs.lstat(this.#directory)).isDirectory(), 'Image storage unavailable.', 500)
    let count = 0
    let bytes = 0
    let removed = 0
    const uploads: UploadInfo[] = []
    for (const filename of await fs.readdir(this.#directory)) {
      const stored = storedName(filename)
      if (!stored) continue
      const { name, lifetime, temporary } = stored
      const path = join(this.#directory, filename)
      const stat = await fs.lstat(path)
      if (!stat.isFile()) continue
      if (mode === 'list') {
        if (temporary || !available(stat, lifetime)) continue
        const uploadedAt = Math.ceil(stat.mtimeMs)
        uploads.push({ name, size: stat.size, uploadedAt, expiresAt: uploadedAt + lifetime })
      } else if (temporary || stat.mtimeMs <= Date.now() - lifetime) {
        await fs.unlink(path)
        removed++
      } else {
        count++
        bytes += stat.size
      }
    }
    return { count, bytes, removed, uploads }
  }

  // The normal cleanup already counts files for quota enforcement. Reading
  // diagnostics must never queue another directory scan ahead of uploads.
  stats() {
    return {
      maxCount,
      maxBytes,
      cleanupFailed: this.#cleanupFailed,
      usage: this.#usage && { ...this.#usage },
    }
  }

  async #cleanup() {
    try {
      const { count, bytes, removed } = await this.#scan('prune')
      this.#cleanupFailed = false
      this.#usage = { checkedAt: Date.now(), count, bytes, removed }
      return this.#usage
    } catch (error) {
      this.#cleanupFailed = true
      this.#usage = undefined
      throw error
    }
  }

  async prune() {
    await this.#serialize(() => this.#cleanup())
  }

  async list() {
    const { uploads } = await this.#serialize(() => this.#scan('list'))
    return uploads.sort((a, b) => b.uploadedAt - a.uploadedAt || a.name.localeCompare(b.name))
  }

  async expire(name: string, active: () => boolean) {
    await this.#serialize(async () => {
      const { file, filename, size } = await this.open(name)
      await file.close()
      // Require the exact published name even on a case-insensitive volume.
      check((await fs.readdir(this.#directory)).includes(filename), 'Image not found.', 404)
      check(active(), 'Sign in to continue.', 401)
      await fs.unlink(join(this.#directory, filename))
      if (this.#usage) {
        this.#usage.count = Math.max(0, this.#usage.count - 1)
        this.#usage.bytes = Math.max(0, this.#usage.bytes - size)
      }
    })
  }

  async save(data: Buffer, mime: string, hours = 720): Promise<string> {
    const suffix = suffixes.get(hours)
    check(suffix !== undefined, 'Choose an image lifetime of 1 hour, 1 day, 7 days or 30 days.')
    check(data.length <= MAX_UPLOAD_BYTES, 'Image exceeds 8 MiB.', 413)
    const format = uploadFormats.find((entry) => entry.mime === mime)
    check(format && format.valid(data), 'Expected a valid PNG, JPEG or WebP image.', 415)
    return this.#serialize(async () => {
      const usage = await this.#cleanup()
      check(
        usage.count < maxCount && usage.bytes + data.length <= maxBytes,
        'Image storage is full.',
        507,
      )
      const name = randomBytes(24).toString('base64url') + '.' + format.extension
      const filename = name + suffix
      const temporary = join(this.#directory, '.' + filename)
      try {
        await fs.writeFile(temporary, data, { flag: 'wx', mode: 0o600 })
        await fs.rename(temporary, join(this.#directory, filename))
        usage.count++
        usage.bytes += data.length
      } catch (error) {
        await fs.rm(temporary, { force: true })
        throw error
      }
      return name
    })
  }

  async open(name: string) {
    const extension = imageName.exec(name)?.[1]
    const mime = uploadFormats.find((entry) => entry.extension === extension)?.mime
    check(mime, 'Image not found.', 404)
    let file: fs.FileHandle | undefined
    try {
      check((await fs.lstat(this.#directory)).isDirectory(), 'Image not found.', 404)
      for (const [hours, suffix] of suffixes) {
        const filename = name + suffix
        try {
          // Check the same descriptor that the HTTP handler will stream.
          file = await fs.open(join(this.#directory, filename), readFlags)
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue
          throw error
        }
        const stat = await file.stat()
        if (available(stat, hours * hour)) return { file, mime, size: stat.size, filename }
        break
      }
    } catch {
      // Missing, unreadable and unsafe paths have the same public response.
    }
    await file?.close()
    throw new HttpError(404, 'Image not found.')
  }
}
