import { readdirSync, readFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { bodyOf, json } from './json.ts'
import { check, HttpError } from './validation.ts'
import { publicOrigin } from './origin.ts'
import { Previews } from './previews.ts'
import type { fetchPage, fetchPreview } from './preview-fetch.ts'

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

export interface WebOptions {
  origin: string
  publicDir?: string
  fetchPreview?: typeof fetchPreview
  fetchPage?: typeof fetchPage
}

type Handler = (request: IncomingMessage, response: ServerResponse, url: URL) => Promise<void>

export function createHttp(
  options: WebOptions,
  health: () => void | Promise<void>,
  authenticated: (request: IncomingMessage) => boolean | Promise<boolean>,
  route?: Handler,
) {
  const origin = publicOrigin(options.origin)
  const files = options.publicDir
    ? assets(options.publicDir)
    : new Map<string, { data: Buffer; mime: string }>()

  const previews = new Previews(origin.origin, options.fetchPreview, options.fetchPage)
  let closing = false

  async function handle(request: IncomingMessage, response: ServerResponse) {
    headers(response)
    check(!closing, 'Shutting down.', 503)
    const get = request.method === 'GET' || request.method === 'HEAD'
    check(get || request.method === 'POST', 'Unsupported method.', 405)
    const url = new URL(request.url ?? '/', origin)
    const path = url.pathname
    if (get && path === '/healthz') {
      await health()
      return json(response, { ok: true })
    }
    check(
      request.headers.host === origin.host && url.origin === origin.origin,
      'Unexpected host.',
      403,
    )

    if (get && path.startsWith('/uploads/')) {
      if (route) return route(request, response, url)
      throw new HttpError(404, 'Not found.')
    }
    if (get && !path.startsWith('/api/')) {
      const file = files.get(path === '/' ? '/index.html' : path)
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

    const video = get && path === '/api/preview' ? url.searchParams.get('video') : null
    if (
      video !== null ||
      (!get && ['/api/preview', '/api/link-preview', '/api/link-thumbnail'].includes(path))
    ) {
      const active = async () =>
        !closing &&
        !response.destroyed &&
        (await authenticated(request)) &&
        !closing &&
        !response.destroyed
      check(await active(), 'Sign in to continue.', 401)
      if (video !== null) return previews.videos.serve(video, request, response, active)
      const { url: raw } = await bodyOf(request, 32 * 1024)
      const result =
        path === '/api/link-preview'
          ? await previews.page(raw, active)
          : path === '/api/link-thumbnail'
            ? await previews.thumbnail(raw, active)
            : await previews.get(raw, active, request.headers.cookie)
      check(await active(), 'Sign in to continue.', 401)
      if (!result) {
        response.writeHead(204).end()
        return
      }
      if (!('data' in result)) return json(response, result)
      response.setHeader('Content-Type', result.mime)
      response.setHeader('Content-Length', result.data.length)
      response.setHeader('Content-Security-Policy', "default-src 'none'; sandbox")
      response.end(result.data)
      return
    }
    if (route) return route(request, response, url)
    throw new HttpError(404, 'Not found.')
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
  return { server, close }
}
