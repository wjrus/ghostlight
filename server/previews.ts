import { MAX_UPLOAD_BYTES, previewLink } from '../contract.ts'
import { fetchPreview } from './preview-fetch.ts'
import { validPreviewImage } from './raster.ts'

type Image = Awaited<ReturnType<typeof fetchPreview>>
interface Entry {
  image?: Image
  timer: NodeJS.Timeout
}

// One owner can have several browser tabs viewing the same history. Deduplicate
// requests, including failures, without writing third-party images to disk.
export class Previews {
  readonly #origin: string
  readonly #fetch: typeof fetchPreview
  readonly #cache = new Map<string, Entry>()
  readonly #pending = new Map<string, Promise<Image | undefined>>()
  readonly #waiting: (() => void)[] = []
  readonly #starts: number[] = []
  #active = 0
  #bytes = 0

  constructor(origin: string, fetchImage = fetchPreview) {
    this.#origin = origin
    this.#fetch = fetchImage
  }

  async get(raw: unknown, active: () => boolean): Promise<Image | undefined> {
    if (typeof raw !== 'string' || previewLink(raw, this.#origin) !== 'external') return
    const url = new URL(raw)
    url.hash = ''
    const key = url.href
    const now = Date.now()
    const cached = this.#cache.get(key)
    if (cached) return cached.image
    const current = this.#pending.get(key)
    if (current) return current
    while (this.#starts.length && this.#starts[0] <= now - 60_000) this.#starts.shift()
    if (this.#pending.size >= 16 || this.#starts.length >= 48) return
    this.#starts.push(now)
    const pending = this.#load(url, active).finally(() => this.#pending.delete(key))
    this.#pending.set(key, pending)
    return pending
  }

  async #load(url: URL, active: () => boolean) {
    // The deadline includes time spent waiting for a slot.
    const signal = AbortSignal.timeout(10_000)
    if (this.#active >= 4) await new Promise<void>((resolve) => this.#waiting.push(resolve))
    else this.#active++
    try {
      if (signal.aborted || !active()) return
      const result = await this.#fetch(url, signal).catch(() => undefined)
      const image =
        result &&
        result.data.length <= MAX_UPLOAD_BYTES &&
        validPreviewImage(result.data, result.mime)
          ? result
          : undefined
      this.#remember(url.href, image)
      return image
    } finally {
      const next = this.#waiting.shift()
      if (next) next()
      else this.#active--
    }
  }

  #remove(key: string) {
    const entry = this.#cache.get(key)
    if (!entry) return
    clearTimeout(entry.timer)
    this.#bytes -= entry.image?.data.length ?? 0
    this.#cache.delete(key)
  }

  #remember(key: string, image?: Image) {
    const lifetime = image ? 5 * 60_000 : 30_000
    const timer = setTimeout(() => this.#remove(key), lifetime).unref()
    this.#cache.set(key, { image, timer })
    this.#bytes += image?.data.length ?? 0
    while (this.#cache.size > 128 || this.#bytes > 24 * 1024 * 1024)
      this.#remove(this.#cache.keys().next().value!)
  }
}
