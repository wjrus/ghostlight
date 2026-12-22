import { Resolver } from 'node:dns/promises'
import http, { type IncomingMessage } from 'node:http'
import https from 'node:https'
import { isIP } from 'node:net'
import { Writable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { checkServerIdentity } from 'node:tls'
import { MIMEType } from 'node:util'
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib'
import { MAX_UPLOAD_BYTES, previewHost } from '../contract.ts'
import {
  externalLink,
  MAX_STREAM_VIDEO_BYTES,
  MAX_VIDEO_BYTES,
  pageLink,
  VIDEO_CHUNK_BYTES,
  videoTypes,
} from '../previews.ts'
import { publicAddress } from './transport.ts'
import { HttpError } from './validation.ts'

const images = ['image/png', 'image/jpeg', 'image/webp', 'image/gif']
const pages = ['text/html', 'application/xhtml+xml']
const pageBytes = 256 * 1024
const redirects = [301, 302, 303, 307, 308]

interface VideoRange {
  start: number
  end: number
  suffixTotal?: number
}

function unavailable(): never {
  throw new HttpError(404, 'Preview unavailable.')
}

async function addressFor(host: string, signal: AbortSignal) {
  if (isIP(host)) return publicAddress(host) ? host : unavailable()
  if (!previewHost(host)) unavailable()

  // Cancellation belongs to this lookup alone. Never let a mixed public and
  // private DNS answer select an internal service, even on a redirect.
  const resolver = new Resolver()
  const cancel = () => resolver.cancel()
  signal.addEventListener('abort', cancel, { once: true })
  try {
    const records = await Promise.allSettled([resolver.resolve4(host), resolver.resolve6(host)])
    signal.throwIfAborted()
    const addresses = records.flatMap((r) => (r.status === 'fulfilled' ? r.value : []))
    if (!addresses.length || !addresses.every(publicAddress)) unavailable()
    return addresses[0]
  } finally {
    signal.removeEventListener('abort', cancel)
  }
}

async function request(url: URL, signal: AbortSignal, accept: string[], range?: VideoRange) {
  signal.throwIfAborted()
  const secure = url.protocol === 'https:'
  // URL normalizes the matching default port to an empty string.
  if ((!secure && url.protocol !== 'http:') || url.port || url.username || url.password)
    unavailable()
  const host = url.hostname.replace(/^\[|\]$/g, '')
  const address = await addressFor(host, signal)
  signal.throwIfAborted()

  // Connect directly to the checked IP. Only Host, SNI and certificate
  // validation use the original authority. A fresh agent ignores proxy env.
  const client = secure ? https : http
  const options: https.RequestOptions = {
    hostname: address,
    port: secure ? 443 : 80,
    path: url.pathname + url.search,
    agent: new client.Agent({ keepAlive: false, proxyEnv: {} }),
    signal,
    headers: {
      Host: url.host,
      Accept: accept.join(', '),
      'Accept-Encoding': 'identity',
      'User-Agent': 'LinkPreview/1.0',
      ...(range && {
        Range: range.suffixTotal
          ? 'bytes=-' + (range.suffixTotal - range.start)
          : 'bytes=' + range.start + '-' + range.end,
      }),
    },
    ...(secure && {
      servername: isIP(host) ? '' : host,
      rejectUnauthorized: true,
      minVersion: 'TLSv1.2',
      checkServerIdentity: (_, certificate) => checkServerIdentity(host, certificate),
    }),
  }
  return new Promise<IncomingMessage>((resolve, reject) => {
    const req = client.request(options, resolve)
    req.on('error', reject)
    req.end()
  })
}

async function readMedia(response: IncomingMessage, types: string[], limit: number, take = limit) {
  const headers = response.headers
  const mime = headers['content-type']?.split(';', 1)[0].trim().toLowerCase()
  if (
    !mime ||
    !types.includes(mime) ||
    (headers['content-encoding'] ?? 'identity').toLowerCase() !== 'identity' ||
    Number(headers['content-length'] ?? 0) > limit
  )
    unavailable()

  let size = 0
  const chunks: Buffer[] = []
  for await (const chunk of response) {
    if (take < limit && size + chunk.length >= take) {
      // A suffix can include the rest of the file. Close it as soon as
      // the requested chunk is complete, even for an unending body.
      chunks.push(chunk.subarray(0, take - size))
      return { data: Buffer.concat(chunks, take), mime }
    }
    size += chunk.length
    if (size > limit) unavailable()
    chunks.push(chunk)
  }
  if (!size || !response.complete) unavailable()
  return { data: Buffer.concat(chunks, size), mime }
}

async function readVideoRange(response: IncomingMessage, range: VideoRange) {
  const match = /^bytes (\d+)-(\d+)\/(\d+)$/i.exec(response.headers['content-range'] ?? '')
  if (!match) unavailable()
  const start = Number(match[1])
  const end = Number(match[2])
  const total = Number(match[3])
  if (
    start !== range.start ||
    total <= start ||
    total > MAX_STREAM_VIDEO_BYTES ||
    (range.suffixTotal !== undefined && total !== range.suffixTotal) ||
    end !== (range.suffixTotal ? total - 1 : Math.min(range.end, total - 1))
  )
    unavailable()

  const size = Math.min(end, range.end) - start + 1
  if (
    response.headers['content-length'] !== undefined &&
    Number(response.headers['content-length']) !== end - start + 1
  )
    unavailable()
  const media = await readMedia(response, videoTypes, end - start + 1, size)
  if (media.data.length !== size) unavailable()
  // A weak validator cannot establish that two ranges contain bytes from
  // the same representation. Keep only one bounded strong tag, if present.
  const tags = response.headersDistinct.etag
  if (tags?.length === 1 && /^"[\x21\x23-\x7e\x80-\xff]{0,254}"$/.test(tags[0]))
    return { ...media, total, etag: tags[0] }
  return { ...media, total }
}

// Some origins compress HTML even when identity was requested. Bound the
// compressed input too, since a stream can consume bytes without yielding text.
async function* boundedInput(source: AsyncIterable<Buffer>) {
  let size = 0
  for await (const chunk of source) {
    size += chunk.length
    if (size > 512 * 1024) unavailable()
    yield chunk
  }
}

function pageDecoder(encoding = 'identity') {
  switch (encoding.toLowerCase()) {
    case 'identity':
      return
    case 'gzip':
      return createGunzip()
    case 'deflate':
      return createInflate()
    case 'br':
      return createBrotliDecompress()
    default:
      unavailable()
  }
}

async function readPage(response: IncomingMessage, url: URL, signal: AbortSignal) {
  const type = new MIMEType(response.headers['content-type'] ?? '')
  if (!pages.includes(type.essence)) unavailable()
  const charset = type.params.get('charset')?.trim().toLowerCase()
  const decoder = pageDecoder(response.headers['content-encoding'])
  const full = new Error('Page prefix complete')
  const data = Buffer.alloc(pageBytes)
  let size = 0
  const sink = new Writable({
    write(chunk: Buffer, _, done) {
      size += chunk.copy(data, size)
      // Stop the entire pipeline, including the socket, at the decoded limit.
      done(size === pageBytes ? full : null)
    },
  })
  try {
    if (decoder) await pipeline(response, boundedInput, decoder, sink, { signal })
    else await pipeline(response, sink, { signal })
  } catch (error) {
    if (error !== full) throw error
  }
  signal.throwIfAborted()
  if (!size) unavailable()
  return { data: data.subarray(0, size), mime: type.essence, url, ...(charset && { charset }) }
}

async function retrieve<T>(
  url: URL,
  signal: AbortSignal,
  accept: string[],
  read: (response: IncomingMessage, url: URL, signal: AbortSignal) => Promise<T>,
  origin?: string,
  range?: VideoRange,
): Promise<T> {
  try {
    let target = new URL(url.href)
    for (let hops = 0; ; hops++) {
      target.hash = ''
      const response = await request(target, signal, accept, range)
      try {
        if (response.statusCode === 200 || (range && response.statusCode === 206)) {
          if ((response.headers['transfer-encoding'] ?? 'chunked').toLowerCase() !== 'chunked')
            unavailable()
          return await read(response, target, signal)
        }
        if (response.statusCode === 416 && range?.start && !range.suffixTotal)
          throw new HttpError(416, 'Range unavailable.')
        if (
          response.statusCode === 408 ||
          response.statusCode === 429 ||
          (response.statusCode ?? 0) >= 500
        )
          throw new HttpError(503, 'Preview temporarily unavailable.')
        if (!redirects.includes(response.statusCode ?? 0)) unavailable()
        if (hops >= 3 || !response.headers.location) unavailable()
        const next = new URL(response.headers.location, target)
        if (target.protocol === 'https:' && next.protocol !== 'https:') unavailable()
        if (
          origin &&
          !(accept === pages ? pageLink(next.href, origin) : externalLink(next.href, origin))
        )
          unavailable()
        target = next
      } finally {
        response.destroy()
      }
    }
  } catch (error) {
    if (error instanceof HttpError && (error.status === 416 || error.status === 503)) throw error
    // DNS, TLS and HTTP failures can include private URLs and addresses.
    signal.throwIfAborted()
    if (
      error instanceof Error &&
      'code' in error &&
      (error.code === 'ECONNRESET' || error.code === 'ETIMEDOUT')
    )
      throw new HttpError(503, 'Preview temporarily unavailable.')
    unavailable()
  }
}

export async function fetchPreview(
  url: URL,
  signal: AbortSignal,
  origin?: string,
  kind: 'image' | 'video' = 'image',
  range?: VideoRange,
): Promise<{ data: Buffer; mime: string; total?: number; etag?: string }> {
  if (range) {
    const { start, end, suffixTotal } = range
    if (
      kind !== 'video' ||
      !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(end) ||
      start < 0 ||
      end < start ||
      end >= MAX_STREAM_VIDEO_BYTES ||
      end - start >= VIDEO_CHUNK_BYTES ||
      (suffixTotal !== undefined &&
        (!Number.isSafeInteger(suffixTotal) ||
          suffixTotal <= end ||
          suffixTotal > MAX_STREAM_VIDEO_BYTES ||
          start === 0))
    )
      unavailable()
    return retrieve(
      url,
      signal,
      videoTypes,
      (response) => {
        if (response.statusCode === 206)
          return readVideoRange(response, { start, end, suffixTotal })
        // A server ignoring Range can still supply a small, complete video.
        if (start !== 0 || response.headers['content-range'] !== undefined) unavailable()
        return readMedia(response, videoTypes, MAX_VIDEO_BYTES)
      },
      origin,
      { start, end, suffixTotal },
    )
  }
  const types = kind === 'video' ? videoTypes : images
  const limit = kind === 'video' ? MAX_VIDEO_BYTES : MAX_UPLOAD_BYTES
  return retrieve(url, signal, types, (response) => readMedia(response, types, limit), origin)
}

export async function fetchPage(
  url: URL,
  signal: AbortSignal,
  origin?: string,
): Promise<{ data: Buffer; mime: string; url: URL; charset?: string }> {
  return retrieve(url, signal, pages, readPage, origin)
}
