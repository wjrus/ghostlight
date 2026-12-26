import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { connect, createServer, type Socket } from 'node:net'
import { json } from 'node:stream/consumers'
import { test, type TestContext } from 'node:test'
import type { Message } from '../contract.ts'
import { lines, send } from '../protocol.ts'
import { sessionFrames } from '../server/events.ts'
import { PendingHistory } from '../server/pending-history.ts'
import { SessionClient } from '../server/session-client.ts'
import { startSessions } from '../server/session-server.ts'
import { Store } from '../server/store.ts'
import { network } from './fixture.ts'

const networkId = 'synthetic'
const target = '#fixture'
const display = {
  target,
  kind: 'message',
  level: 'PUBLICS',
  nick: 'Bob',
  self: false,
  text: 'Synthetic message',
  message: 'Synthetic message',
}
const sensitive = {
  action: 'save',
  days: 0,
  networkDays: 0,
  sensitive: true,
  eraseExisting: false,
}

// Exercise the real bridge, session API, streams and database. Only the IRC
// peer and the EPIC worker are synthetic, on their own local sockets.
async function sessionFixture(t: TestContext, guest = false) {
  const dir = mkdtempSync('/tmp/ghostlight-history-')
  const store = new Store(':memory:', randomBytes(32))
  store.saveNetwork(networkId, { ...network, autoConnect: true })
  const digest = randomBytes(32).toString('hex')
  store.sql.run`INSERT INTO sessions VALUES (${digest}, ${Date.now() + 60000})`
  let peer: Socket
  const irc = createServer((socket) => {
    peer = socket
    socket.resume()
    socket.write(':s 001 Alice :Hello\r\n')
  })
  let worker: Socket
  const engine = createServer((socket) => {
    worker = socket
    lines(
      socket,
      8192,
      (bytes) => {
        if (JSON.parse(bytes.toString()).type === 'start') send(socket, { type: 'ready' })
      },
      () => socket.destroy(),
    )
  })
  await Promise.all([
    once(irc.listen(dir + '/peer'), 'listening'),
    once(engine.listen(dir + '/engine'), 'listening'),
  ])
  const sessions = await startSessions(store, dir + '/session', {
    dial: async () => connect(dir + '/peer'),
    engineSocket: dir + '/engine',
    guestId: guest ? randomBytes(16).toString('hex') : undefined,
  })
  const client = new SessionClient(dir + '/session')
  let closed = false
  async function shutdown() {
    if (closed) return
    closed = true
    client.stop()
    await sessions.stop()
    irc.close()
    engine.close()
  }
  t.after(async () => {
    await shutdown()
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const session = sessions.networks.get(networkId)
  await t.waitFor(() => assert.equal(session.snapshot().status, 'online'))
  async function mapping(value: string) {
    peer.write(':s 005 Alice CASEMAPPING=' + value + ' :supported\r\n')
    await t.waitFor(() => assert.ok(session.snapshot().features?.some((f) => f.value === value)))
  }
  async function privacy(body: object) {
    const reply = await client.request('/api/privacy', digest, {
      networkId,
      target,
      confirm: true,
      revision: 0,
      ...body,
    })
    return { status: reply.statusCode, result: await json(reply) }
  }
  async function messages(name?: string) {
    const query = name ? '?' + new URLSearchParams({ private: '1', networkId, target: name }) : ''
    const stream = await client.request('/api/events' + query, digest)
    assert.equal(stream.statusCode, 200)
    const result: Message[] = []
    sessionFrames(
      stream,
      65536,
      (event, data) => {
        if (event === 'message') result.push(JSON.parse(data))
      },
      () => assert.fail('Invalid session frame'),
    )
    return result
  }
  return {
    store,
    session,
    privacy,
    shutdown,
    messages,
    mapping,
    receive: (line: string) => peer.write(line + '\r\n'),
    emit: (event: object) => send(worker, { type: 'display', event }),
  }
}

for (const mode of ['ascii', 'rfc1459', 'strict-rfc1459']) {
  test('sensitive DMs respect ' + mode + ' nickname equivalence', async (t) => {
    const { store, session, privacy, emit, mapping, messages } = await sessionFixture(t)
    await mapping(mode)
    session.query('[friend]')
    assert.equal((await privacy({ ...sensitive, target: '[friend]' })).status, 200)
    const direct = await messages('[friend]')
    const ordinary = await messages()
    const dm = { ...display, level: 'MSGS', target: 'Alice' }
    emit({ ...dm, nick: '[friend]' })
    emit({ ...dm, nick: '{friend}' })
    emit({ ...dm, nick: 'Alice', target: '{friend}', self: true })
    emit(display)
    await t.waitFor(() => assert.equal(ordinary.at(-1)?.target, target))
    const expected = mode === 'ascii' ? ['{friend}', '{friend}'] : []
    const rows = store.sql.all`SELECT key FROM messages WHERE key!=${target} ORDER BY id`
    assert.deepEqual(
      rows.map((row) => row.key),
      expected,
    )
    assert.deepEqual(
      ordinary.map((row) => row.target),
      [...expected, target],
    )
    await t.waitFor(() => assert.equal(direct.length, mode === 'ascii' ? 1 : 3))
    assert.ok(direct.every((row) => row.ephemeral && row.target === '[friend]'))
  })
}

test('a late change to ASCII keeps distinct recipients separate, and ambiguous aliases stay private', async (t) => {
  const { store, session, privacy, emit, mapping, messages } = await sessionFixture(t)
  session.query('[friend]')
  assert.equal((await privacy({ ...sensitive, target: '[friend]' })).status, 200)
  const dm = { ...display, level: 'MSGS', target: 'Alice', nick: '{friend}' }
  emit(dm)
  emit(display)
  await t.waitFor(() => assert.equal(store.counts(networkId, target).unread, 1))
  assert.equal(store.isOpen(networkId, '{friend}'), false)
  await mapping('ascii')
  emit(dm)
  await t.waitFor(() => assert.ok(store.isOpen(networkId, '{friend}')))
  assert.equal((await privacy({ ...sensitive, target: '{friend}', revision: 1 })).status, 200)
  await mapping('rfc1459')
  const first = await messages('[friend]')
  const second = await messages('{friend}')
  emit({ ...dm, nick: '[friend}' })
  emit({ ...dm, nick: '[friend]' })
  emit(dm)
  await t.waitFor(() => assert.ok(first.length && second.length))
  assert.equal(first.length, 1)
  assert.equal(second.length, 1)
  assert.equal(store.isOpen(networkId, '[friend}'), false)
})

test('a sensitive DM bypasses the hosted query limit and a paused history queue', async (t) => {
  const { store, session, privacy, emit, mapping, messages } = await sessionFixture(t, true)
  await mapping('rfc1459')
  session.query('[friend]')
  assert.equal((await privacy({ ...sensitive, target: '[friend]' })).status, 200)
  for (let i = 0; i < 15; i++) store.openChat(networkId, 'User' + i)
  const direct = await messages('[friend]')
  store.db.exec('PRAGMA query_only=ON')
  emit(display)
  await t.waitFor(() => assert.ok(session.snapshot().historyPaused))
  emit({ ...display, level: 'MSGS', target: 'Alice', nick: '{friend}' })
  await t.waitFor(() => assert.equal(direct.length, 1))
  store.db.exec('PRAGMA query_only=OFF')
  assert.equal(store.counts(networkId, '*').lastId, 0)
})

test('channel topic, modes, roster and history use the current tilde and caret equivalence', async (t) => {
  const { store, session, privacy, mapping, receive, emit, messages } = await sessionFixture(t)
  await mapping('strict-rfc1459')
  store.openChat(networkId, '#private^')
  assert.equal((await privacy({ ...sensitive, target: '#private^' })).status, 200)
  receive(':Alice JOIN #private~')
  receive(':s 332 Alice #private~ :Example topic')
  receive(':s 324 Alice #private~ +ntk sample-key')
  const chat = () => session.snapshot().chats.find((entry) => entry.target === '#private~')
  await t.waitFor(() => assert.equal(chat()?.modes, '+ntk'))
  assert.equal(chat()?.topic, 'Example topic')
  assert.equal(chat()?.members.length, 1)
  emit({ ...display, target: '#private~' })
  await t.waitFor(() => assert.equal(chat()?.unread, 1))
  await mapping('rfc1459')
  assert.equal(chat()?.topic, '')
  assert.equal(chat()?.modes, undefined)
  assert.deepEqual(chat()?.members, [])
  const direct = await messages('#private^')
  emit({ ...display, target: '#private~' })
  await t.waitFor(() => assert.equal(direct.length, 1))
  assert.ok(direct[0].ephemeral)
  assert.equal(chat()?.unread, 1)
})

test('deleting history during a storage retry stays effective after shutdown', async (t) => {
  const { store, session, privacy, emit, shutdown } = await sessionFixture(t)
  emit(display)
  await t.waitFor(() => assert.equal(store.counts(networkId, target).unread, 1))
  store.db.exec('PRAGMA query_only=ON')
  emit({ ...display, message: 'Received before deletion' })
  await t.waitFor(() => assert.ok(session.snapshot().historyPaused))
  store.db.exec('PRAGMA query_only=OFF')
  assert.deepEqual(await privacy({ action: 'erase', scope: 'all' }), {
    status: 200,
    result: { removed: 2 },
  })
  await shutdown()
  assert.deepEqual(store.history(networkId, target, Number.MAX_SAFE_INTEGER, '').messages, [])
})

test('retries honor committed date ranges and keep unrelated chats and failed deletions', async (t) => {
  const { store, session, privacy, emit } = await sessionFixture(t)
  const now = Date.now()
  let time = now
  t.mock.method(Date, 'now', () => time)
  const pending = t.mock.method(PendingHistory.prototype, 'record')
  store.db.exec('PRAGMA query_only=ON')
  emit({ ...display, message: 'Earlier' })
  await t.waitFor(() => assert.equal(pending.mock.callCount(), 1))
  time++
  emit({ ...display, message: 'Boundary' })
  emit({ ...display, target: '#other', message: 'Other' })
  await t.waitFor(() => assert.equal(pending.mock.callCount(), 3))
  time++
  emit({ ...display, message: 'Later' })
  await t.waitFor(() => assert.equal(pending.mock.callCount(), 4))
  store.db.exec('PRAGMA query_only=OFF')
  const erase = { action: 'erase', target: '#FIXTURE' }
  assert.equal((await privacy({ ...erase, scope: 'all', revision: 1 })).status, 409)
  assert.deepEqual(await privacy({ ...erase, scope: 'before', value: now + 1 }), {
    status: 200,
    result: { removed: 1 },
  })
  assert.deepEqual(await privacy({ ...erase, scope: 'since', value: now + 2, revision: 1 }), {
    status: 200,
    result: { removed: 1 },
  })
  await t.waitFor(() => assert.ok(!session.snapshot().historyPaused), { timeout: 4000 })
  const saved = (name: string) =>
    store.history(networkId, name, 100, '').messages.map((line) => line.text)
  assert.deepEqual(saved(target), ['Boundary'])
  assert.deepEqual(saved('#other'), ['Other'])
})

test('erase on enabling sensitive mode also forgets deferred messages after disabling it', async (t) => {
  const { store, session, privacy, emit, shutdown } = await sessionFixture(t)
  store.db.exec('PRAGMA query_only=ON')
  emit(display)
  await t.waitFor(() => assert.ok(session.snapshot().historyPaused))
  store.db.exec('PRAGMA query_only=OFF')
  assert.deepEqual(await privacy({ ...sensitive, eraseExisting: true }), {
    status: 200,
    result: { removed: 1 },
  })
  assert.equal((await privacy({ ...sensitive, sensitive: false, revision: 1 })).status, 200)
  await shutdown()
  assert.deepEqual(store.history(networkId, target, Number.MAX_SAFE_INTEGER, '').messages, [])
})
