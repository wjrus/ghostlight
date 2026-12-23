import type { Readable, Writable } from 'node:stream'
import type { ScriptFile } from './contract.ts'

export const socketPath = '/run/ghostlight/engine.sock'

// An operator may stage a compatible runner for just one network. Never
// accept an arbitrary socket path or a name controlled by an IRC peer.
export function individualSocket(id: string, base = socketPath) {
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)) return
  return base + '.' + id
}

// The IRC service initiates one Unix stream per network. No passwords
// or login/session data are part of the runner protocol.
export type ToRunner =
  | { type: 'capabilities' }
  | { type: 'promote' }
  | {
      type: 'start'
      guestId?: string // Opaque, assigned only by the stage gateway.
      member?: boolean // Authenticated hosted account in a confined interpreter.
      isolated?: boolean // Disposable script trials only.
      nick: string
      username: string
      realname: string
      host: string
      port: number
      scripts: ScriptFile[]
    }
  | { type: 'receive'; data: string }
  | { type: 'input'; target: string; text: string }
  | { type: 'put'; script: ScriptFile }
  | { type: 'delete' | 'load'; name: string }

export type FromRunner =
  | { type: 'ready' }
  | { type: 'send'; data: string }
  | { type: 'display' | 'runtime'; event: unknown }

export function write(stream: Writable, data: string | Buffer): void {
  if (!stream.writable || stream.writableLength > 8 * 1024 * 1024)
    throw new Error('Stream unavailable')
  stream.write(data)
}

export function send(stream: Writable, event: ToRunner | FromRunner): void {
  write(stream, JSON.stringify(event) + '\n')
}

// Preserve the original bytes even on networks using a legacy EPIC5 /recode.
// Normalize line endings, and reject nested frames or unbounded partial lines.
export function lines(
  stream: Readable,
  limit: number,
  consume: (line: Buffer) => void,
  fail: () => void,
): void {
  let pending = Buffer.alloc(0)
  let stopped = false
  stream.on('data', (chunk: Buffer) => {
    if (stopped) return
    try {
      let start = 0
      while (start < chunk.length) {
        const end = chunk.indexOf(10, start)
        const part = chunk.subarray(start, end === -1 ? chunk.length : end)
        if (pending.length + part.length > limit) throw new Error('Line too long')
        const line = pending.length ? Buffer.concat([pending, part]) : part
        if (end === -1) {
          pending = Buffer.from(line)
          break
        }
        pending = Buffer.alloc(0)
        const bare = line.at(-1) === 13 ? line.subarray(0, -1) : line
        if (bare.includes(0) || bare.includes(13)) throw new Error('Malformed line')
        if (bare.length) consume(bare)
        start = end + 1
      }
    } catch {
      stopped = true
      fail()
    }
  })
}

export function wireBytes(payload: unknown, max: number): Buffer {
  if (typeof payload !== 'string' || payload.length > max * 2 + 4) throw new Error('Bad frame')
  const line = Buffer.from(payload, 'base64')
  if (
    !line.length ||
    line.length > max ||
    line.includes(0) ||
    line.includes(10) ||
    line.includes(13)
  )
    throw new Error('Bad line')
  return line
}
