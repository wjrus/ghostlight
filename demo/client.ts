import { randomBytes, randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import type { ServerResponse } from 'node:http'
import { connect } from 'node:net'
import { lines, send, socketPath } from '../protocol.ts'
import { createWeb } from '../server/app.ts'
import type { Previews } from '../server/previews.ts'
import { startSessions } from '../server/session-server.ts'
import { Store } from '../server/store.ts'
import type { Dial } from '../server/transport.ts'
import { check } from '../server/validation.ts'
import type { MemberFeatures, ServerIdentity } from '../contract.ts'
import type { WebIdentity } from '../server/push.ts'
import type { StageLine } from './contract.ts'
import type { MemberSharing } from './sharing.ts'

// The first release stored compact, encrypted transcripts and network profiles.
// Retain any old external data without ever starting a second connection.
export interface Snapshot {
  ip?: string
  key?: string
  identity?: string
  networks?: { id: string; rooms: string[]; queries: string[] }[]
  messages?: StageLine[]
}

// Ask each runner which sandbox it actually started. Old runners, missing
// volumes and unsupported kernels keep the literal command dispatcher.
export async function memberScripts(lab: string) {
  function supports(path: string, expected: string) {
    return new Promise<boolean>((resolve) => {
      const socket = connect(path)
      function finish(ok = false) {
        socket.destroy()
        resolve(ok)
      }
      socket.once('close', () => finish())
      socket.once('error', () => finish())
      socket.setTimeout(2000, () => finish())
      socket.once('connect', () => send(socket, { type: 'capabilities' }))
      lines(
        socket,
        128,
        (line) => finish(JSON.parse(line.toString()).sandbox === expected),
        () => finish(),
      )
    })
  }
  return (
    (await supports(process.env.STAGE_ENGINE_SOCKET ?? socketPath, 'members')) &&
    (await supports(lab, 'member-lab'))
  )
}

interface Options {
  identity: () => ServerIdentity
  previews: (name: string) => Previews
  sharing?: MemberSharing
  features: () => MemberFeatures
  pushIdentity?: WebIdentity
  memberLab?: string
  ip: string
  origin: string
  stageDial: (ip: string) => Dial
  account?: string
  guestNick?: string
  allowNick: (name: string, account?: string) => boolean
  nickInUse: (name: string) => boolean
  state?: Snapshot
  database?: Buffer
  expire: () => void
}

// Each live workspace has its own bounded SQLite database on private tmpfs.
// It never touches the owner's files. Only encrypted account snapshots are
// durable. Closing a guest removes the database without exporting it.
export async function startClient(options: Options) {
  const directory = mkdtempSync('/tmp/ghostlight-web-')
  const path = directory + '/client.sqlite'
  const secret = options.state?.key ?? randomBytes(32).toString('hex')
  const identity = options.state?.identity ?? randomBytes(16).toString('hex')
  const key = Buffer.from(secret, 'hex')
  const legacy = options.state?.networks?.find((n) => n.id === 'stage')
  let account = options.account
  let previews: Previews | undefined
  function clearPreviews() {
    previews?.close()
    previews = undefined
  }
  let files = account ? options.sharing?.member(account) : undefined
  let ip = options.ip
  let moderationId = randomUUID()
  let timer: NodeJS.Timeout | undefined
  const streams = new Set<ServerResponse>()
  let closed = false
  if (options.database) writeFileSync(path, options.database, { flag: 'wx', mode: 0o600 })
  const store = new Store(path, key, 1000)
  // One writer, on the main thread. Completed writes go directly to the
  // database file, so snapshot() never races a writer or misses WAL pages.
  store.db.exec('PRAGMA journal_mode=MEMORY; PRAGMA max_page_count=1024; DELETE FROM sessions;')
  const previous = store.networks()
  check(
    previous.length <= 1 && previous.every(({ id }) => id === 'stage'),
    'Invalid public workspace.',
  )
  // A saved IRC nickname can differ from the account used to sign in.
  // Fall back if someone registered or took that name while we were away.
  const savedNick = previous[0]?.config.nick
  const nick =
    savedNick && options.allowNick(savedNick, account) && !options.nickInUse(savedNick)
      ? savedNick
      : account
  const { networkName, channel } = options.identity()
  store.saveNetwork('stage', {
    name: networkName,
    host: 'irc.stage.test',
    port: 6697,
    tls: true,
    nick: nick ?? options.guestNick ?? 'Ghost' + randomBytes(4).toString('hex'),
    username: 'guest',
    realname: 'Ghostlight',
    saslUsername: '',
    channels: previous[0]?.config.channels ?? legacy?.rooms ?? [channel],
    autoConnect: previous[0]?.config.autoConnect ?? true,
  })
  if (!options.database) {
    for (const target of legacy?.queries ?? []) store.openChat('stage', target)
    for (const line of options.state?.messages ?? []) {
      if (line.networkId !== 'stage') continue
      store.append(
        {
          networkId: 'stage',
          target: line.target,
          nick: line.nick,
          text: line.text,
          self: line.self,
          kind: line.system ? 'event' : line.action ? 'action' : 'message',
          highlight: false,
        },
        line.at,
      )
    }
  }
  const socket = directory + '/session.sock'
  const sessions = await startSessions(store, socket, {
    guestId: randomBytes(16).toString('hex'),
    member: options.memberLab ? () => !!account : undefined,
    memberLab: options.memberLab,
    engineSocket: process.env.STAGE_ENGINE_SOCKET,
    allowStageNick: (name) => options.allowNick(name, account),
    stageIdentity: options.identity,
    dial: (destination, signal) => options.stageDial(ip)(destination, signal),
  })
  const web = createWeb(store, {
    origin: options.origin,
    sessionSocket: socket,
    hosted: {
      key,
      pushIdentity: options.pushIdentity,
      pushAllowed: () => !!account && options.features().push,
      sessionLifetimeSeconds: 7 * 24 * 3600,
    },
    get shareId() {
      return files?.shareId
    },
    get uploads() {
      return options.features().uploads && options.sharing?.available ? files?.uploads : undefined
    },
    get pastes() {
      return options.features().pastes && options.sharing?.available ? files?.pastes : undefined
    },
  })
  const stage = sessions.networks.get('stage')
  function schedule() {
    clearTimeout(timer)
    if (!account && !closed && !streams.size) timer = setTimeout(options.expire, 30000).unref()
  }
  schedule()
  let saved = -1
  let savedAddress = ip
  function changes() {
    return Number(store.sql.get`SELECT total_changes() AS count`?.count)
  }
  return {
    web,
    store,
    identity,
    stage,
    previews() {
      check(account && options.features().previews, 'Member previews are disabled.', 403)
      return (previews ??= options.previews(account))
    },
    clearPreviews,
    get account() {
      return account
    },
    get shareId() {
      return files?.shareId
    },
    get moderationId() {
      return moderationId
    },
    get address() {
      return ip
    },
    get dirty() {
      return changes() !== saved || savedAddress !== ip
    },
    saved() {
      saved = changes()
      savedAddress = ip
    },
    snapshot(active: boolean): Snapshot {
      return {
        key: secret,
        identity,
        ip: active ? ip : undefined,
        networks: options.state?.networks?.filter((item) => item.id !== 'stage'),
        messages: options.state?.messages?.filter((item) => item.networkId !== 'stage'),
      }
    },
    database() {
      return readFileSync(path)
    },
    promote(name: string) {
      moderationId = randomUUID()
      account = name
      files = options.sharing?.member(account)
      schedule()
      stage.claimNick(name)
      if (options.memberLab) stage.promote()
    },
    // WEBIRC is sent once per connection. The dial callback reads this
    // address on the next attempt, including a background reconnect.
    rememberAddress(address: string) {
      // An old guest row must never ban a newly observed address.
      if (!account && ip !== address) moderationId = randomUUID()
      ip = address
    },
    watch(response: ServerResponse) {
      check(streams.size < 5, 'Too many open windows.', 429)
      streams.add(response)
      schedule()
      response.once('close', () => {
        streams.delete(response)
        schedule()
      })
    },
    detach(hash?: string) {
      if (hash) {
        // A security change expires this device's feeds and refreshes the
        // sessions list on other devices without dropping their connections.
        if (store.sql.run`DELETE FROM sessions WHERE hash=${hash}`.changes) web.securityChanged()
        return
      }
      store.sql.run`DELETE FROM sessions`
      web.securityChanged()
      for (const stream of streams) stream.end()
    },
    async stop() {
      closed = true
      clearPreviews()
      clearTimeout(timer)
      stage.stop()
      await web.stop()
      await sessions.stop()
      store.close()
      rmSync(directory, { recursive: true, force: true })
    },
  }
}

export type Client = Awaited<ReturnType<typeof startClient>>

export interface BrowserSession {
  client: Client
  address: string
}
