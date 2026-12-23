import { randomBytes } from 'node:crypto'
import { constants, type Stats } from 'node:fs'
import * as fs from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { MAX_UPLOAD_BYTES, type UploadInfo } from '../contract.ts'
import { uploadFormats } from './raster.ts'
import { check, HttpError } from './validation.ts'

const hour = 60 * 60 * 1000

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

export interface FileQuota {
  maxCount: number
  maxBytes: number
  // Shared installations also reserve space against a host-wide budget
  // while an asynchronous write is in flight.
  reserve?: (bytes: number) => () => void
}

interface FileLimits extends FileQuota {
  label: 'Image' | 'Paste'
  name: RegExp
  fileBytes: number
}

function storedName(filename: string, rule: RegExp) {
  const temporary = filename.startsWith('.')
  const value = temporary ? filename.slice(1) : filename
  for (const [hours, suffix] of suffixes) {
    if (!value.endsWith(suffix)) continue
    const name = value.slice(0, value.length - suffix.length)
    if (rule.test(name)) return { name, lifetime: hours * hour, temporary }
  }
}

function available(stat: Stats, lifetime: number, limit: number) {
  return (
    stat.isFile() &&
    stat.nlink === 1 &&
    stat.size > 0 &&
    stat.size <= limit &&
    stat.mtimeMs > Date.now() - lifetime
  )
}

// Share only the file lifecycle. Each publisher has its own directory,
// extension allowlist, quota and validation before publication.
export abstract class ExpiringFiles {
  readonly #limits: FileLimits
  readonly #directory: string
  #idle = Promise.resolve()
  #usage?: { checkedAt: number; removed: number; count: number; bytes: number }
  #cleanupFailed = false
  #expiry = new Map<string, number>()

  protected constructor(directory: string, limits: FileLimits) {
    this.#directory = resolve(directory)
    this.#limits = limits
  }

  protected abstract mimeType(name: string): string | undefined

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
    check(
      (await fs.lstat(this.#directory)).isDirectory(),
      this.#limits.label + ' storage unavailable.',
      500,
    )
    let count = 0
    let bytes = 0
    let removed = 0
    const expiry = new Map<string, number>()
    const uploads: UploadInfo[] = []
    for (const filename of await fs.readdir(this.#directory)) {
      const stored = storedName(filename, this.#limits.name)
      if (!stored) continue
      const { name, lifetime, temporary } = stored
      const path = join(this.#directory, filename)
      const stat = await fs.lstat(path)
      if (!stat.isFile()) continue
      if (mode === 'list') {
        if (temporary || !available(stat, lifetime, this.#limits.fileBytes)) continue
        const uploadedAt = Math.ceil(stat.mtimeMs)
        uploads.push({ name, size: stat.size, uploadedAt, expiresAt: uploadedAt + lifetime })
      } else if (temporary || stat.mtimeMs <= Date.now() - lifetime) {
        await fs.unlink(path)
        removed++
      } else {
        expiry.set(filename, Math.ceil(stat.mtimeMs) + lifetime)
        count++
        bytes += stat.size
      }
    }
    return { count, bytes, removed, uploads, expiry }
  }

  // The normal cleanup already counts files for quota enforcement. Reading
  // diagnostics must never queue another directory scan ahead of uploads.
  stats() {
    let nextExpiry: number | undefined
    let expiring = 0
    const tomorrow = Date.now() + 24 * hour
    for (const time of this.#expiry.values()) {
      if (time <= tomorrow) expiring++
      if (nextExpiry === undefined || time < nextExpiry) nextExpiry = time
    }
    return {
      maxCount: this.#limits.maxCount,
      maxBytes: this.#limits.maxBytes,
      cleanupFailed: this.#cleanupFailed,
      usage: this.#usage && { ...this.#usage, nextExpiry, expiring },
    }
  }

  async #cleanup() {
    try {
      const { count, bytes, removed, expiry } = await this.#scan('prune')
      this.#expiry = expiry
      this.#cleanupFailed = false
      this.#usage = { checkedAt: Date.now(), count, bytes, removed }
      return this.#usage
    } catch (error) {
      this.#cleanupFailed = true
      this.#expiry.clear()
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
      check(
        (await fs.readdir(this.#directory)).includes(filename),
        this.#limits.label + ' not found.',
        404,
      )
      check(active(), 'Sign in to continue.', 401)
      await fs.unlink(join(this.#directory, filename))
      this.#expiry.delete(filename)
      if (this.#usage) {
        this.#usage.count = Math.max(0, this.#usage.count - 1)
        this.#usage.bytes = Math.max(0, this.#usage.bytes - size)
      }
    })
  }

  protected async publish(data: Buffer, extension: string, hours: number, active?: () => boolean) {
    const suffix = suffixes.get(hours)
    check(suffix !== undefined, 'Choose a lifetime of 1 hour, 1 day, 7 days or 30 days.')
    const { label, maxBytes, maxCount } = this.#limits
    return this.#serialize(async () => {
      const usage = await this.#cleanup()
      check(
        usage.count < maxCount && usage.bytes + data.length <= maxBytes,
        label + ' storage is full.',
        507,
      )
      const name = randomBytes(24).toString('base64url') + '.' + extension
      check(this.#limits.name.test(name), 'Unsupported file type.', 415)
      const filename = name + suffix
      const temporary = join(this.#directory, '.' + filename)
      const release = this.#limits.reserve?.(data.length)
      try {
        await fs.writeFile(temporary, data, { flag: 'wx', mode: 0o600 })
        const created = Math.ceil((await fs.lstat(temporary)).mtimeMs)
        if (active) check(active(), 'Sign in to continue.', 401)
        await fs.rename(temporary, join(this.#directory, filename))
        this.#expiry.set(filename, created + hours * hour)
        usage.count++
        usage.bytes += data.length
      } catch (error) {
        await fs.rm(temporary, { force: true })
        throw error
      } finally {
        release?.()
      }
      return name
    })
  }

  async open(name: string) {
    const missing = this.#limits.label + ' not found.'
    const mime = this.#limits.name.test(name) && this.mimeType(name)
    check(mime, missing, 404)
    let file: fs.FileHandle | undefined
    try {
      check((await fs.lstat(this.#directory)).isDirectory(), missing, 404)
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
        if (available(stat, hours * hour, this.#limits.fileBytes))
          return {
            file,
            mime,
            size: stat.size,
            filename,
            expiresAt: Math.ceil(stat.mtimeMs) + hours * hour,
          }
        break
      }
    } catch {
      // Missing, unreadable and unsafe paths have the same public response.
    }
    await file?.close()
    throw new HttpError(404, missing)
  }
}

export class Uploads extends ExpiringFiles {
  constructor(
    directory: string,
    quota: FileQuota = { maxCount: 2048, maxBytes: 512 * 1024 * 1024 },
  ) {
    super(directory, {
      ...quota,
      label: 'Image',
      name: imageName,
      fileBytes: MAX_UPLOAD_BYTES,
    })
  }

  async save(data: Buffer, mime: string, hours = 720, active?: () => boolean) {
    check(data.length <= MAX_UPLOAD_BYTES, 'Image exceeds 8 MiB.', 413)
    const format = uploadFormats.find((entry) => entry.mime === mime)
    check(format && format.valid(data), 'Expected a valid PNG, JPEG or WebP image.', 415)
    return this.publish(data, format.extension, hours, active)
  }

  protected mimeType(name: string) {
    const extension = imageName.exec(name)?.[1]
    return uploadFormats.find((entry) => entry.extension === extension)?.mime
  }
}
