import { MAX_UPLOAD_BYTES, previewLink } from '../contract.ts'
import { pageLink, type LinkCard } from '../previews.ts'
import { fetchPage, fetchPreview } from './preview-fetch.ts'
import { parsePage, type PagePreview } from './link-card.ts'
import { validPreviewImage } from './raster.ts'

type Image = Awaited<ReturnType<typeof fetchPreview>>
type Preview = Image | PagePreview
type Active = () => boolean | Promise<boolean>
type Load = (signal: AbortSignal) => Promise<Preview | undefined>
interface Entry {
  result?: Preview
  bytes: number
  timer: NodeJS.Timeout
}

function pageUrl(raw: unknown, origin: string) {
  if (typeof raw !== 'string' || !pageLink(raw, origin)) return
  const url = new URL(raw)
  url.hash = ''
  return url
}

// One owner can have several browser tabs viewing the same history. Share one
// budget across pages, thumbnails and direct images. Never persist requests.
export class Previews {
  readonly #origin: string
  readonly #fetch: typeof fetchPreview
  readonly #fetchPage: typeof fetchPage
  readonly #cache = new Map<string, Entry>()
  readonly #pending = new Map<string, Promise<Preview | undefined>>()
  readonly #waiting: (() => void)[] = []
  readonly #starts: number[] = []
  #active = 0
  #bytes = 0

  constructor(origin: string, fetchImage = fetchPreview, fetchHtml = fetchPage) {
    this.#origin = origin
    this.#fetch = fetchImage
    this.#fetchPage = fetchHtml
  }

  async get(raw: unknown, active: Active): Promise<Image | undefined> {
    if (typeof raw !== 'string' || previewLink(raw, this.#origin) !== 'external') return
    return this.#image(new URL(raw), active)
  }

  async page(raw: unknown, active: Active): Promise<LinkCard | undefined> {
    const url = pageUrl(raw, this.#origin)
    if (!url) return
    const result = await this.#run('page:' + url.href, active, async (signal) => {
      const page = await this.#fetchPage(url, signal, this.#origin)
      return parsePage(page, this.#origin)
    })
    return result && 'card' in result ? result.card : undefined
  }

  async thumbnail(raw: unknown, active: Active): Promise<Image | undefined> {
    const url = pageUrl(raw, this.#origin)
    if (!url) return
    // Only fetch images advertised by a page we just parsed. This also
    // supports thumbnail URLs without file extensions.
    const page = this.#cache.get('page:' + url.href)?.result
    if (page && 'card' in page && page.image) return this.#image(page.image, active)
  }

  async #image(url: URL, active: Active) {
    url.hash = ''
    const result = await this.#run(url.href, active, async (signal) => {
      const image = await this.#fetch(url, signal, this.#origin)
      if (image.data.length <= MAX_UPLOAD_BYTES && validPreviewImage(image.data, image.mime))
        return image
    })
    return result && 'data' in result ? result : undefined
  }

  async #run(key: string, active: Active, load: Load) {
    const now = Date.now()
    const cached = this.#cache.get(key)
    if (cached) return cached.result
    const current = this.#pending.get(key)
    if (current) return current
    while (this.#starts.length && this.#starts[0] <= now - 60_000) this.#starts.shift()
    if (this.#pending.size >= 16 || this.#starts.length >= 48) return
    this.#starts.push(now)
    const pending = this.#load(key, active, load).finally(() => this.#pending.delete(key))
    this.#pending.set(key, pending)
    return pending
  }

  async #load(key: string, active: Active, load: Load) {
    const signal = AbortSignal.timeout(10_000)
    if (this.#active >= 4) await new Promise<void>((resolve) => this.#waiting.push(resolve))
    else this.#active++
    try {
      if (signal.aborted) return
      const allowed = active()
      if (!(typeof allowed === 'boolean' ? allowed : await allowed) || signal.aborted) return
      const result = await load(signal).catch(() => undefined)
      this.#remember(key, result)
      return result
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
    this.#bytes -= entry.bytes
    this.#cache.delete(key)
  }

  #remember(key: string, result?: Preview) {
    const lifetime = result ? 5 * 60_000 : 30_000
    const timer = setTimeout(() => this.#remove(key), lifetime).unref()
    const bytes = result && 'data' in result ? result.data.length : 0
    this.#cache.set(key, { result, bytes, timer })
    this.#bytes += bytes
    while (this.#cache.size > 128 || this.#bytes > 24 * 1024 * 1024)
      this.#remove(this.#cache.keys().next().value!)
  }
}
