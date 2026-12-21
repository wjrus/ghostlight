import { Resolver } from 'node:dns/promises'
import http, { type IncomingMessage } from 'node:http'
import https from 'node:https'
import { isIP } from 'node:net'
import { checkServerIdentity } from 'node:tls'
import { MAX_UPLOAD_BYTES, previewHost } from '../contract.ts'
import { publicAddress } from './transport.ts'
import { HttpError } from './validation.ts'

const images = ['image/png', 'image/jpeg', 'image/webp', 'image/gif']
const redirects = [301, 302, 303, 307, 308]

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

async function request(url: URL, signal: AbortSignal) {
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
    headers: { Host: url.host, Accept: images.join(', '), 'Accept-Encoding': 'identity' },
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

async function readImage(response: IncomingMessage) {
  const headers = response.headers
  const mime = headers['content-type']?.split(';', 1)[0].trim().toLowerCase()
  if (
    response.statusCode !== 200 ||
    !mime ||
    !images.includes(mime) ||
    (headers['content-encoding'] ?? 'identity').toLowerCase() !== 'identity' ||
    (headers['transfer-encoding'] ?? 'chunked').toLowerCase() !== 'chunked' ||
    Number(headers['content-length'] ?? 0) > MAX_UPLOAD_BYTES
  )
    unavailable()

  let size = 0
  const chunks: Buffer[] = []
  for await (const chunk of response) {
    size += chunk.length
    if (size > MAX_UPLOAD_BYTES) unavailable()
    chunks.push(chunk)
  }
  if (!size || !response.complete) unavailable()
  return { data: Buffer.concat(chunks, size), mime }
}

export async function fetchPreview(
  url: URL,
  signal: AbortSignal,
): Promise<{ data: Buffer; mime: string }> {
  try {
    let target = new URL(url.href)
    for (let hops = 0; ; hops++) {
      const response = await request(target, signal)
      try {
        if (!redirects.includes(response.statusCode ?? 0)) return await readImage(response)
        if (hops >= 3 || !response.headers.location) unavailable()
        const next = new URL(response.headers.location, target)
        if (target.protocol === 'https:' && next.protocol !== 'https:') unavailable()
        target = next
      } finally {
        response.destroy()
      }
    }
  } catch {
    // DNS, TLS and HTTP failures can include private URLs and addresses.
    signal.throwIfAborted()
    unavailable()
  }
}
