import type { IncomingMessage, ServerResponse } from 'node:http'
import { check, HttpError, object } from './validation.ts'

export function json(response: ServerResponse, data: unknown, status = 200) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  response.end(JSON.stringify(data))
}

export function contentType(request: IncomingMessage) {
  return request.headers['content-type']?.split(';', 1)[0].trim().toLowerCase() ?? ''
}

export async function bytesOf(request: IncomingMessage, limit: number) {
  check(!request.headers['content-encoding'], 'Content encoding is not supported.', 415)
  check(Number(request.headers['content-length'] ?? 0) <= limit, 'Request is too large.', 413)
  const parts: Buffer[] = []
  let length = 0
  for await (const chunk of request) {
    length += chunk.length
    check(length <= limit, 'Request is too large.', 413)
    parts.push(chunk)
  }
  return Buffer.concat(parts, length)
}

export async function bodyOf(request: IncomingMessage, limit: number) {
  check(contentType(request) === 'application/json', 'Send a JSON request.', 415)
  const bytes = await bytesOf(request, limit)
  try {
    return object(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)))
  } catch {
    throw new HttpError(400, 'Invalid JSON request.')
  }
}

export function bodyLimit(path: string) {
  return path === '/api/script' || path === '/api/trial'
    ? 1024 * 1024
    : path === '/api/themes'
      ? 96 * 1024
      : 32 * 1024
}
