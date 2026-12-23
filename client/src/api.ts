import { MAX_VIDEO_BYTES, videoTypes, type LinkCard } from '../../previews.ts'
import type {
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/browser'
import type { ThemeLibrary } from '../../themes.ts'
import { MAX_PASTE_BYTES, pasteName } from '../../contract.ts'
import { apiRoot } from './routes.ts'
import { uploadPrefix, validUploadUrl } from './uploads.ts'
import type {
  AccountPreferences,
  BackupTimes,
  CertificateInfo,
  Friends,
  History,
  Hosting,
  Moderation,
  Network,
  ReadingList,
  Personal,
  WatchList,
  ScriptFile,
  ScriptInfo,
  Trial,
  Session,
  SecurityInfo,
  State,
  SystemHealth,
  UploadInfo,
} from '../../contract.ts'

type Get = {
  friends: Friends
  hosting: Hosting
  moderation: Moderation
  session: Session
  security: SecurityInfo
  health: SystemHealth
  backup: BackupTimes & { canRestore: boolean }
  state: State
  themes: ThemeLibrary
  history: History
  search: History
  watches: WatchList
  personal: Personal
  reading: ReadingList
  'script-versions': { versions: ScriptInfo[] }
  'input-status': { accepted: boolean }
  push: { publicKey: string; enabled: boolean }
  script: ScriptFile
  uploads: { uploads: UploadInfo[] }
  pastes: { pastes: UploadInfo[] }
}

type Post = Record<
  | 'setup'
  | 'guest'
  | 'signup'
  | 'register'
  | 'login'
  | 'logout'
  | 'password'
  | 'activity'
  | 'passkey',
  Session
> & {
  friends: Friends
  hosting: Hosting
  moderation: Moderation
  privacy: { removed: number }
  'private-stream': { ticket: string }
  security: SecurityInfo
  'add-passkey': SecurityInfo
  'passkey-options': PublicKeyCredentialRequestOptionsJSON
  'add-passkey-options': PublicKeyCredentialCreationOptionsJSON
  watches: WatchList
  personal: Personal
  reading: ReadingList
  push: { enabled: boolean }
  preferences: AccountPreferences
  network: Network
  local: Network
  rename: Network
  certificate: CertificateInfo
  themes: ThemeLibrary
  trial: Trial
  script: ScriptInfo
} & Record<
    | 'join'
    | 'part'
    | 'connect'
    | 'restart'
    | 'disconnect'
    | 'remove'
    | 'input'
    | 'query'
    | 'read'
    | 'close'
    | 'load'
    | 'expire-upload'
    | 'prune-files'
    | 'expire-paste'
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
    : 'Couldn’t reach Ghostlight. Check your connection and try again.'
}

let checkingSession: Promise<Session | undefined> | undefined
let identity: string | undefined

export function setRequestIdentity(value?: string) {
  identity = value
}

async function sessionExpired(path: string): Promise<boolean> {
  if (['session', 'login', 'setup', 'password', 'hosting', 'friends', 'moderation'].includes(path))
    return false
  if (!identity && !['activity', 'preview', 'link-preview', 'link-thumbnail'].includes(path))
    return true
  // A preview may have left with the old cookie before a password change.
  // Never reuse its response. Only a fresh session check can sign this tab out.
  checkingSession ??= get('session')
    .catch(() => undefined)
    .finally(() => {
      checkingSession = undefined
    })
  const session = await checkingSession
  return !!session && (!session.authenticated || session.stage?.identity !== identity)
}

async function fetchApi(path: string, options: RequestInit): Promise<Response> {
  const workspace = identity
  const response = await fetch(apiRoot() + path, {
    cache: 'no-store',
    credentials: 'same-origin',
    redirect: 'error',
    ...options,
    headers: workspace
      ? { ...options.headers, 'X-Ghostlight-Identity': workspace }
      : options.headers,
  })
  if (workspace !== identity) throw new ApiError(401, 'This session has ended.')
  if (!response.ok) {
    if (
      response.status === 401 &&
      (await sessionExpired(path)) &&
      workspace === identity &&
      !options.signal?.aborted
    ) {
      window.dispatchEvent(new Event('ghostlight:expired'))
    }
    const details: unknown = await response.json().catch(() => null)
    const reason =
      details &&
      typeof details === 'object' &&
      'error' in details &&
      typeof details.error === 'string'
        ? details.error
        : 'Ghostlight couldn’t complete this request. Try again.'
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
    keepalive: path === 'preferences',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(30000),
  })
}

export async function exportBackup(password: string, passphrase: string, history: boolean) {
  const response = await fetchApi('backup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password, passphrase, history }),
    signal: AbortSignal.timeout(90000),
  })
  if (response.headers.get('Content-Type') !== 'application/octet-stream')
    throw new ApiError(502, 'Backup unavailable.')
  return response.blob()
}

export function importBackup(password: string, passphrase: string, confirm: string, file: File) {
  return request<{ ok: boolean; loaded: boolean }>('restore', {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: new Blob([JSON.stringify({ password, passphrase, confirm }) + '\n', file]),
    signal: AbortSignal.timeout(90000),
  })
}

export function pasteLink(name: string, shareId?: string) {
  if (!pasteName.test(name)) throw new ApiError(502, 'Invalid paste link.')
  return uploadPrefix(location.origin, shareId) + 'p/' + name.slice(0, -4)
}

export async function createPaste(text: string, hours = 24, shareId?: string) {
  if (/[\uD800-\uDFFF]/u.test(text) || !text.trim())
    throw new ApiError(400, 'Enter valid text to share.')
  if (new TextEncoder().encode(text).length > MAX_PASTE_BYTES)
    throw new ApiError(413, 'Paste exceeds 128 KiB.')
  const result = await request<{ url?: unknown }>('paste', {
    method: 'POST',
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'X-Ghostlight-Lifetime': String(hours),
    },
    body: text,
    signal: AbortSignal.timeout(30000),
  })
  const prefix = uploadPrefix(location.origin, shareId)
  const url = result?.url
  if (
    typeof url !== 'string' ||
    !url.startsWith(prefix) ||
    !pasteName.test(url.slice(prefix.length))
  )
    throw new ApiError(502, 'The server returned an invalid paste link.')
  return pasteLink(url.slice(prefix.length), shareId)
}

export async function uploadImage(image: Blob, hours = 720, shareId?: string) {
  const result = await request<{ url?: unknown }>('upload', {
    method: 'POST',
    headers: { 'Content-Type': image.type, 'X-Ghostlight-Lifetime': String(hours) },
    body: image,
    signal: AbortSignal.timeout(60000),
  })
  if (!validUploadUrl(result?.url, location.origin, shareId))
    throw new ApiError(502, 'The upload returned an invalid image link.')
  return result.url
}

// Leave room in the proxy queue for other tabs. Rapid scrolling can cancel a
// waiting preview before it ever sends a request, including its URL.
let activePreviews = 0
const waitingPreviews = new Set<() => void>()

async function fetchPreview(
  path: 'preview' | 'link-preview' | 'link-thumbnail',
  url: string,
  signal: AbortSignal,
) {
  const pending = AbortSignal.any([signal, AbortSignal.timeout(45000)])
  pending.throwIfAborted()
  if (activePreviews < 4) activePreviews++
  else
    await new Promise<void>((resolve, reject) => {
      function start() {
        pending.removeEventListener('abort', cancel)
        resolve()
      }
      function cancel() {
        waitingPreviews.delete(start)
        reject(pending.reason)
      }
      waitingPreviews.add(start)
      pending.addEventListener('abort', cancel, { once: true })
    })
  try {
    pending.throwIfAborted()
    return await fetchApi(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
      signal: pending,
    })
  } finally {
    const next = waitingPreviews.values().next().value
    if (next) {
      waitingPreviews.delete(next)
      next()
    } else activePreviews--
  }
}

export async function previewPage(url: string, signal: AbortSignal): Promise<LinkCard | undefined> {
  const response = await fetchPreview('link-preview', url, signal)
  if (response.status !== 200) return
  const card: unknown = await response.json()
  if (!card || typeof card !== 'object') return
  const { title, description, thumbnail } = card as Partial<LinkCard>
  if (
    typeof title !== 'string' ||
    typeof description !== 'string' ||
    typeof thumbnail !== 'boolean'
  )
    return
  const plain = (text: string) => text.replace(/[\p{Cc}\p{Bidi_Control}]/gu, ' ').trim()
  const result = { title: plain(title), description: plain(description), thumbnail }
  return result.title || result.description ? result : undefined
}

export async function previewVideo(
  url: string,
  signal: AbortSignal,
): Promise<Blob | string | undefined> {
  const response = await fetchPreview('preview', url, signal)
  if (response.status !== 200) return
  const type = response.headers.get('content-type') ?? ''
  const ticket = type.split(';', 1)[0]?.trim().toLowerCase() === 'application/json'
  if (
    (!ticket && !videoTypes.includes(type)) ||
    Number(response.headers.get('content-length')) > MAX_VIDEO_BYTES
  ) {
    await response.body?.cancel()
    return
  }
  if (ticket) {
    // Build the media URL here so the native player can only request our proxy.
    const result: unknown = await response.json().catch(() => undefined)
    if (
      result &&
      typeof result === 'object' &&
      Object.keys(result).length === 1 &&
      'video' in result &&
      typeof result.video === 'string' &&
      /^[A-Za-z0-9_-]{32}$/.test(result.video)
    )
      return apiRoot() + 'preview?video=' + result.video
    return
  }
  const video = await response.blob()
  return video.size && video.size <= MAX_VIDEO_BYTES ? video : undefined
}

export async function previewImage(
  url: string,
  signal: AbortSignal,
  path: 'preview' | 'link-thumbnail' = 'preview',
): Promise<Blob | undefined> {
  const response = await fetchPreview(path, url, signal)
  if (response.status !== 200) return
  const image = await response.blob()
  if (image.size && /^image\/(png|jpeg|webp|gif)$/.test(image.type)) return image
  return undefined
}
