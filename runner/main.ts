import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Socket } from 'node:net'
import { Readable } from 'node:stream'
import manifest from '../package.json' with { type: 'json' }
import { ircPorts, validHost, validNick } from '../irc-rules.ts'
import { lines, send, socketPath, wireBytes, write, type FromRunner } from '../protocol.ts'
import {
  check,
  inputText,
  integer,
  object,
  scriptInput,
  scriptName,
  stageLine,
  string,
  targetName,
} from '../server/validation.ts'

process.umask(0o077)
const epic = '/opt/epic'
const stock = epic + '/share/epic5/script'
const revision = process.env.GHOSTLIGHT_COMMIT ?? ''
const commit = /^[0-9a-f]{40}$/.test(revision) ? revision : ''

type Identity = { nick: string; username: string; realname: string; host: string; port: number }
type Script = ReturnType<typeof scriptInput>
type Event = Record<string, unknown>

function startFrame(frame: Event) {
  const nick = string(frame.nick, 'nickname', 30)
  const username = string(frame.username, 'username', 30)
  const realname = string(frame.realname, 'realname', 80)
  const host = string(frame.host, 'host', 253)
  const port = integer(frame.port)
  check(
    validNick(nick) &&
      validHost(host) &&
      ircPorts.includes(port) &&
      /^[A-Za-z0-9_-]+$/.test(username),
    'Invalid identity',
  )
  check(Array.isArray(frame.scripts) && frame.scripts.length <= 32, 'Invalid script library')
  const scripts = frame.scripts.map((data) => scriptInput(object(data)))
  return { identity: { nick, username, realname, host, port }, scripts }
}

// Only interpreter-wide metadata is replayable. Chat, wire bytes and receipts
// always belong to one connection, even if two servers have identical names.
class Runtime {
  readonly #latest = new Map<string, Event>()
  readonly #tools = new Map<string, Event>()

  record(event: Event) {
    switch (event.web) {
      case 'aliases': {
        if (Array.isArray(event.names)) {
          const names = new Set(event.names.map((name) => String(name).toLowerCase()))
          for (const [key, tool] of this.#tools)
            if (tool.name && !names.has(String(tool.name).toLowerCase())) this.#tools.delete(key)
        }
        this.#latest.set('aliases', event)
        break
      }
      case 'settings':
      case 'variables':
      case 'hooks':
        this.#latest.set(event.web, event)
        break
      case 'load':
        if (this.#latest.size < 36 || this.#latest.has('load:' + event.name))
          this.#latest.set('load:' + event.name, event)
        break
      case 'clear':
        this.#tools.clear()
        break
      default: {
        const key = JSON.stringify([event.web, event.location, event.title ?? event.name])
        if (this.#tools.size < 96 || this.#tools.has(key)) {
          this.#tools.delete(key)
          this.#tools.set(key, event)
        }
      }
    }
  }

  forget(name: string) {
    this.#latest.delete('load:' + name)
  }

  replay(relay: Relay) {
    for (const event of [...this.#latest.values(), ...this.#tools.values()])
      relay.send({ type: 'runtime', event })
  }
}

// One interpreter for the owner. Its lifetime is the union of its networks'
// lifetimes. A closed stream cannot be reassigned to a subsequent connection.
class Engine {
  readonly #home = mkdtempSync('/tmp/ghostlight-')
  readonly scripts = this.#home + '/scripts'
  readonly #listener = createServer((client) => this.#accept(client))
  readonly #relays = new Map<number, Relay>()
  readonly #runtime = new Runtime()
  readonly #lookupPrefix = randomUUID().replaceAll('-', '') + '-'
  readonly #dispose: () => void
  readonly #sandbox: boolean
  #guest: boolean
  #process?: ChildProcess
  #lastId = 0
  #stopped = false

  constructor(dispose: () => void, guest: boolean, sandbox: boolean) {
    this.#guest = guest
    this.#sandbox = sandbox
    this.#dispose = dispose
    mkdirSync(this.scripts)
    this.#listener.on('error', this.#stop)
  }

  get guest() {
    return this.#guest
  }

  promote() {
    check(this.#sandbox && this.#guest, 'Unavailable')
    // Relay queues the native switch behind any earlier literal input.
    this.#guest = false
  }

  attach(relay: Relay, identity: Identity, scripts: Script[]) {
    check(!this.#stopped && this.#lastId < 999999999, 'Interpreter unavailable')
    const id = ++this.#lastId
    relay.id = id
    this.#relays.set(id, relay)
    this.#runtime.replay(relay)
    if (id === 1) this.#start(identity, scripts)
    else {
      const { host, port, nick, username, realname } = identity
      const attach = () => {
        if (!this.#relays.has(id)) return
        try {
          this.input('+' + [id, host, port, nick, username, realname].join('\t') + '\n')
        } catch {
          relay.fail()
        }
      }
      if (this.#process) attach()
      else this.#listener.once('listening', attach)
    }
  }

  detach(id: number) {
    this.#relays.delete(id)
    if (!this.#relays.size) this.#stop()
  }

  #stop = () => {
    if (this.#stopped) return
    this.#stopped = true
    this.#dispose()
    this.#listener.close()
    for (const relay of this.#relays.values()) relay.fail()
    const pid = this.#process?.pid
    if (pid) {
      // EPIC5 and its /exec children have a private process group.
      try {
        process.kill(-pid, 'SIGKILL')
      } catch {
        /* Already exited. */
      }
    }
    try {
      rmSync(this.#home, { recursive: true, force: true })
    } catch {
      // A script can change permissions within its temporary home. Never let
      // a cleanup error interrupt another network, or log private filenames.
      console.error('A temporary EPIC5 directory could not be removed.')
    }
  }

  put(script: Script) {
    const tmp = this.scripts + '/.' + randomUUID()
    writeFileSync(tmp, script.content, { flag: 'wx', mode: 0o600 })
    renameSync(tmp, this.scripts + '/' + script.name)
  }

  remove(name: string) {
    rmSync(this.scripts + '/' + name, { force: true })
    this.#runtime.forget(name)
  }

  input(data: string) {
    check(!this.#stopped && this.#process?.stdin, 'EPIC5 unavailable')
    write(this.#process.stdin, data)
  }

  #start({ nick, username, realname, host, port }: Identity, scripts: Script[]) {
    // Load the stock dependencies before the owner's files can shadow them.
    const startup = [
      'load ' + stock + '/builtins',
      '^on send_public -"*"', // Preserve structured outgoing chat metadata.
      // Register the public build fields in Explore before any user script runs.
      '@ GHOSTLIGHT_VERSION = getenv(GHOSTLIGHT_VERSION)',
      ...(commit ? ['@ GHOSTLIGHT_COMMIT = getenv(GHOSTLIGHT_COMMIT)'] : []),
      '^set load_path ' + this.scripts + ':' + stock,
    ]
    for (const script of scripts) {
      this.put(script)
      if (script.autoload) startup.push('load ' + this.scripts + '/' + script.name)
    }
    const rc = this.#home + '/startup'
    writeFileSync(rc, startup.join('\n') + '\n', { flag: 'wx', mode: 0o600 })
    this.#listener.listen(0, '127.0.0.1', () => {
      const address = this.#listener.address()
      if (this.#stopped || !address || typeof address === 'string') return this.#stop()
      const child = spawn(epic + '/bin/epic5', ['-d', '-l', rc, '-n', nick, host + ':' + port], {
        detached: true,
        stdio: ['pipe', 'ignore', 'ignore', 'pipe'],
        cwd: this.#home,
        env: {
          LANG: 'C.UTF-8',
          HOME: this.#home,
          PATH: '/usr/bin:/bin',
          MAIL: '/dev/null',
          IRCPATH: stock,
          IRCUSER: username,
          IRCNAME: realname,
          GHOSTLIGHT_VERSION: manifest.version,
          GHOSTLIGHT_COMMIT: commit,
          GHOSTLIGHT_MULTIPLE: '1',
          GHOSTLIGHT_GUEST: this.guest ? '1' : undefined,
          GHOSTLIGHT_MEMBER: this.#sandbox ? '1' : undefined,
          GHOSTLIGHT_RELAY_PORT: String(address.port),
          GHOSTLIGHT_SCRIPT_DIR: realpathSync(this.scripts),
        },
      })
      this.#process = child
      child.once('exit', this.#stop)
      child.on('error', this.#stop)
      child.stdin?.on('error', this.#stop)
      const display = child.stdio[3]
      if (!(display instanceof Readable)) return this.#stop()
      display.on('error', this.#stop)
      lines(
        display,
        256 * 1024,
        (line) => this.#event(object(JSON.parse(line.toString()))),
        this.#stop,
      )
    })
  }

  #event(event: Event) {
    if ('web' in event && event.web !== 'received') {
      this.#runtime.record(event)
      for (const relay of this.#relays.values()) relay.send({ type: 'runtime', event })
      return
    }
    const relay = this.#relays.get(integer(event.route))
    if (!relay) return
    if (event.web === 'received') return relay.processed()
    delete event.route
    if (event.lookup) {
      const lookup = object(event.lookup)
      if (typeof lookup.id === 'string') lookup.id = this.#lookupPrefix + lookup.id
    }
    relay.send({ type: 'display', event })
  }

  #accept(client: Socket) {
    const fail = () => client.destroy()
    client.on('error', fail)
    client.setTimeout(5000, fail)
    client.setNoDelay()
    let relay: Relay | undefined
    lines(
      client,
      16384,
      (line) => {
        if (client.destroyed) return
        if (!relay) {
          const match = /^GHOSTLIGHT ([1-9][0-9]{0,8})$/.exec(line.toString())
          relay = match ? this.#relays.get(Number(match[1])) : undefined
          if (!relay || !relay.accept(client)) return fail()
          client.setTimeout(0)
          return
        }
        relay.send({ type: 'send', data: line.toString('base64') })
      },
      fail,
    )
  }
}

class Relay {
  id = 0
  readonly #control: Socket
  #engine?: Engine
  #client?: Socket
  #delivered = 0
  #processed = 0
  readonly #pending: { after: number; input: string }[] = []

  constructor(control: Socket, acquire: (frame: Event) => Engine, capability: string) {
    this.#control = control
    control.once('close', () => {
      this.#client?.destroy()
      this.#engine?.detach(this.id)
    })
    control.on('error', this.fail)
    control.setTimeout(15000, this.fail)
    lines(
      control,
      7 * 1024 * 1024,
      (line) => {
        if (control.destroyed) return
        const frame = object(JSON.parse(line.toString()))
        if (!this.#engine) {
          if (frame.type === 'capabilities') {
            control.end(JSON.stringify({ sandbox: capability }) + '\n')
            return
          }
          check(frame.type === 'start', 'Not started')
          const { identity, scripts } = startFrame(frame)
          this.#engine = acquire(frame)
          this.#engine.attach(this, identity, scripts)
        } else this.#handle(this.#engine, frame)
      },
      this.fail,
    )
  }

  fail = () => {
    this.#control.destroy()
  }

  send(frame: FromRunner) {
    try {
      send(this.#control, frame)
    } catch {
      this.fail()
    }
  }

  accept(client: Socket) {
    if (this.#client || this.#control.destroyed) return false
    this.#client = client
    client.once('close', () => {
      this.#control.end()
      setTimeout(this.fail, 1500).unref()
    })
    this.#control.setTimeout(0)
    this.send({ type: 'ready' })
    return true
  }

  processed() {
    try {
      check(this.#processed < this.#delivered, 'Unexpected relay receipt')
      ++this.#processed
      while (this.#pending[0]?.after === this.#processed)
        this.#engine!.input(this.#pending.shift()!.input)
    } catch {
      this.fail()
    }
  }

  // EPIC5 can service stdin before the relay socket. Each network has
  // its own barrier so a busy server cannot hold up another's input.
  #input(text: string) {
    const input = this.id + '\t' + text + '\n'
    this.#enqueue(input)
  }

  #enqueue(input: string) {
    if (this.#processed === this.#delivered) return this.#engine!.input(input)
    check(this.#pending.length < 128, 'EPIC5 input queue is full')
    this.#pending.push({ after: this.#delivered, input })
  }

  #handle(engine: Engine, frame: Event) {
    // Only the gateway can promote the current live interpreter after signup.
    if (frame.type === 'promote' && this.#client) {
      engine.promote()
      return this.#enqueue('!member\n')
    }
    if (engine.guest)
      check(frame.type === 'receive' || frame.type === 'input', 'Invalid guest command')
    if (frame.type === 'put') return engine.put(scriptInput(object(frame.script)))
    if (frame.type === 'delete') return engine.remove(scriptName(frame.name))
    check(this.#client, 'EPIC5 unavailable')
    if (frame.type === 'receive') {
      write(this.#client, Buffer.concat([wireBytes(frame.data, 16384), Buffer.from('\r\n')]))
      ++this.#delivered
    } else if (frame.type === 'load') {
      this.#input('*\t/load ' + engine.scripts + '/' + scriptName(frame.name))
    } else if (frame.type === 'input') {
      const target = targetName(frame.target)
      // Only the fixed command dispatcher in web.c handles Stage input.
      if (engine.guest) stageLine(target, frame.text)
      this.#input(target + '\t' + inputText(target, frame.text))
    } else this.fail()
  }
}

export function startEngine(path: string, guests: boolean | 'member-lab' = false) {
  const engines = new Map<string, Engine>()
  const sandbox =
    !!guests &&
    spawnSync(epic + '/bin/epic5', ['--check-member-sandbox'], {
      timeout: 3000,
      stdio: 'ignore',
    }).status === 0
  const capability = sandbox ? (guests === true ? 'members' : 'member-lab') : ''
  if (guests && !sandbox)
    console.error('Member scripting unavailable. The EPIC5 sandbox check failed.')
  function acquire(frame: Event) {
    let key = 'owner'
    if (guests) {
      check(
        typeof frame.guestId === 'string' &&
          /^[a-f0-9]{32}$/.test(frame.guestId) &&
          Array.isArray(frame.scripts) &&
          (frame.member === true ? sandbox : !frame.scripts.length) &&
          (guests === 'member-lab'
            ? frame.member === true && frame.isolated === true
            : !frame.isolated),
        'Invalid guest session',
      )
      // A public workspace has exactly one route. Never attach a reconnect
      // or trial to a previous interpreter, even while it is shutting down.
      key = randomUUID()
    } else {
      check(
        frame.guestId === undefined && !frame.member,
        'Guest requires the separate stage runner',
      )
      if (frame.isolated === true) key = randomUUID()
    }
    let engine = engines.get(key)
    if (!engine) {
      engine = new Engine(() => engines.delete(key), !!guests && frame.member !== true, sandbox)
      engines.set(key, engine)
    }
    return engine
  }
  const sockets = new Set<Socket>()
  const server = createServer((control) => {
    sockets.add(control)
    control.once('close', () => sockets.delete(control))
    try {
      new Relay(control, acquire, capability)
    } catch {
      control.destroy()
    }
  })
  // Leave room for reconnects, readiness probes and sandbox checks.
  server.maxConnections = guests === 'member-lab' ? 4 : 24
  server.listen(path)

  function shutdown() {
    server.close()
    for (const socket of sockets) socket.destroy()
  }

  process.on('SIGTERM', shutdown)
  process.on('SIGINT', shutdown)
  server.once('close', () => {
    process.off('SIGINT', shutdown)
    process.off('SIGTERM', shutdown)
  })
  return server
}

if (import.meta.main) {
  rmSync(socketPath, { force: true })
  startEngine(
    socketPath,
    process.argv[2] === '--member-lab' ? 'member-lab' : process.argv[2] === '--guests',
  )
}
