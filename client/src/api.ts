import type { ThemeLibrary } from '../../themes.ts'
import { validUploadUrl } from './uploads.ts'
import type {
  CertificateInfo,
  History,
  Network,
  ScriptFile,
  ScriptInfo,
  Session,
  State,
} from '../../contract.ts'

type Get = {
  session: Session
  state: State
  themes: ThemeLibrary
  history: History
  script: ScriptFile
}

type Post = Record<'setup' | 'login' | 'logout' | 'password', Session> & {
  network: Network
  certificate: CertificateInfo
  themes: ThemeLibrary
  script: ScriptInfo
} & Record<
    | 'join'
    | 'part'
    | 'connect'
    | 'disconnect'
    | 'remove'
    | 'input'
    | 'query'
    | 'read'
    | 'close'
    | 'load'
    | 'delete-script',
    { ok: true }
  >

export class ApiError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export function errorText(error: unknown): string {
  return error instanceof ApiError
    ? error.message
    : 'Couldn’t reach EPIC. Check your connection and try again.'
}

async function fetchApi(path: string, options: RequestInit): Promise<Response> {
  const response = await fetch('/api/' + path, {
    cache: 'no-store',
    credentials: 'same-origin',
    redirect: 'error',
    ...options,
  })
  if (!response.ok) {
    if (response.status === 401 && path !== 'login' && path !== 'setup' && path !== 'password') {
      window.dispatchEvent(new Event('epic:expired'))
    }
    const details: unknown = await response.json().catch(() => null)
    const reason =
      details &&
      typeof details === 'object' &&
      'error' in details &&
      typeof details.error === 'string'
        ? details.error
        : 'EPIC couldn’t complete this request. Try again.'
    throw new ApiError(response.status, reason)
  }
  return response
}

async function request<T>(path: string, options: RequestInit): Promise<T> {
  return (await fetchApi(path, options)).json()
}

export function get<K extends keyof Get>(
  path: K,
  params?: Record<string, string>,
  signal?: AbortSignal,
) {
  const suffix = params ? '?' + new URLSearchParams(params).toString() : ''
  return request<Get[K]>(path + suffix, { signal: signal ?? AbortSignal.timeout(15000) })
}

export function post<K extends keyof Post>(path: K, payload: object = {}) {
  return request<Post[K]>(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(30000),
  })
}

export async function uploadImage(image: Blob) {
  const result = await request<{ url?: unknown }>('upload', {
    method: 'POST',
    headers: { 'Content-Type': image.type },
    body: image,
    signal: AbortSignal.timeout(60000),
  })
  if (!validUploadUrl(result?.url, location.origin))
    throw new ApiError(502, 'The upload returned an invalid image link.')
  return result.url
}

export async function previewImage(url: string, signal: AbortSignal): Promise<Blob | undefined> {
  const response = await fetchApi('preview', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(45000)]),
  })
  if (response.status !== 200) return
  const image = await response.blob()
  if (image.size && /^image\/(png|jpeg|webp|gif)$/.test(image.type)) return image
  return undefined
}
