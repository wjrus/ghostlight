import { randomBytes } from 'node:crypto'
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
  store.saveNetwork('stage', {
    name: 'Ghostlight',
    host: 'irc.stage.test',
    port: 6697,
    tls: true,
    nick: account ?? 'Ghost' + randomBytes(4).toString('hex'),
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
    get ip() {
      return ip
    },
    get dirty() {
      return changes() !== saved
    },
    saved() {
      saved = changes()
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
      account = name
      schedule()
      stage.claimNick(name)
    },
    move(address: string) {
      if (address === ip) return
      ip = address
      stage.stop()
      stage.start()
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
      await web.stop()
      await sessions.stop()
      store.close()
      rmSync(directory, { recursive: true, force: true })
    },
  }
}

export type Client = Awaited<ReturnType<typeof startClient>>
