import { spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server, type Socket } from 'node:net'
import { Readable } from 'node:stream'
import { ircPorts, validHost, validNick } from '../irc-rules.ts'
import { lines, send, socketPath, wireBytes, write } from '../protocol.ts'
import {
  check,
  inputText,
  integer,
  object,
  scriptInput,
  scriptName,
  string,
  targetName,
} from '../server/validation.ts'

process.umask(0o077)
const epic = '/opt/epic'
const stock = epic + '/share/epic5/script'

class Engine {
  readonly #control: Socket
  readonly #home: string
  readonly #scripts: string
  #listener?: Server
  #client?: Socket
  #process?: ChildProcess
  #started = false
  #delivered = 0
  #processed = 0
  readonly #pending: { after: number; input: string }[] = []

  constructor(control: Socket) {
    this.#control = control
    this.#home = mkdtempSync('/tmp/ghostlight-')
    this.#scripts = this.#home + '/scripts'
    mkdirSync(this.#scripts)
    control.once('close', () => this.#stop())
    control.on('error', this.#fail)
    control.setTimeout(15_000, this.#fail)
    lines(
      control,
      7 * 1024 * 1024,
      (line) => this.#handle(object(JSON.parse(line.toString()))),
      this.#fail,
    )
  }

  #fail = () => {
    this.#control.destroy()
  }

  #stop() {
    this.#client?.destroy()
    this.#listener?.close()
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

  #put(data: unknown) {
    const script = scriptInput(object(data))
    const tmp = this.#scripts + '/.' + randomUUID()
    writeFileSync(tmp, script.content, { flag: 'wx', mode: 0o600 })
    renameSync(tmp, this.#scripts + '/' + script.name)
    return script
  }

  #start(frame: Record<string, unknown>) {
    check(!this.#started, 'Already started')
    this.#started = true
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
    // Stock builtins installs a cosmetic SEND_PUBLIC handler which would
    // hide the destination and sender metadata of every outgoing message.
    // Load all stock dependencies before bringing user files into scope.
    // An inactive script named "newnick" must not shadow a stock dependency.
    const startup = [
      'load ' + stock + '/builtins',
      '^on send_public -"*"',
      '^set load_path ' + this.#scripts + ':' + stock,
    ]
    for (const data of frame.scripts) {
      const script = this.#put(data)
      if (script.autoload) startup.push('load ' + this.#scripts + '/' + script.name)
    }
    const rc = this.#home + '/startup'
    writeFileSync(rc, startup.join('\n') + '\n', { flag: 'wx', mode: 0o600 })
    const listener = createServer((client) => this.#accept(client))
    this.#listener = listener
    listener.on('error', this.#fail)
    listener.listen(0, '127.0.0.1', () => {
      const address = listener.address()
      if (this.#control.destroyed || !address || typeof address === 'string') return this.#fail()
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
          GHOSTLIGHT_RELAY_PORT: String(address.port),
          GHOSTLIGHT_SCRIPT_DIR: realpathSync(this.#scripts),
        },
      })
      this.#process = child
      // A child exit can race the data callback for its final QUIT. Drain
      // the loopback socket before closing the supervisor stream.
      child.once('exit', () => {
        if (this.#client) setTimeout(this.#fail, 1500).unref()
        else this.#fail()
      })
      child.on('error', this.#fail)
      child.stdin?.on('error', this.#fail)
      const display = child.stdio[3]
      if (!(display instanceof Readable)) return this.#fail()
      display.on('error', this.#fail)
      // Native counters restart with EPIC5. Scope them to this process so a
      // lookup in older history never merges with a new command.
      const lookupPrefix = randomUUID().replaceAll('-', '') + '-'
      lines(
        display,
        256 * 1024,
        (line) => {
          const event = object(JSON.parse(line.toString()))
          if (event.web === 'received') {
            check(this.#processed < this.#delivered && child.stdin, 'Unexpected relay receipt')
            ++this.#processed
            while (this.#pending[0]?.after === this.#processed)
              write(child.stdin, this.#pending.shift()!.input)
            return
          }
          if (event.lookup) {
            const lookup = object(event.lookup)
            if (typeof lookup.id === 'string') lookup.id = lookupPrefix + lookup.id
          }
          send(this.#control, { type: 'web' in event ? 'runtime' : 'display', event })
        },
        this.#fail,
      )
    })
  }

  #accept(client: Socket) {
    if (this.#client || this.#control.destroyed) return client.destroy()
    this.#client = client
    this.#listener?.close()
    client.setNoDelay()
    client.on('error', this.#fail)
    client.once('close', () => {
      this.#control.end()
      setTimeout(this.#fail, 1500).unref()
    })
    this.#control.setTimeout(0)
    send(this.#control, { type: 'ready' })
    lines(
      client,
      16_384,
      (line) => send(this.#control, { type: 'send', data: line.toString('base64') }),
      this.#fail,
    )
  }

  // EPIC5 can service stdin before its relay socket. A JOIN on the latter
  // must take effect before the first command in the joined channel.
  #input(input: string) {
    if (this.#processed === this.#delivered) {
      check(this.#process?.stdin, 'EPIC5 unavailable')
      return write(this.#process.stdin, input)
    }
    check(this.#pending.length < 128, 'EPIC5 input queue is full')
    this.#pending.push({ after: this.#delivered, input })
  }

  #handle(frame: Record<string, unknown>) {
    if (frame.type === 'start') return this.#start(frame)
    check(this.#started, 'Not started')
    if (frame.type === 'put') return this.#put(frame.script)
    if (frame.type === 'delete') {
      rmSync(this.#scripts + '/' + scriptName(frame.name), { force: true })
      return
    }
    check(this.#client && this.#process?.stdin, 'EPIC5 unavailable')
    if (frame.type === 'receive') {
      write(this.#client, Buffer.concat([wireBytes(frame.data, 16_384), Buffer.from('\r\n')]))
      ++this.#delivered
    } else if (frame.type === 'load') {
      this.#input('*\t/load ' + this.#scripts + '/' + scriptName(frame.name) + '\n')
    } else if (frame.type === 'input') {
      const target = targetName(frame.target)
      this.#input(target + '\t' + inputText(target, frame.text) + '\n')
    } else this.#fail()
  }
}

export function startEngine(path: string) {
  const sockets = new Set<Socket>()
  const server = createServer((control) => {
    sockets.add(control)
    control.once('close', () => sockets.delete(control))
    try {
      new Engine(control)
    } catch {
      control.destroy()
    }
  })
  server.maxConnections = 24
  server.listen(path)

  function shutdown() {
    server.close()
    for (const socket of sockets) socket.destroy()
  }

  process.on('SIGTERM', shutdown)
  process.on('SIGINT', shutdown)
}

if (import.meta.main) {
  rmSync(socketPath, { force: true })
  startEngine(socketPath)
}
