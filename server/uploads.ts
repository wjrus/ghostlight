import { randomBytes } from 'node:crypto'
import { constants } from 'node:fs'
import * as fs from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { MAX_UPLOAD_BYTES } from '../contract.ts'
import { uploadFormats } from './raster.ts'
import { check, HttpError } from './validation.ts'

const lifetime = 30 * 24 * 60 * 60 * 1000
const imageName = /^[A-Za-z0-9_-]{32}\.(png|jpg|webp)$/
const readFlags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK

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
    const format = uploadFormats.find((entry) => entry.mime === mime)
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
    const mime = uploadFormats.find((entry) => entry.extension === extension)?.mime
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
