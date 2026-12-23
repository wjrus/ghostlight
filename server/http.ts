import type { IncomingMessage, ServerResponse } from 'node:http'
import { createSite, type Handler } from './http-site.ts'
import { bodyOf, json } from './json.ts'
import { check, HttpError } from './validation.ts'
import { publicOrigin } from './origin.ts'
import { Previews } from './previews.ts'
import type { fetchPage, fetchPreview } from './preview-fetch.ts'

export interface WebOptions {
  origin: string
  communityOrigin?: string
  publicDir?: string
  fetchPreview?: typeof fetchPreview
  fetchPage?: typeof fetchPage
}

export function previewRequest(method: string | undefined, url: URL) {
  const path = url.pathname
  if (
    method === 'POST' &&
    ['/api/preview', '/api/link-preview', '/api/link-thumbnail'].includes(path)
  )
    return { path }
  if ((method === 'GET' || method === 'HEAD') && path === '/api/preview') {
    const video = url.searchParams.get('video')
    if (video !== null) return { path, video }
  }
}

// Both gateways supply their own session check and cache. Keep validation,
// ticket binding and response headers identical at the two entry points.
export async function servePreview(
  service: Previews,
  request: IncomingMessage,
  response: ServerResponse,
  { path, video }: NonNullable<ReturnType<typeof previewRequest>>,
  active: () => Promise<boolean>,
) {
  check(await active(), 'Sign in to continue.', 401)
  if (video !== undefined) return service.videos.serve(video, request, response, active)
  const { url: raw } = await bodyOf(request, 32 * 1024)
  const result =
    path === '/api/link-preview'
      ? await service.page(raw, active)
      : path === '/api/link-thumbnail'
        ? await service.thumbnail(raw, active)
        : await service.get(raw, active, request.headers.cookie)
  check(await active(), 'Sign in to continue.', 401)
  if (!result) {
    response.writeHead(204).end()
    return
  }
  if (!('data' in result)) return json(response, result)
  const release = service.reserve(result.data.length)
  if (release) {
    response.once('close', release)
    response.setTimeout(30_000, () => response.destroy())
  }
  response.setHeader('Content-Type', result.mime)
  response.setHeader('Content-Length', result.data.length)
  response.setHeader('Content-Security-Policy', "default-src 'none'; sandbox")
  response.end(result.data)
}

export function createHttp(
  options: WebOptions,
  health: () => void | Promise<void>,
  authenticated: (request: IncomingMessage) => boolean | Promise<boolean>,
  route?: Handler,
) {
  const origin = publicOrigin(options.origin)
  const previews = new Previews(origin.origin, options.fetchPreview, options.fetchPage)
  const community =
    options.communityOrigin && options.communityOrigin !== origin.origin
      ? new Previews(options.communityOrigin, options.fetchPreview, options.fetchPage)
      : previews
  const authenticatedRoute: Handler = async (request, response, url) => {
    const preview = previewRequest(request.method, url)
    if (preview) {
      const service = url.origin === origin.origin ? previews : community
      const active = async () =>
        !site.closing &&
        !response.destroyed &&
        (await authenticated(request)) &&
        !site.closing &&
        !response.destroyed
      return servePreview(service, request, response, preview, active)
    }
    if (route) return route(request, response, url)
    throw new HttpError(404, 'Not found.')
  }
  const site = createSite(options, health, authenticatedRoute)
  return site
}
