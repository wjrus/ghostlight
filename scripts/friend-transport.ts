import { createPublicKey } from 'node:crypto'
import { Resolver } from 'node:dns/promises'
import { once } from 'node:events'
import { createServer, type IncomingMessage } from 'node:http'
import https from 'node:https'
import { isIPv4 } from 'node:net'
import tls from 'node:tls'
import { peerPath as path, previewHost, validHost } from '../contract.ts'
import { bodyOf, json } from '../server/json.ts'
import { onPublicAddress, publicAddress } from '../server/transport.ts'
import { check, HttpError } from '../server/validation.ts'

const bytes = 64 * 1024

function publicName(host: string) {
  return typeof host === 'string' && host === host.toLowerCase() && previewHost(host)
}

function encode(value: unknown) {
  const body = Buffer.from(JSON.stringify(value))
  check(body.length <= bytes, 'Message too large.', 413)
  return body
}

// A signed request may consume an invitation. Resolve once and make at most
// one POST, even if DNS lists several addresses or the connection drops.
export async function exchange(host: string, payload: unknown): Promise<unknown> {
  try {
    check(publicName(host), 'Invalid peer.')
    const data = encode(payload)
    const signal = AbortSignal.timeout(8000)
    // The resolver's lookup itself has no AbortSignal parameter.
    const address = await Promise.race([
      onPublicAddress(host, signal, async (ip) => ip),
      once(signal, 'abort').then(() => signal.throwIfAborted()),
    ])
    if (!address) throw new Error()
    const response = await new Promise<IncomingMessage>((resolve, reject) => {
      const request = https.request(
        {
          hostname: address,
          servername: host,
          port: 443,
          method: 'POST',
          path,
          agent: new https.Agent({ keepAlive: false, proxyEnv: {} }),
          signal,
          minVersion: 'TLSv1.2',
          rejectUnauthorized: true,
          checkServerIdentity: (_, certificate) => tls.checkServerIdentity(host, certificate),
          headers: {
            Host: host,
            'Content-Type': 'application/json',
            'Content-Length': data.length,
            Accept: 'application/json',
            'Accept-Encoding': 'identity',
          },
        },
        resolve,
      )
      request.once('error', reject)
      request.once('close', () => reject(new Error('Connection closed.')))
      request.end(data)
    })
    try {
      if (response.statusCode !== 200) throw new Error()
      return await bodyOf(response, bytes)
    } finally {
      response.destroy()
    }
  } catch {
    // DNS, TLS and parser errors may contain remote data or credentials.
    throw new Error('Could not exchange a message with the coordinator.')
  }
}

// The reverse proxy supplies TLS. Allow only the local proxy and one fixed
// machine endpoint here. The handler verifies signatures and permissions.
export function api(host: string, handle: (payload: unknown) => unknown) {
  check(validHost(host) && host === host.toLowerCase(), 'Invalid coordinator name.')
  const recent: number[] = []
  const server = createServer(
    {
      requestTimeout: 10_000,
      headersTimeout: 5000,
      connectionsCheckingInterval: 1000,
      maxHeaderSize: 8192,
    },
    async (request, response) => {
      response.setHeader('Connection', 'close')
      response.setHeader('Cache-Control', 'no-store')
      response.setHeader('X-Content-Type-Options', 'nosniff')
      const deny = (status: number) => json(response, { error: 'Peer request rejected.' }, status)
      const now = performance.now()
      while (recent.length && now - recent[0] >= 60_000) recent.shift()
      if (recent.length >= 120) return deny(429)
      recent.push(now)

      const ip = request.socket.remoteAddress
      const headers = request.headersDistinct
      if (
        typeof server.address() !== 'string' &&
        ip !== '127.0.0.1' &&
        ip !== '::1' &&
        ip !== '::ffff:127.0.0.1'
      )
        return deny(403)
      if (headers.host?.length !== 1 || headers.host[0] !== host || request.url !== path)
        return deny(404)
      if (request.method !== 'POST') return deny(405)
      if (headers.cookie || headers.authorization || headers.origin || headers['sec-fetch-site'])
        return deny(403)
      if (headers['content-type']?.length !== 1 || headers['content-encoding']) return deny(415)
      let input: unknown
      try {
        input = await bodyOf(request, bytes)
      } catch (error) {
        return deny(error instanceof HttpError ? error.status : 400)
      }
      try {
        const result = encode(await handle(input))
        response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
        response.end(result)
      } catch {
        deny(400)
      }
    },
  )
  server.maxConnections = 16
  server.maxRequestsPerSocket = 1
  server.setTimeout(10_000)
  return server
}

// Measure just the TLS handshake to an approved hub. Its long-lived link
// certificate is self-signed. Only a matching SPKI counts as reachable. Never
// present a client key, send IRC commands or reuse this diagnostic socket.
export async function probe(peer: {
  name: string
  key: string
}): Promise<{ address: string; ms?: number } | undefined> {
  const { name, key } = peer
  if (!publicName(name) || typeof key !== 'string' || key.length > 1024) return
  const signal = AbortSignal.timeout(4000)
  const resolver = new Resolver({ timeout: 1500, tries: 1 })
  const cancel = () => resolver.cancel()
  let address: string | undefined
  try {
    const pin = createPublicKey({ key: Buffer.from(key, 'base64'), type: 'spki', format: 'der' })
    if (pin.export({ type: 'spki', format: 'der' }).toString('base64') !== key) return
    signal.addEventListener('abort', cancel, { once: true })
    const records = await resolver.resolve4(name)
    address = records.find((ip) => isIPv4(ip) && publicAddress(ip))
    if (!address) return
  } catch {
    return
  } finally {
    signal.removeEventListener('abort', cancel)
  }
  try {
    signal.throwIfAborted()
    const start = performance.now()
    const socket = tls.connect({
      host: address,
      port: 6900,
      servername: name,
      minVersion: 'TLSv1.2',
      rejectUnauthorized: false,
    })
    try {
      await once(socket, 'secureConnect', { signal })
      const cert = socket.getPeerX509Certificate()
      if (cert?.publicKey.export({ type: 'spki', format: 'der' }).toString('base64') === key)
        return { address, ms: Math.max(1, Math.round(performance.now() - start)) }
    } finally {
      socket.destroy()
    }
  } catch {
    // An offline approved hub can still be assigned a public link address.
  }
  return { address }
}
