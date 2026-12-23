import { MAX_UPLOAD_BYTES, previewLink } from '../contract.ts'
import { VideoStreams } from './frontend-video.ts'
import {
  MAX_STREAM_VIDEO_BYTES,
  MAX_VIDEO_BYTES,
  VIDEO_PREFIX_BYTES,
  pageLink,
  videoLink,
  videoTypes,
  type LinkCard,
} from '../previews.ts'
import { fetchPage, fetchPreview } from './preview-fetch.ts'
import { parsePage, type PagePreview } from './link-card.ts'
import { validPreviewImage } from './raster.ts'
import { check, HttpError } from './validation.ts'

type Media = Awaited<ReturnType<typeof fetchPreview>>
type Preview = Media | PagePreview
type Active = () => boolean | Promise<boolean>
type Load = (signal: AbortSignal) => Promise<Preview | undefined>
interface Entry {
  result?: Preview
  bytes: number
  timer: NodeJS.Timeout
}

interface MemberBudget {
  loads: number[]
  reserve: (size: number) => () => void
}

// A Stage gateway serves up to 16 simultaneous workspaces. Share only the
// outbound allowance. The fixed account directory bounds the number of
// counters, and a new login cannot reset the previous minute of activity.
export function memberPreviews(origin: string, media = fetchPreview, page = fetchPage) {
  const starts: number[] = []
  const accounts = new Map<string, { loads: number[]; attempts: number[]; sending: number }>()
  let outbound = 0
  let sending = 0
  return (name: string) => {
    const key = name.toLowerCase()
    const account = accounts.get(key) ?? { loads: [], attempts: [], sending: 0 }
    accounts.set(key, account)
    const { attempts } = account
    async function limited<T>(load: () => Promise<T>) {
      const now = Date.now()
      for (const times of [starts, attempts])
        while (times.length && times[0] <= now - 60_000) times.shift()
      // Count each fetch, including range reads and seek retries.
      check(outbound < 6 && starts.length < 512 && attempts.length < 144, 'Previews busy.', 429)
      starts.push(now)
      attempts.push(now)
      outbound++
      try {
        return await load()
      } finally {
        outbound--
      }
    }
    return new Previews(
      origin,
      (...args) => limited(() => media(...args)),
      (...args) => limited(() => page(...args)),
      {
        loads: account.loads,
        reserve(size) {
          // A slow browser can hold a whole fallback video in the HTTP
          // write buffer after its fetch slot and cache entry are gone.
          check(
            sending + size <= 4 * MAX_VIDEO_BYTES && account.sending + size <= 2 * MAX_VIDEO_BYTES,
            'Previews busy.',
            429,
          )
          account.sending += size
          sending += size
          return () => {
            account.sending -= size
            sending -= size
          }
        },
      },
    )
  }
}

function pageUrl(raw: unknown, origin: string) {
  if (typeof raw !== 'string' || !pageLink(raw, origin)) return
  const url = new URL(raw)
  url.hash = ''
  return url
}

// Check the container signature as well as the declared type. The browser
// determines whether the codecs inside that container are playable.
function videoContainer({ data, mime, total }: Media) {
  if (
    total !== undefined &&
    (!Number.isSafeInteger(total) ||
      total > MAX_STREAM_VIDEO_BYTES ||
      data.length !== Math.min(total, VIDEO_PREFIX_BYTES))
  )
    return false
  if (!videoTypes.includes(mime) || data.length < 16 || data.length > MAX_VIDEO_BYTES) return false
  if (mime === 'video/webm')
    return data.readUInt32BE() === 0x1a45dfa3 && data.subarray(4, 128).includes('webm')
  if (mime === 'video/ogg') return data.toString('latin1', 0, 5) === 'OggS\0'
  const size = data.readUInt32BE()
  return size >= 16 && size <= data.length && data.toString('latin1', 4, 8) === 'ftyp'
}

// One owner can have several browser tabs viewing the same history. Share one
// budget across pages, thumbnails and direct media. Never persist requests.
export class Previews {
  readonly videos: VideoStreams
  readonly #origin: string
  readonly #fetch: typeof fetchPreview
  readonly #fetchPage: typeof fetchPage
  readonly #cache = new Map<string, Entry>()
  readonly #pending = new Map<string, Promise<Preview | undefined>>()
  readonly #waiting: (() => void)[] = []
  readonly #starts: number[]
  readonly #lifetime = new AbortController()
  readonly #member?: MemberBudget
  #active = 0
  #bytes = 0

  constructor(
    origin: string,
    fetchMedia = fetchPreview,
    fetchHtml = fetchPage,
    member?: MemberBudget,
  ) {
    this.#member = member
    this.#starts = member?.loads ?? []
    this.videos = new VideoStreams(origin, fetchMedia, !!member)
    this.#origin = origin
    this.#fetch = fetchMedia
    this.#fetchPage = fetchHtml
  }

  reserve(size: number) {
    return this.#member?.reserve(size)
  }

  close() {
    this.#lifetime.abort()
    this.videos.close()
    for (const key of this.#cache.keys()) this.#remove(key)
  }

  async get(raw: unknown, active: Active, cookie = '') {
    if (typeof raw !== 'string') return
    if (previewLink(raw, this.#origin) === 'external') return this.#image(new URL(raw), active)
    if (!videoLink(raw, this.#origin)) return
    const url = new URL(raw)
    url.hash = ''
    const key = 'video:' + url.href
    const result = await this.#run(key, active, async (signal) => {
      const video = await this.#fetch(url, signal, this.#origin, 'video', {
        start: 0,
        end: VIDEO_PREFIX_BYTES - 1,
      })
      if (videoContainer(video)) return video
    })
    if (!result || !('data' in result) || this.#lifetime.signal.aborted) return
    if (result.total && result.total > result.data.length)
      return this.videos.open(url, result, result.total, cookie, () => {
        // A retry after the original changed needs a fresh header.
        if (this.#cache.get(key)?.result === result) this.#remove(key)
      })
    return result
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

  async thumbnail(raw: unknown, active: Active): Promise<Media | undefined> {
    const url = pageUrl(raw, this.#origin)
    if (!url) return
    // Only fetch images advertised by a page we just parsed. This also
    // supports thumbnail URLs without file extensions.
    const entry = this.#cache.get('page:' + url.href)
    if (!entry) throw new HttpError(409, 'Refresh the link preview first.')
    const page = entry.result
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
    check(!this.#lifetime.signal.aborted, 'Preview unavailable.', 503)
    const now = Date.now()
    const cached = this.#cache.get(key)
    if (cached) return cached.result
    const current = this.#pending.get(key)
    if (current) return current
    while (this.#starts.length && this.#starts[0] <= now - 60_000) this.#starts.shift()
    if (this.#pending.size >= (this.#member ? 8 : 16) || this.#starts.length >= 48)
      throw new HttpError(429, 'Too many previews. Try again in a minute.')
    this.#starts.push(now)
    const pending = this.#load(key, active, load).finally(() => this.#pending.delete(key))
    this.#pending.set(key, pending)
    return pending
  }

  async #load(key: string, active: Active, load: Load) {
    const signal = AbortSignal.any([this.#lifetime.signal, AbortSignal.timeout(10_000)])
    const interrupted = () => new HttpError(503, 'Preview temporarily unavailable.')
    if (this.#active >= (this.#member ? 2 : 4))
      await new Promise<void>((resolve) => this.#waiting.push(resolve))
    else this.#active++
    try {
      if (signal.aborted) throw interrupted()
      const allowed = active()
      if (!(typeof allowed === 'boolean' ? allowed : await allowed) || signal.aborted)
        throw interrupted()
      // Never cache a timeout or interrupted transfer as a miss, or expose
      // upstream error details to the client.
      const result = await load(signal).catch((error: unknown) => {
        if (this.#member && error instanceof HttpError && error.status === 429) throw error
        if (error instanceof HttpError && error.status === 503) throw interrupted()
        return undefined
      })
      if (signal.aborted) throw interrupted()
      // Let the player retry failed video probes immediately, still subject to rate limits.
      if (result || !key.startsWith('video:')) this.#remember(key, result)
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
    const budget = (this.#member ? 4 : 24) * 1024 * 1024
    const bytes = result && 'data' in result ? result.data.length : 0
    if (bytes > budget) return
    const lifetime = result ? 5 * 60_000 : 30_000
    const timer = setTimeout(() => this.#remove(key), lifetime).unref()
    this.#cache.set(key, { result, bytes, timer })
    this.#bytes += bytes
    while (this.#cache.size > (this.#member ? 32 : 128) || this.#bytes > budget)
      this.#remove(this.#cache.keys().next().value!)
  }
}
