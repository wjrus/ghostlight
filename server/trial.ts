import { randomBytes } from 'node:crypto'
import { connect } from 'node:net'
import type { Trial } from '../contract.ts'
import { lines, send, wireBytes } from '../protocol.ts'
import { isEpicDisplay } from './irc.ts'
import { check, HttpError, inputText, object, scriptInput } from './validation.ts'

// This path is a different volume in a networkless container. A missing lab
// must never fall back to the live runner or a connection to a real server.
const socketPath = '/run/lab/engine.sock'
const nick = 'Alice'
const host = 'lab.example.org'
const target = '#lab'
let busy = false
export async function trial(body: Record<string, unknown>, memberLab?: string): Promise<Trial> {
  check(!busy, 'A script test is already running.', 429)
  const script = scriptInput({ name: 'trial.epic', content: body.content, autoload: false })
  check(Array.isArray(body.inputs) && body.inputs.length <= 8, 'Use up to eight test lines.')
  const inputs = body.inputs.map((text) => inputText(target, text))
  busy = true
  try {
    return await new Promise<Trial>((resolve, reject) => {
      const runner = connect(memberLab ?? socketPath)
      const result: Trial = { lines: [], stopped: 'complete' }
      let phase: 'start' | 'welcome' | 'load' | 'done' = 'start'
      let size = 0
      const timeout = setTimeout(() => end('timeout'), 5000)
      let collecting: NodeJS.Timeout | undefined
      function end(reason: Trial['stopped'], error?: string) {
        if (phase === 'done') return
        clearTimeout(timeout)
        clearTimeout(collecting)
        runner.destroy()
        phase = 'done'
        result.stopped = reason
        if (error) reject(new HttpError(503, error))
        else resolve(result)
      }
      function add(kind: Trial['lines'][number]['kind'], text: string) {
        size += Buffer.byteLength(text)
        if (size > 65536 || result.lines.length >= 200) return end('limit')
        result.lines.push({ kind, text })
      }
      function receive(text: string) {
        send(runner, { type: 'receive', data: Buffer.from(text).toString('base64') })
      }
      runner.once('error', () => end('closed', 'The separate test interpreter is unavailable.'))
      runner.once('close', () =>
        end(
          'closed',
          phase === 'load' ? undefined : 'The test interpreter stopped before loading.',
        ),
      )
      runner.once('connect', () => {
        send(runner, {
          type: 'start',
          isolated: true,
          ...(memberLab && { guestId: randomBytes(16).toString('hex'), member: true }),
          nick,
          host,
          realname: 'Local test',
          username: 'alice',
          port: 6697,
          scripts: [{ ...script, updatedAt: 1 }],
        })
      })
      lines(
        runner,
        256 * 1024,
        (line) => {
          if (phase === 'done') return
          const frame = object(JSON.parse(line.toString()))
          if (frame.type === 'send') {
            const text = wireBytes(frame.data, 16384).toString('utf8')
            if (phase === 'start' && text.startsWith('USER ')) {
              phase = 'welcome'
              receive(':lab.example.org 001 Alice :Welcome')
              receive(':lab.example.org 005 Alice CHANTYPES=#& :are supported')
              receive(':lab.example.org 376 Alice :End of MOTD')
              receive(':Alice!alice@lab.example.org JOIN :#lab')
              receive(':lab.example.org 353 Alice = #lab :@Alice Bob')
              receive(':lab.example.org 366 Alice #lab :End of NAMES')
            } else if (phase === 'load') {
              add(
                'wire',
                /^(?:PASS|AUTHENTICATE|OPER) |^PRIVMSG (?:NickServ|ChanServ) /i.test(text)
                  ? '[credential command hidden]'
                  : text,
              )
            }
          }
          if (frame.type === 'display' && isEpicDisplay(frame.event)) {
            if (
              phase === 'welcome' &&
              frame.event.level === 'JOINS' &&
              frame.event.target === target
            ) {
              phase = 'load'
              send(runner, { type: 'load', name: script.name })
              for (const text of inputs) send(runner, { type: 'input', target, text })
              collecting = setTimeout(() => end('complete'), 1000)
            } else if (phase === 'load') add('display', frame.event.text)
          }
          if (frame.type === 'runtime' && phase === 'load') {
            const info = object(frame.event)
            if (
              info.web === 'load' &&
              info.name === script.name &&
              typeof info.errors === 'number'
            ) {
              result.errors = info.errors
              if (typeof info.line === 'number') result.line = info.line
            }
          }
        },
        () => end('closed', 'The test interpreter returned an invalid reply.'),
      )
    })
  } finally {
    busy = false
  }
}
