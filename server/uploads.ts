import { randomBytes } from 'node:crypto'
import { constants, type Stats } from 'node:fs'
import * as fs from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { MAX_UPLOAD_BYTES, type UploadInfo } from '../contract.ts'
import { uploadFormats } from './raster.ts'
import { check, HttpError } from './validation.ts'

const lifetime = 30 * 24 * 60 * 60 * 1000
const imageName = /^[A-Za-z0-9_-]{32}\.(png|jpg|webp)$/
const readFlags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK

function available(stat: Stats) {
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
    const cutoff = Date.now() - lifetime
    let count = 0
    let bytes = 0
    const uploads: UploadInfo[] = []
    for (const name of await fs.readdir(this.#directory)) {
      const temporary = name.startsWith('.')
      if (!imageName.test(temporary ? name.slice(1) : name)) continue
      const path = join(this.#directory, name)
      const stat = await fs.lstat(path)
      if (!stat.isFile()) continue
      if (mode === 'list') {
        if (temporary || !available(stat)) continue
        const uploadedAt = Math.ceil(stat.mtimeMs)
        uploads.push({ name, size: stat.size, uploadedAt, expiresAt: uploadedAt + lifetime })
      } else if (temporary || stat.mtimeMs <= cutoff) await fs.unlink(path)
      else {
        count++
        bytes += stat.size
      }
    }
    return { count, bytes, uploads }
  }

  async prune() {
    await this.#serialize(() => this.#scan('prune'))
  }

  async list() {
    const { uploads } = await this.#serialize(() => this.#scan('list'))
    return uploads.sort((a, b) => b.uploadedAt - a.uploadedAt || a.name.localeCompare(b.name))
  }

  async expire(name: string, active: () => boolean) {
    await this.#serialize(async () => {
      const { file } = await this.open(name)
      await file.close()
      // Require the exact published name even on a case-insensitive volume.
      check((await fs.readdir(this.#directory)).includes(name), 'Image not found.', 404)
      check(active(), 'Sign in to continue.', 401)
      await fs.unlink(join(this.#directory, name))
    })
  }

  async save(data: Buffer, mime: string): Promise<string> {
    check(data.length <= MAX_UPLOAD_BYTES, 'Image exceeds 8 MiB.', 413)
    const format = uploadFormats.find((entry) => entry.mime === mime)
    check(format && format.valid(data), 'Expected a valid PNG, JPEG or WebP image.', 415)
    return this.#serialize(async () => {
      const { count, bytes } = await this.#scan('prune')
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
    const mime = uploadFormats.find((entry) => entry.extension === extension)?.mime
    check(mime, 'Image not found.', 404)
    let file: fs.FileHandle | undefined
    try {
      check((await fs.lstat(this.#directory)).isDirectory(), 'Image not found.', 404)
      // Check the same descriptor that the HTTP handler will stream.
      file = await fs.open(join(this.#directory, name), readFlags)
      const stat = await file.stat()
      if (available(stat)) return { file, mime, size: stat.size }
    } catch {
      // Missing, unreadable and unsafe paths have the same public response.
    }
    await file?.close()
    throw new HttpError(404, 'Image not found.')
  }
}
