import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { connect } from 'node:net'
import { createInterface } from 'node:readline'
import { test, type TestContext } from 'node:test'
import { getCACertificates, setDefaultCACertificates } from 'node:tls'
import { send, type FromRunner } from '../protocol.ts'
import { startEngine } from '../runner/main.ts'
import { isEpicDisplay, type EpicDisplay } from '../server/irc.ts'
import { NetworkSession } from '../server/network.ts'
import { Store } from '../server/store.ts'
import { HttpError, stageCommand } from '../server/validation.ts'
import { network } from './fixture.ts'
import { syntheticIRC } from './irc-server.ts'

async function guestRunner() {
  const directory = mkdtempSync('/tmp/ghostlight-commands-')
  const path = directory + '/guests.sock'
  const server = startEngine(path, true)
  await once(server, 'listening')
  async function close() {
    server.close()
    await once(server, 'close')
    rmSync(directory, { recursive: true, force: true })
  }
  return { path, close }
}

// Talk directly to the public runner. The gateway's own command validation
// must not be the only thing keeping untrusted input out of the interpreter.
async function stage(t: TestContext) {
  const engine = await guestRunner()
  const runner = connect(engine.path)
  t.after(async () => {
    runner.destroy()
    await engine.close()
  })
  const wire: string[] = []
  const display: EpicDisplay[] = []
  createInterface({ input: runner }).on('line', (line) => {
    const frame = JSON.parse(line) as FromRunner
    if (frame.type === 'send') wire.push(Buffer.from(frame.data, 'base64').toString().trimEnd())
    if (frame.type === 'display') {
      assert.ok(isEpicDisplay(frame.event))
      display.push(frame.event)
    }
  })
  const feed = (line: string) =>
    send(runner, { type: 'receive', data: Buffer.from(line).toString('base64') })
  const raw = (target: string, text: string) => send(runner, { type: 'input', target, text })
  const input = (target: string, text: string) => {
    assert.equal(stageCommand(target, text).action, 'input')
    raw(target, text)
  }
  const sent = (command: string) =>
    t.waitFor(() => assert.ok(wire.includes(command), 'Expected ' + command + ' in ' + wire))
  send(runner, {
    type: 'start',
    host: 'irc.example.org',
    nick: 'Alice',
    username: 'guest',
    realname: 'Ghostlight',
    port: 6697,
    guestId: randomBytes(16).toString('hex'),
    scripts: [],
  })
  await sent('NICK Alice')
  feed(':irc.example.org 001 Alice :Welcome')
  feed(':irc.example.org 005 Alice CHANTYPES=# :are supported')
  feed(':irc.example.org 376 Alice :End of MOTD')
  feed(':Alice!guest@example.org JOIN :#room')
  feed(':irc.example.org 353 Alice = #room :@Alice Bob')
  feed(':irc.example.org 366 Alice #room :End of names')
  input('*', '/time')
  await sent('TIME')
  wire.length = 0
  return { wire, display, input, feed, sent, runner, raw }
}

test('Stage matches interleaved lookup replies to the original conversations', async (t) => {
  const { wire, display, input, feed, sent } = await stage(t)
  input('#room', '/wHoiS Bob')
  input('Carol', '/whowas Dan')
  input('*', '//links')
  await sent('LINKS')
  assert.deepEqual(wire, ['WHOIS Bob', 'WHOWAS Dan', 'LINKS'])
  feed(':irc.example.org 311 Alice Bob user example.org * :Bob Example')
  feed(':irc.example.org 314 Alice Dan user example.org * :Dan Example')
  feed(':irc.example.org 364 Alice irc.example.org irc.example.org :0 Example IRC')
  feed(':irc.example.org 365 Alice * :End of LINKS')
  feed(':irc.example.org 369 Alice Dan :End of WHOWAS')
  feed(':irc.example.org 318 Alice Bob :End of WHOIS')
  feed(':Bob!user@example.org PRIVMSG #room :done')
  await t.waitFor(() => assert.ok(display.some((row) => row.message === 'done')))
  const rows = display.filter((row) => row.lookup)
  assert.deepEqual(
    rows.map(({ target, lookup }) => [target, lookup?.type, lookup?.id.split('-')[1]]),
    [
      ['#room', 'whois', '1'],
      ['Carol', 'whowas', '2'],
      ['*', 'links', '3'],
      ['*', 'links', '3'],
      ['Carol', 'whowas', '2'],
      ['#room', 'whois', '1'],
    ],
  )
})

test('Stage sends ordinary IRC commands and treats message text literally', async (t) => {
  const { input, sent, wire, display } = await stage(t)
  input('*', '/msg Bob $N ; /quit')
  input('*', '/notice #room hi')
  input('#room', '/me waves')
  input('Carol', '/say hello')
  input('#room', '/topic $T ; /nick hidden')
  input('#room', '/names')
  input('#room', '/mode +o Bob')
  input('#room', '/mode #room +p')
  input('#room', '//mode #room +b')
  input('#room', '/mode +q Bob!*@*')
  input('#room', '/invite Carol')
  input('#room', '/kick Bob reason here')
  input('*', '/who Bob')
  input('*', '/away out to lunch')
  input('*', '/away')
  input('*', '/list #room*')
  input('*', '/echo $N')
  input('*', '/version')
  await sent('VERSION')
  assert.deepEqual(wire, [
    'PRIVMSG Bob :$N ; /quit',
    'NOTICE #room :hi',
    'PRIVMSG #room :\x01ACTION waves\x01',
    'PRIVMSG Carol :hello',
    'TOPIC #room :$T ; /nick hidden',
    'NAMES #room',
    'MODE #room +o Bob',
    'MODE #room +p',
    'MODE #room +b',
    'MODE #room +q Bob!*@*',
    'INVITE Carol #room',
    'KICK #room Bob :reason here',
    'WHO Bob',
    'AWAY :out to lunch',
    'AWAY :',
    'LIST #room*',
    'VERSION',
  ])
  await t.waitFor(() => assert.ok(display.some((row) => row.text === '$N')))
})

test('Stage rejects script syntax, raw IRC, redirects and unsafe destinations', async (t) => {
  const { runner, input, wire, sent, display, raw } = await stage(t)
  const blocked = [
    '/exec echo unsafe',
    '//quote PRIVMSG Bob :unsafe',
    '/load builtins',
    '/alias unsafe echo exposed',
    '/nick Mallory',
    '/quit',
    '//quit Literal reason',
    '/join #other',
    '/part #room',
    '/msg Bob,Carol hi',
    '/msg #other hi',
    '/notice @file hi',
    '/msg %process hi',
    '/msg -1/Bob hi',
    '/msg /quit hi',
    '/who -line {echo unsafe}',
    '/whois Bob ; /quit',
    '/whois Bob,Carol',
    '/links remote',
    '/mode #other +o Mallory',
    '/mode #room +oo Bob Carol',
    '/mode #room +q Bob',
    '/topic #other secret',
  ]
  for (const command of blocked) raw('#room', command)
  input('*', '/motd')
  await sent('MOTD')
  assert.deepEqual(wire, ['MOTD'])
  await t.waitFor(() =>
    assert.equal(
      display.filter((row) => row.text.includes('Unsupported Stage')).length,
      blocked.length,
    ),
  )
  // A malformed frame closes this network before CTCP reaches EPIC.
  const closed = once(runner, 'close')
  raw('#room', '/msg Bob \x01VERSION\x01')
  await closed
  assert.deepEqual(wire, ['MOTD'])
})

test('Stage validates before enqueueing and counts pending joins and duplicate sends', async (t) => {
  const original = getCACertificates('default')
  const irc = await syntheticIRC()
  const engine = await guestRunner()
  const store = new Store(':memory:', randomBytes(32))
  const config = { ...network, autoConnect: true }
  store.saveNetwork('stage', config)
  const session = new NetworkSession(
    'stage',
    config,
    store,
    { changed() {}, counts() {}, message() {} },
    { guestId: randomBytes(16).toString('hex'), dial: irc.dial, engineSocket: engine.path },
  )
  t.after(async () => {
    session.dispose(false)
    store.close()
    irc.stop()
    setDefaultCACertificates(original)
    await engine.close()
  })
  session.start()
  await t.waitFor(() => assert.ok(session.snapshot().chats.some((chat) => chat.joined)))
  const input = (line: string, id?: string) => session.input('#fixture', line, id)
  const status = (code: number) => (error: unknown) =>
    error instanceof HttpError && error.status === code
  const id = randomUUID()
  for (const line of [
    '/server other',
    '/exec echo unsafe',
    '/nick Mallory extra',
    '/nick Bob; /quit',
    '/quit unsafe\r\nPRIVMSG Bob :hello',
    '/quit \x01VERSION\x01',
    '/quit ' + '☃'.repeat(132),
    '/quote JOIN #other',
    '/whois Bob; /quit',
    '/msg -1/Bob hello',
    '/mode #fixture +o Bob Carol',
    '/mode #fixture +q Bob',
    '/join &other',
    '/query Alice,Bob',
    '/me \x01VERSION\x01',
    '☃'.repeat(134),
  ])
    assert.throws(() => input(line, id), status(400))
  assert.equal(session.accepted(id), false)
  assert.throws(() => input('/msg #other hello'), status(409))
  assert.throws(() => session.channel('join', '&invalid'), status(400))

  input('/msg Bob hello', id)
  input('/msg Bob hello', id)
  assert.ok(store.isOpen('stage', 'Bob'))
  input('/query Carol')
  assert.ok(store.isOpen('stage', 'Carol'))
  for (let i = 0; i < 7; i++) input('/join #room' + i)
  assert.throws(() => session.channel('join', '#ROOM0'), status(409))
  assert.throws(() => session.channel('join', '#one-too-many'), /Leave a room/)
  for (let i = 0; i < 4; i++) input('line ' + i)
  assert.throws(() => input('one too many'), status(429))
  await t.waitFor(() => assert.equal(session.snapshot().channels.length, 8))
  await t.waitFor(() => assert.ok(irc.received.includes('PRIVMSG #fixture :line 3')))
  assert.equal(irc.received.filter((line) => line.startsWith('PRIVMSG ')).length, 5)
  assert.equal(session.snapshot().status, 'online')
})
