import { Agent, get } from 'node:http'
import { createHttp, type WebOptions } from './http.ts'
import { publicOrigin } from './origin.ts'
import { check } from './validation.ts'

const agent = new Agent({ keepAlive: true, maxSockets: 8, maxFreeSockets: 4, proxyEnv: {} })

// Only the existing session service can authenticate the browser. Never
// forward a URL, a chat message, or arbitrary client headers to this endpoint.
async function session(backend: URL, host: string, cookie = '') {
  return new Promise<boolean>((resolve, reject) => {
    const request = get(
      new URL('/api/session', backend),
      {
        agent,
        headers: { Host: host, Cookie: cookie },
        signal: AbortSignal.timeout(3000),
      },
      (response) => {
        let body = ''
        response.setEncoding('utf8')
        response.on('data', (chunk: string) => {
          body += chunk
          if (body.length > 1024) response.destroy(new Error('Invalid session response'))
        })
        response.on('error', reject)
        response.on('end', () => {
          try {
            const status = JSON.parse(body)
            check(
              response.statusCode === 200 && typeof status.authenticated === 'boolean',
              'Session service unavailable.',
              503,
            )
            resolve(status.authenticated)
          } catch (error) {
            reject(error)
          }
        })
      },
    )
    request.on('error', reject)
  })
}

export function createFrontend(options: WebOptions, backend = new URL('http://web:8080')) {
  const host = publicOrigin(options.origin).host
  return createHttp(
    options,
    async () => {
      await session(backend, host)
    },
    (request) => Boolean(request.headers.cookie) && session(backend, host, request.headers.cookie),
  )
}
