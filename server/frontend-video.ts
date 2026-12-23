import { createHash, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { VIDEO_CHUNK_BYTES } from '../previews.ts'
import type { fetchPreview } from './preview-fetch.ts'
import { check, HttpError } from './validation.ts'

type Media = Awaited<ReturnType<typeof fetchPreview>>
interface Playback {
  url: URL
  prefix: Media
  total: number
  session: string
  timer: NodeJS.Timeout
  invalidate: () => void
  suffix?: boolean
}

function sessionKey(cookie: string) {
  return createHash('sha256').update(cookie).digest('hex')
}

// Browsers probe the header, request open-ended ranges and seek to the
// trailer. Never pass a client-provided Range header to another origin.
function byteRange(value: string | undefined, total: number) {
  if (value === undefined) return { start: 0, end: total - 1 }
  const match = /^bytes=(\d*)-(\d*)$/i.exec(value)
  if (!match || (!match[1] && !match[2])) return
  const first = Number(match[1])
  const last = Number(match[2])
  if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last)) return
  const start = match[1] ? first : Math.max(0, total - last)
  const end = match[1] && match[2] ? Math.min(total - 1, last) : total - 1
  if (start <= end) return { start, end }
}

// Native media requests carry only a short-lived handle. Each GET still
// requires the authenticated session that POSTed the original URL.
export class VideoStreams {
  readonly #origin: string
  readonly #fetch: typeof fetchPreview
  readonly #tickets = new Map<string, Playback>()
  readonly #starts: number[] = []
  readonly #playing = new Set<ServerResponse>()
  readonly #member: boolean
  #reserved = 0

  constructor(origin: string, fetchMedia: typeof fetchPreview, member = false) {
    this.#origin = origin
    this.#fetch = fetchMedia
    this.#member = member
  }

  close() {
    for (const item of this.#tickets.values()) clearTimeout(item.timer)
    this.#tickets.clear()
    for (const response of this.#playing) response.destroy()
  }

  open(url: URL, prefix: Media, total: number, cookie: string, invalidate: () => void) {
    if (!cookie) return
    // Bound retained probe bytes even after the shared preview cache evicts them.
    if (this.#tickets.size >= (this.#member ? 8 : 48)) {
      const oldest = this.#tickets.keys().next().value!
      clearTimeout(this.#tickets.get(oldest)!.timer)
      this.#tickets.delete(oldest)
    }
    const video = randomBytes(24).toString('base64url')
    const timer = setTimeout(() => this.#tickets.delete(video), 15 * 60_000).unref()
    this.#tickets.set(video, { url, prefix, total, session: sessionKey(cookie), timer, invalidate })
    return { video }
  }

  async serve(
    video: string,
    request: IncomingMessage,
    response: ServerResponse,
    active: () => Promise<boolean>,
  ) {
    const item = this.#tickets.get(video)
    check(
      item && item.session === sessionKey(request.headers.cookie ?? ''),
      'Video unavailable.',
      404,
    )
    const { total, prefix } = item
    const range = request.method === 'HEAD' ? undefined : request.headers.range
    const offsets = byteRange(range, total)
    response.setHeader('Accept-Ranges', 'bytes')
    response.setHeader('Content-Security-Policy', "default-src 'none'; sandbox")
    if (!offsets) {
      response.writeHead(416, { 'Content-Range': 'bytes */' + total }).end()
      return
    }

    // Reserve the entire response before committing headers. Concurrent
    // players cannot exhaust the rolling allowance halfway through a seek.
    const { start, end } = offsets
    const bytes = Math.max(0, end + 1 - Math.max(start, prefix.data.length))
    let remaining = request.method === 'HEAD' ? 0 : Math.ceil(bytes / VIDEO_CHUNK_BYTES)
    const now = Date.now()
    while (this.#starts.length && this.#starts[0] <= now - 60_000) this.#starts.shift()
    check(
      this.#playing.size < (this.#member ? 2 : 4) &&
        this.#starts.length + this.#reserved + remaining <= (this.#member ? 128 : 256),
      'Video busy.',
      429,
    )
    item.timer.refresh()
    this.#reserved += remaining
    this.#playing.add(response)
    const controller = new AbortController()
    response.once('close', () => controller.abort())
    response.setTimeout(30_000, () => response.destroy())
    try {
      const headers: Record<string, string | number> = {
        'Content-Type': prefix.mime,
        'Content-Length': end - start + 1,
      }
      if (range) headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + total
      if (request.method === 'HEAD') {
        response.writeHead(200, headers).end()
        return
      }

      for (let offset = start; offset <= end;) {
        controller.signal.throwIfAborted()
        let chunk: Buffer
        if (offset < prefix.data.length) chunk = prefix.data.subarray(offset, end + 1)
        else {
          if (this.#member) check(await active(), 'Sign in to continue.', 401)
          this.#starts.push(Date.now())
          this.#reserved--
          remaining--
          chunk = await this.#read(item, offset, end, controller.signal)
        }
        check(await active(), 'Sign in to continue.', 401)
        if (!response.headersSent) response.writeHead(range ? 206 : 200, headers)
        if (!response.write(chunk)) await once(response, 'drain', { signal: controller.signal })
        offset += chunk.length
      }
      response.end()
    } catch (error) {
      if (controller.signal.aborted) return
      clearTimeout(item.timer)
      this.#tickets.delete(video)
      item.invalidate()
      throw error
    } finally {
      this.#reserved -= remaining
      this.#playing.delete(response)
    }
  }

  async #read(item: Playback, start: number, last: number, closed: AbortSignal) {
    const signal = AbortSignal.any([closed, AbortSignal.timeout(15_000)])
    const end = Math.min(last, start + VIDEO_CHUNK_BYTES - 1)
    const fetchPart = (suffix: boolean) =>
      this.#fetch(
        item.url,
        signal,
        this.#origin,
        'video',
        suffix ? { start, end, suffixTotal: item.total } : { start, end },
      )
    // Some proxies apply offsets twice and return 416 for a valid seek.
    // Try the same offset measured from EOF. Validate it before using it.
    let suffix = !!item.suffix
    let part: Media
    try {
      part = await fetchPart(suffix)
    } catch (error) {
      if (suffix || !(error instanceof HttpError) || error.status !== 416) throw error
      part = await fetchPart(true)
      suffix = true
    }
    check(
      part.total === item.total &&
        part.data.length === end - start + 1 &&
        part.mime === item.prefix.mime &&
        part.etag === item.prefix.etag,
      'Video changed.',
      502,
    )
    if (suffix) item.suffix = true
    return part.data
  }
}
