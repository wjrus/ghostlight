import { readdirSync, readFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { bodyOf, json } from './json.ts'
import { peerPath } from '../contract.ts'
import { check, HttpError } from './validation.ts'
import { publicOrigin } from './origin.ts'

const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
}

function assets(directory: string) {
  const files = new Map<string, { data: Buffer; mime: string }>()
  for (const name of readdirSync(directory, { recursive: true, encoding: 'utf8' })) {
    const mime = types[extname(name)]
    if (mime) files.set('/' + name, { mime, data: readFileSync(join(directory, name)) })
  }
  return files
}

function headers(response: ServerResponse) {
  response.setHeader('Cache-Control', 'no-store')
  response.setHeader(
    'Content-Security-Policy',
    "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; font-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; manifest-src 'self'",
  )
  response.setHeader('X-Content-Type-Options', 'nosniff')
  response.setHeader('X-Frame-Options', 'DENY')
  response.setHeader('Referrer-Policy', 'no-referrer')
  response.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
  response.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
  response.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()')
}

// A browser may open the loopback IP shown by Docker instead of localhost
// (or vice versa). Keep the 403 and offer only the configured local URL.
function wrongLoopbackAddress(request: IncomingMessage, origin: URL) {
  if (request.method !== 'GET' || request.url !== '/') return false
  if (!request.headers.accept?.includes('text/html')) return false
  const alias = new URL(origin)
  if (origin.hostname === 'localhost') alias.hostname = '127.0.0.1'
  else if (origin.hostname === '127.0.0.1') alias.hostname = 'localhost'
  else return false
  return request.headers.host === alias.host
}

export type Handler = (
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
) => Promise<void>

export function createSite(
  options: {
    origin: string
    publicDir?: string
    communityOrigin?: string
    memberFile?: Handler
    peerMessage?: (message: Record<string, unknown>) => Promise<unknown>
  },
  health: () => void | Promise<void>,
  route: Handler,
) {
  const primary = publicOrigin(options.origin)
  const community = options.communityOrigin ? publicOrigin(options.communityOrigin) : undefined
  if (community && community.protocol !== primary.protocol)
    throw new Error('Both Ghostlight origins must use the same protocol.')
  const files = options.publicDir
    ? assets(options.publicDir)
    : new Map<string, { data: Buffer; mime: string }>()
  const chatOnly = files.has('/chat.html') && !files.has('/index.html')

  let closing = false

  async function handle(request: IncomingMessage, response: ServerResponse) {
    headers(response)
    check(!closing, 'Shutting down.', 503)
    const get = request.method === 'GET' || request.method === 'HEAD'
    check(get || request.method === 'POST', 'Unsupported method.', 405)
    // Select one configured origin by Host and check Origin against that
    // exact choice. An alias never authorizes requests across the two sites.
    const origin = community && request.headers.host === community.host ? community : primary
    const url = new URL(request.url ?? '/', origin)
    const path = url.pathname
    if (get && path === '/healthz') {
      await health()
      return json(response, { ok: true })
    }
    if (wrongLoopbackAddress(request, origin)) {
      response.writeHead(403, { 'Content-Type': types['.html'] })
      response.end(`<!doctype html>
<html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="dark light">
<title>Open Ghostlight at its local address</title>
<main><h1>Open Ghostlight at its local address</h1>
<p>Your browser treats localhost and 127.0.0.1 as separate sites.
Use the address configured for this installation to keep your sign-in working.</p>
<p><a href="${origin.origin}/">Open ${origin.origin}</a></p></main></html>`)
      return
    }
    check(
      request.headers.host === origin.host && url.origin === origin.origin,
      'Unexpected host.',
      403,
    )

    // Only the optional community gateway installs this machine endpoint.
    // No session or browser headers cross into the signed peer protocol.
    if (options.peerMessage && request.url === peerPath) {
      check(request.method === 'POST', 'Unsupported method.', 405)
      const h = request.headersDistinct
      check(
        h.host?.length === 1 && !h.origin && !h.cookie && !h.authorization && !h['sec-fetch-site'],
        'Invalid peer headers.',
        403,
      )
      check(h['content-type']?.length === 1, 'Invalid peer message.', 415)
      return json(response, await options.peerMessage(await bodyOf(request, 64 * 1024)))
    }
    if (get && path.startsWith('/uploads/')) return route(request, response, url)
    if (get && path.startsWith('/shared/') && options.memberFile)
      return options.memberFile(request, response, url)
    if (get && !path.startsWith('/api/')) {
      // The shared proxy serves /chat and its hashed assets from the same frontend.
      if (chatOnly && (path === '/' || path === '/index.html')) {
        response.writeHead(302, { Location: '/chat' + url.search })
        response.end()
        return
      }
      const asset = path === '/chat' || path === '/chat/' ? '/chat.html' : path
      const file = files.get(asset === '/' ? '/index.html' : asset)
      check(file, 'Not found.', 404)
      response.setHeader('Content-Type', file.mime)
      if (path.startsWith('/assets/'))
        response.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
      response.setHeader('Content-Length', file.data.length)
      response.end(file.data)
      return
    }
    const site = request.headers['sec-fetch-site']
    check(!site || site === 'same-origin' || site === 'none', 'Cross-site request denied.', 403)
    check(
      (get && !request.headers.origin) || request.headers.origin === origin.origin,
      'Invalid request origin.',
      403,
    )

    return route(request, response, url)
  }

  const server = createServer(
    { requestTimeout: 20_000, headersTimeout: 10_000 },
    (request, response) => {
      void handle(request, response).catch((error: unknown) => {
        if (response.headersSent) return response.destroy()
        if (error instanceof HttpError)
          return json(response, { error: error.message }, error.status)
        // No URLs, credential-bearing errors, request bodies or chat text in logs.
        console.error('Request failed.', error instanceof Error ? error.name : 'Unknown error')
        json(response, { error: 'The request could not be completed.' }, 500)
      })
    },
  )
  server.maxConnections = 128

  async function close() {
    closing = true
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
  return {
    server,
    close,
    get closing() {
      return closing
    },
  }
}
