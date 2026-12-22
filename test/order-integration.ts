import assert from 'node:assert/strict'
import { connect } from 'node:net'
import { createInterface } from 'node:readline'
import { test } from 'node:test'
import { send, socketPath, type FromRunner } from '../protocol.ts'

test(
  'a command queued immediately behind JOIN sees the joined channel in EPIC5',
  { timeout: 10000 },
  async (t) => {
    const runner = connect(socketPath)
    t.after(() => {
      runner.destroy()
    })
    const replies = createInterface({ input: runner })
    send(runner, {
      type: 'start',
      host: 'irc.example.org',
      port: 6697,
      nick: 'Alice',
      username: 'alice',
      realname: 'Alice Example',
      scripts: [],
    })
    const seen: string[] = []
    for await (const row of replies) {
      const event = JSON.parse(row) as FromRunner
      if (event.type !== 'send') continue
      const line = Buffer.from(event.data, 'base64').toString()
      if (line === 'NICK Alice') {
        // Both descriptors become readable together. There is no delay here
        // for EPIC5 to catch up with the relay before servicing user input.
        const feed = (data: string) =>
          send(runner, { type: 'receive', data: Buffer.from(data).toString('base64') })
        runner.cork()
        feed(':irc.example.org 001 Alice :Welcome')
        feed(':irc.example.org 005 Alice CHANTYPES=#& :are supported')
        feed(':irc.example.org 376 Alice :End of MOTD')
        for (let i = 0; i < 100; i++) feed(':irc.example.org NOTICE Alice :message ' + i)
        feed(':Alice!a@example.org JOIN :#room')
        send(runner, { type: 'input', target: '#room', text: '/say first' })
        send(runner, { type: 'input', target: '#room', text: 'second' })
        send(runner, { type: 'input', target: '*', text: '/quote PING :done' })
        runner.uncork()
      }
      if (line.startsWith('PRIVMSG ')) seen.push(line)
      if (line === 'PING :done') {
        assert.deepEqual(seen, ['PRIVMSG #room :first', 'PRIVMSG #room :second'])
        return
      }
    }
    assert.fail('Interpreter closed before processing both messages')
  },
)
