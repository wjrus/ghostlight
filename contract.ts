import { validHost } from './irc-rules.ts'
export { ircPorts, validChannel, validHost, validNick, validScriptName } from './irc-rules.ts'

// Shared API. Timestamps are milliseconds since Unix epoch. JSON errors have
// {error: string}. Send JSON with Content-Type: application/json except for raw uploads.
// No auth headers. The browser sends the HttpOnly session cookie.
// GET /api/stream-key -> {key: string}, scoped to one authenticated browser session.
// GET /api/events?sync=1&cursor=new opens a resumable stream. Reconnect with
// the last received cursor. A missing replay window yields a fresh state.
// POST /api/restart {networkId, connectedAt} reconnects only the selected network.
// GET /api/session -> Session. Unauthenticated protected requests return 401.
// POST /api/setup {code,password}, /api/login {password}, /api/logout {},
// /api/password {currentPassword,password} -> Session (new password >= 12 chars).
// A first-run link may contain #setup=CODE. Consume and clear that fragment.

export interface Session {
  // Present for the owner of an instance with local IRC hosting configured.
  hosting?: boolean
  // Present on a public server, even before joining. identity is an opaque
  // workspace identifier used to reject stale tabs, never a bearer token.
  stage?: {
    serverIdentity?: Omit<ServerIdentity, 'motd'>
    networkId: string
    localOnly: boolean
    ownerLogin?: boolean
    website?: boolean
    scripts?: boolean
    features?: MemberFeatures
    shareId?: string
    friends?: boolean
    enabled: boolean
    signup: boolean
    account?: string
    identity?: string
  }
  authenticated: boolean
  needsSetup: boolean
  idle?: { minutes: number; remainingMs: number }
}

// Owner-only GET /api/moderation and POST /api/moderation with a
// ModerationChange. IDs cannot be used as session tokens.
export interface PublicPerson {
  id: string
  direct?: boolean
  account?: string
  nick?: string
  status: 'online' | 'connecting' | 'offline'
  signedIn: boolean
  connectedAt?: number
  banned: boolean
}

export interface PublicBan {
  id: string
  kind: 'account' | 'address'
  name: string
  createdAt: number
}

export interface Moderation {
  people: PublicPerson[]
  bans: PublicBan[]
}

export interface ModerationChange {
  action: 'kick' | 'ban' | 'unban'
  id: string
}

// POST endpoint for signed peer messages only.
export const peerPath = '/.well-known/ghostlight-friends'

// Owner-only GET /api/friends and POST /api/friends (FriendChange).
// Members excludes self. Live holds observed IRC names, including indirect
// links. An absent live list means the current topology is unknown.
export type FriendChange =
  | { action: 'enable' | 'disable' | 'cancel' }
  | { action: 'request' | 'remove'; name: string }
  | { action: 'vote'; id: string; yes: boolean }
export interface FriendIdentity {
  name: string
  sid: string
  pin: string
  linkHost?: string
}
export interface Friends {
  mode: 'unavailable' | 'legacy' | 'disabled' | 'alone' | 'pending' | 'outside' | 'member'
  needsUnreal?: boolean
  serverName?: string
  self?: FriendIdentity
  coordinator?: string
  updatedAt?: number
  stale?: boolean
  live?: string[]
  members: (FriendIdentity & { route: 'preferred' | 'backup' })[]
  proposals: (FriendIdentity & {
    id: string
    kind: 'add' | 'remove'
    yes: number
    no: number
    voted: boolean
    expires: number
  })[]
  needed?: number
}

// Owner-only GET /api/hosting and POST /api/hosting
// {enabled,signup,daemon,direct?} -> Hosting. Stop before changing daemons.
// {action:'features',features} updates member access separately.
// {action:'identity',identity} or {action:'announce',message}
export const ircDaemons = ['unrealircd', 'inspircd', 'ergo'] as const
export type IrcDaemon = (typeof ircDaemons)[number]

export interface MemberFeatures {
  uploads: boolean
  pastes: boolean
  previews: boolean
  push: boolean
}

export interface ServerIdentity {
  networkName: string
  channel: string
  welcome: string
  motd: string
}

export const defaultServerIdentity: Readonly<ServerIdentity> = {
  networkName: 'Ghostlight',
  channel: '#stage',
  welcome: '',
  motd: '',
}

export interface Hosting {
  identity?: ServerIdentity
  announcements?: boolean
  memberFeatures?: MemberFeatures
  enabled: boolean
  direct?: boolean
  directAvailable?: boolean
  directHost?: string
  directPort?: number
  serverName?: string
  friends?: boolean
  signup: boolean
  daemon: IrcDaemon
  url: string
  clients: number
}

// GET /api/security, POST /api/security {password, revoke | revokeOthers |
// removePasskey | lockMinutes} and /api/add-passkey {response} -> SecurityInfo.
// Session and credential identifiers shown here cannot authorize requests.
// POST /api/activity {} -> Session, only for foreground user input.
// POST /api/add-passkey-options {password} or /api/passkey-options {} ->
// WebAuthn registration or authentication options. POST /api/passkey
// {response} -> Session. Challenges are browser-bound, single use and temporary.
export interface SecurityInfo {
  lockMinutes: number
  passkeysEnabled: boolean
  passkeys: {
    id: number
    device: string
    createdAt: number
    lastUsed: number
    current: boolean
  }[]
  devices: {
    id: string
    device: string
    current: boolean
    createdAt: number
    lastActive: number
    expiresAt: number
    push: boolean
    passkey: boolean
  }[]
  log: { time: number; device: string; event: string }[]
}

// GET /api/health -> SystemHealth. Only aggregate diagnostics are returned.
// Network details already arrive in the authenticated event stream.
export interface SystemHealth {
  backup?: BackupTimes
  checkedAt: number
  uptimeSeconds: number
  memoryBytes: number
  sessionService: boolean
  database: {
    bytes: number
    reusableBytes: number
    walBytes?: number
    availableBytes?: number
  } | null
  pastes?: SystemHealth['uploads']
  uploads?: {
    maxCount: number
    maxBytes: number
    cleanupFailed: boolean
    usage?: {
      checkedAt: number
      removed: number
      nextExpiry?: number
      expiring: number
      count: number
      bytes: number
    }
  }
  streams?: {
    streams: number
    detached: number
    replayBytes: number
    resumed: number
    resets: number
  }
}

// POST /api/upload raw PNG, JPEG or WebP with matching Content-Type.
// Returns {url: string}. Anyone with this URL can GET or HEAD it for up to 30 days.
export const MAX_UPLOAD_BYTES = 8 * 1024 * 1024

// GET /api/backup -> BackupTimes & {canRestore:boolean}
// POST /api/backup {password,passphrase,history} -> encrypted .ghostlight file
// POST /api/restore octet-stream, one JSON line {password,passphrase,confirm:'RESTORE'}
// followed by the file. The proxy permits 8 MiB including the metadata line.
export const MAX_BACKUP_BYTES = 8 * 1024 * 1024 - 8192
export interface BackupTimes {
  exportedAt?: number
  restoredAt?: number
}

// Member images and pastes use /shared/<shareId>/ in place of /uploads/.
// POST /api/paste raw UTF-8 text/plain + X-Ghostlight-Lifetime hours (1, 24, 168, 720)
// -> {url:string}. Anyone with the random /uploads/<token>.txt URL can read it.
// GET /uploads/p/<token> -> preview page. The legacy .txt link also supports
// explicit HTML negotiation. Add ?raw=1 to .txt for byte-exact UTF-8.
// GET /api/pastes -> {pastes: UploadInfo[]} metadata only, newest first.
// POST /api/expire-paste {name} -> {ok:true} removes the file immediately.
export const MAX_PASTE_BYTES = 128 * 1024
export const pasteName = /^[A-Za-z0-9_-]{32}\.txt$/

// GET /api/uploads -> {uploads: UploadInfo[]} active links, newest first.
// POST /api/expire-upload {name} -> {ok:true} removes that file immediately.
export interface UploadInfo {
  name: string
  size: number
  uploadedAt: number
  expiresAt: number
}

// POST /api/preview {url:string} returns remote image or video bytes, or 204 when
// unavailable. Never retrieve arbitrary chat links just to discover their type.
const previewFormat = /^(?:png|jpe?g|gif|webp)$/i
export function previewLink(raw: string, origin: string): 'upload' | 'external' | undefined {
  if (raw.length > 4096 || !/^https?:\/\//i.test(raw) || /[\s\\\x00-\x1f\x7f]/u.test(raw)) return
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return
  }
  if (url.username || url.password) return
  if (url.origin === origin) {
    if (
      /^\/(?:uploads|shared\/[a-f0-9]{32})\/[a-zA-Z0-9_-]{32}\.(?:png|jpg|webp)$/.test(url.pathname)
    )
      return 'upload'
    return
  }
  if (url.port || !previewHost(url.hostname)) return
  const extension = url.pathname.split('.').at(-1) ?? ''
  if (
    previewFormat.test(extension) ||
    previewFormat.test(url.searchParams.get('format') ?? '') ||
    previewFormat.test(url.searchParams.get('fm') ?? '')
  )
    return 'external'
  return undefined
}

export function previewHost(host: string) {
  return (
    validHost(host) && !/\.(?:local|localhost|internal|lan|onion|arpa|invalid|test)$/i.test(host)
  )
}

export interface NetworkInput {
  name: string
  host: string
  port: number
  tls: boolean
  nick: string
  username: string
  realname: string
  channels: string[]
  autoConnect: boolean
  // Encryption-only TLS is an explicit per-network choice. Defaults to false.
  // Mutually exclusive with a saved fingerprint.
  skipCertificateVerification?: boolean
  // Optional SHA-256 fingerprint of a certificate reviewed for this destination.
  // Send '' to remove a pin. Omit to preserve a saved pin.
  tlsFingerprint?: string
  // Credentials require TLS. Omit secret fields on edit to preserve, '' to clear.
  serverPassword?: string
  saslUsername: string
  saslPassword?: string
}

export interface RosterSplice {
  at: number
  remove: number
  size: number
  add: Member[]
}
export type SyncState = Omit<State, 'networks'> & {
  networks: (Omit<Network, 'chats' | 'epic'> & {
    epic?: EpicRuntime | null
    chats: (Omit<Chat, 'members'> & { members?: Member[] | RosterSplice[] })[]
  })[]
}

export interface Member {
  nick: string
  prefix: string
  away: boolean
}

// Shorter chat and network retention limits apply in addition to the
// normal network history cap. Zero adds no age limit. Permanent logging
// exempts a channel from both automatic limits until explicitly disabled.
export interface HistoryPolicy {
  days: number
  revision: number
  sensitive: boolean
  permanent?: boolean
}

export interface Chat {
  history?: HistoryPolicy
  target: string // '*' for network, #channel, or nickname
  kind: 'server' | 'channel' | 'query'
  topic: string
  modes?: string // Active channel flags such as +nt, without arguments.
  joined: boolean
  members: Member[]
  unread: number
  mentions: number
  readThrough: number
  lastId: number
}

export interface ConnectionPeriod {
  connectedAt: number
  disconnectedAt?: number
  registrationMs: number
  // Latest response to the existing idle heartbeat, when one was observed.
  latencyMs?: number
  measuredAt?: number
}

export interface NicknamePreferences {
  nicks: string[]
  recover: boolean
}

export interface Network extends Omit<NetworkInput, 'serverPassword' | 'saslPassword'> {
  id: string
  nicknames?: NicknamePreferences
  history?: HistoryPolicy
  historyPaused?: boolean
  individualEngine?: boolean
  connectedAt?: number
  lastDisconnectAt?: number
  reconnectCount?: number
  // Advertised details for the current connection, most recent sessions first.
  features?: { name: string; value?: string }[]
  connections?: ConnectionPeriod[]
  connectionRevision?: string
  epic?: EpicRuntime
  hasServerPassword: boolean
  hasSaslPassword: boolean
  currentNick: string
  status: 'offline' | 'connecting' | 'online' | 'reconnecting'
  error: string
  chats: Chat[]
}

export interface EpicRuntime {
  aliases: string[]
  // Optional on older interpreters. Inspection includes names and counts
  // only, never values, hook patterns or script bodies.
  hooks?: { name: string; count: number }[]
  variables?: string[]
  settings?: string[]
  status?: { tone: 'info' | 'ok' | 'warn' | 'error'; text: string }
  badge?: string
  actions?: { name: string; location: 'context' | 'inline'; label: string }[]
  forms?: { name: string; type: 'text' | 'number' | 'choice'; label: string; choices?: string[] }[]
  loads: {
    name: string
    updatedAt: number
    errors: number
    reportedAt: number
    issue?: 'brace' | 'comment' | 'command' | 'alias' | 'file' | 'depth' | 'nested'
    line?: number
  }[]
  commands: { name: string; description: string; shortcut?: string }[]
  panels: { title: string; value: string }[]
}
export interface Message {
  ephemeral?: true // Visible only to an active sensitive chat. Never replay or persist.
  lookup?: { type: 'whois' | 'whowas' | 'links'; id: string }
  id: number
  networkId: string
  target: string
  time: number
  kind: 'message' | 'action' | 'notice' | 'event' | 'error' | 'output'
  nick: string
  text: string
  self: boolean
  highlight: boolean
  muted?: boolean // Muted on delivery. History keeps this flag after unmuting.
}

export interface ScriptInfo {
  name: string // [A-Za-z0-9_-][A-Za-z0-9_.-]{0,63}, e.g. hello.epic
  autoload: boolean // loaded before connecting, on all networks
  updatedAt: number
}

export interface ScriptFile extends ScriptInfo {
  content: string
}

export interface SharedDisplay {
  seconds: boolean
  imagePreviews: boolean
  externalPreviews: boolean
  linkPreviews: boolean
  previewsCollapsed: boolean
  collapseActivity: boolean
}

// The web boundary and browser agree on the exact display options. The IRC
// service persists bounded boolean choices without depending on UI defaults.
export const displayDefaults: SharedDisplay = {
  seconds: false,
  imagePreviews: true,
  externalPreviews: true,
  linkPreviews: true,
  previewsCollapsed: false,
  collapseActivity: true,
}

export type ChannelPreviewMode = 'default' | 'expanded' | 'media' | 'collapsed' | 'off'

export interface RoomOptions {
  pinned: boolean
  group: string
  notifications: 'default' | 'all' | 'none'
  highlights: string[]
}
export interface PrivateNote {
  networkId: string
  target: string
  kind: 'chat' | 'nick' | 'message'
  messageId?: number
  text: string
  updated: number
  version: string
}
export interface Personal {
  notes: PrivateNote[]
  snoozes: { networkId: string; target: string; until: number }[]
}
export interface Watch {
  id: number
  kind: 'speaker' | 'phrase' | 'join' | 'topic' | 'op'
  value: string // Nick for speaker or join, literal phrase, empty for topic or op.
  networkId?: string
  target?: string // Requires a network. Join, op and topic require a channel.
  once: boolean
  expiresAt: number // Unix milliseconds, zero for no expiration.
}

export interface SavedSearch {
  id: number
  name: string
  query: string
  networkId?: string
}

export interface WatchAlert {
  id: number
  watch: Watch
  networkId: string
  target: string
  messageId?: number
  time: number
}

export interface WatchList {
  watches: Watch[]
  searches: SavedSearch[]
  alerts: WatchAlert[]
}

export type WatchChange =
  | { watch: Omit<Watch, 'id'> }
  | { search: Omit<SavedSearch, 'id'> }
  | { removeWatch: number }
  | { removeSearch: number }
  | { dismiss: number }

export interface ReadingList {
  bookmarks: number[]
  reminders: { id: number; due: number }[]
  handled: number[]
  // Handled IDs still counted as unread highlights or direct messages, grouped
  // by network ID + '/' + ASCII-folded target. Ignore IDs at or below readThrough.
  dismissedAlerts?: Record<string, number[]>
}
export interface AccountPreferences {
  rooms?: Record<string, RoomOptions>
  revision: number
  display: Partial<SharedDisplay>
  // Keys are network ID + '/' + ASCII-folded channel. Explicit false prevents
  // an older browser from importing a setting the owner already turned off.
  imagesOnly: Record<string, boolean>
  // Same keys as imagesOnly. Without a mode, true means media and false
  // or an absent entry means default.
  channelPreviews?: Record<string, ChannelPreviewMode>
  // Each network ID lists up to 128 nicks, matched case-insensitively in ASCII.
  mutedNicks?: Record<string, string[]>
  order: string[]
}

// POST /api/preferences -> AccountPreferences. Merge only the supplied fields.
// An import fills unset display and channel choices only.
// A reorder must include every network ID.
export interface PreferencePatch {
  room?: { networkId: string; target: string; options: RoomOptions }
  display?: Partial<SharedDisplay>
  channels?: ({ networkId: string; target: string } & (
    { mode: ChannelPreviewMode; imagesOnly?: never } | { imagesOnly: boolean; mode?: never }
  ))[]
  mute?: { networkId: string; nick: string; muted: boolean }
  order?: string[]
  importOnly?: boolean
}

export interface State {
  networks: Network[]
  scripts: ScriptInfo[]
  themeRevision: number
  preferences: AccountPreferences
}

// POST /api/certificate {host,port}. Inspect a TLS peer only, without IRC data.
// No identity is trusted until the owner saves the exact fingerprint.
export interface CertificateInfo {
  host: string
  port: number
  fingerprint: string
  commonName: string
  matchesHost: boolean
  selfSigned: boolean
  validFrom: number
  validTo: number
  trusted: boolean
}

export interface Counts extends Pick<
  Chat,
  'target' | 'unread' | 'mentions' | 'readThrough' | 'lastId'
> {
  networkId: string
}

// GET /api/state -> State
// GET /api/events -> EventSource. Named events with JSON data
//   With ?sync=1 a full initial state is followed by sync -> SyncState.
//   An omitted roster or runtime retains the previous value. Null clears runtime.
//   watches -> {} when watches, saved searches or watch matches change.
//   reading -> {} when saved messages, inbox dismissals or reminders change.
//   upload-expired -> {name:string} when the owner expires an image link
//   state -> State, sent immediately upon (re)connect and whenever changed.
//   message -> Message, incremental. Re-fetch active chat on (re)connect.
//   counts -> Counts, updated per-chat activity and read position.
//   logout -> {} when session ends. Use onerror to check /api/session.
// POST /api/privacy {networkId,target,revision,confirm:true,action:'save'|'erase',...}
//   Revises retention or deletes local messages, then refreshes all snapshots.
//   Only channels can opt into permanent logging. Requires days=0 and sensitive=false.
// POST /api/private-stream {networkId,target} returns a short-lived ticket.
// GET /api/events?private=<ticket> consumes it to stream only sensitive messages.
// There is no initial snapshot, cursor or replay.
// GET /api/history?networkId=...&target=...[&before=ID][&q=...] -> History
//   Use stats=7|30|90|all with timeZone for permanent channel logs.
//   Newest 100 matches before ID (exclusive), ascending order. q searches text.
//   around=ID centers a page, after=ID requests the next page.
//   calendar=local midnight boundaries (Unix ms, comma-separated, max 31 days)
//   returns counts and first message IDs. links=1 selects messages containing ://.
// GET /api/search?q=...&mode=all|attention|mentions|dm -> History, newest first.
//   Optional networkId, ids (comma-separated), unread=1, unhandled=1 and before=ID.
// GET /api/watches or POST WatchChange -> WatchList. Newest matches first.
// GET /api/personal or POST note with expected version (empty when new) or snooze -> Personal.
// GET /api/reading or POST {id, bookmark:boolean | handled:boolean | due:number} -> ReadingList.
//   Reminder timestamps use Unix milliseconds, zero clears the reminder.
// GET /api/push -> {publicKey,enabled}. POST {subscription} or {enabled:false}.
// POST /api/upload accepts X-Ghostlight-Lifetime in hours (1, 24, 168, 720).
export interface ActivityDay {
  day: number
  count: number
  firstId: number
}
export interface ChannelStats {
  messages: number
  participants: number
  speakers: { nick: string; messages: number }[]
  hours: number[]
  activity: { date: string; messages: number }[]
  interval: 'day' | 'month' | 'year'
  firstAt?: number
  lastAt?: number
}

export interface History {
  stats?: ChannelStats
  activity?: ActivityDay[]
  hasNewer?: boolean
  firstUnread?: number
  messages: Message[]
  hasMore: boolean
}

// GET /api/themes -> ThemeLibrary (themes.ts). POST /api/themes with the same
// shape and expected revision to update. Stale writes return 409.
// POST /api/local {nick,channels,autoConnect} -> Network. Owner hosting only.
// The fixed local profile has ID "stage" and never accepts browser-supplied
// server credentials, destination or WEBIRC address.
// POST /api/network {id?:string,...NetworkInput,previousNick?:string,previousFingerprint?:string,
//   previousSkipCertificateVerification?:boolean} -> Network.
//   Include the nickname at form open so unrelated edits preserve a later /nick.
//   On edit, include the previous fingerprint (or '') and previous verification
//   setting (defaults to false). Re-enter or clear passwords on switching to
//   encryption-only TLS or changing destinations.
//   New networks default to tls, port 6697, autoConnect true in UI.
//   Supported ports 6697, 6660..6669, 6698, 6699, 7000, 7001, 7070, 9999, 443.
// POST /api/connect {networkId}, /api/disconnect {networkId} -> {ok:true}
//   Also enable or disable autoConnect. /api/remove {networkId} deletes history.
// GET /api/input-status?networkId=...&sendId=... -> {accepted:boolean}, not an IRC delivery receipt.
// POST /api/nicknames {networkId, previousConnectionRevision, previous?:NicknamePreferences,
//   nicknames:NicknamePreferences} -> Network. Applies without reconnecting.
// Generated actions bind to connectedAt. Automatic away includes its idle delay
// in minutes. Manual input omits it. The IRC service handles nickname recovery.
// POST /api/input {networkId,target,text,sendId?:string,connectedAt?:number,automatic?:number} -> {ok:true} one line, plain or /command.
// POST /api/join and /api/part {networkId,target} -> {ok:true} channel actions.
// POST /api/query {networkId,target} -> {ok:true} opens a DM
// POST /api/close {networkId,target} -> {ok:true} hides inactive channel or DM.
//   Use /part #room to leave active channel. History retained unless network removed.
// POST /api/read {networkId,target,through:number} -> {ok:true}
// GET /api/script-versions?name=... -> {versions:ScriptInfo[]}
// GET /api/script?name=...[&updatedAt=...] -> ScriptFile
// POST /api/script {name,content,autoload,updatedAt?:number} -> ScriptInfo (upsert, 128 KiB max)
// POST /api/load {networkId,name,updatedAt?:number} -> {ok:true} runs a saved script once in
// the selected network's context. Definitions are shared by networks on the same interpreter.
// POST /api/delete-script {name,updatedAt?:number} -> {ok:true} doesn't undo previously loaded code.
// All mutations broadcast resulting State if changed. Don't persist passwords,
// script content or raw command history in localStorage.
