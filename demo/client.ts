import { randomBytes, randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import type { ServerResponse } from 'node:http'
import { createWeb } from '../server/app.ts'
import { startSessions } from '../server/session-server.ts'
import { Store } from '../server/store.ts'
import type { Dial } from '../server/transport.ts'
import { check } from '../server/validation.ts'
import type { StageLine } from './contract.ts'

// The first release stored compact, encrypted transcripts and network profiles.
// Retain any old external data without ever starting a second connection.
export interface Snapshot {
  ip?: string
  key?: string
  identity?: string
  networks?: { id: string; rooms: string[]; queries: string[] }[]
  messages?: StageLine[]
}

interface Options {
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
  store.saveNetwork('stage', {
    name: 'Ghostlight',
    host: 'irc.stage.test',
    port: 6697,
    tls: true,
    nick: nick ?? options.guestNick ?? 'Ghost' + randomBytes(4).toString('hex'),
    username: 'guest',
    realname: 'Ghostlight',
    saslUsername: '',
    channels: previous[0]?.config.channels ?? legacy?.rooms ?? ['#stage'],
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
    engineSocket: process.env.STAGE_ENGINE_SOCKET,
    allowStageNick: (name) => options.allowNick(name, account),
    dial: (destination, signal) => options.stageDial(ip)(destination, signal),
  })
  const web = createWeb(store, { origin: options.origin, sessionSocket: socket, personalKey: key })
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
    get account() {
      return account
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
      schedule()
      stage.claimNick(name)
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
    detach() {
      store.sql.run`DELETE FROM sessions`
      web.expire()
      for (const stream of streams) stream.end()
    },
    async stop() {
      closed = true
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
