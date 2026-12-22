import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { Store } from '../server/store.ts'
import { network } from './fixture.ts'

const event = {
  networkId: 'n',
  target: '#fixture',
  kind: 'message' as const,
  nick: 'bob',
  text: 'hey',
  self: false,
  highlight: false,
}

test('durable configuration and scripts are sealed, versioned and recoverable after a clean restart', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ghostlight-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'db.sqlite')
  const key = randomBytes(32)
  const db = new Store(file, key)
  const config = { ...network, serverPassword: 'synthetic-credential-1' }
  db.saveNetwork('n', config)
  const script = { name: 'hello.epic', content: 'alias hello {echo hello, world}', autoload: true }
  const first = db.saveScript({ ...script, updatedAt: 0 })
  assert.throws(() => db.saveScript({ ...script, updatedAt: 0 }), /changed elsewhere/)
  const next = db.saveScript({ ...script, updatedAt: first.updatedAt })
  assert.ok(next.updatedAt > first.updatedAt)
  assert.throws(() => db.deleteScript(script.name, first.updatedAt), /changed elsewhere/)
  db.append(event)
  db.close()
  const bytes = readFileSync(file)
  assert.ok(!bytes.includes(config.serverPassword))
  assert.ok(!bytes.includes(script.content))
  const reopened = new Store(file, key)
  assert.deepEqual(reopened.networks(), [{ id: 'n', config }])
  assert.deepEqual(reopened.script(script.name), { ...script, updatedAt: next.updatedAt })
  assert.deepEqual(reopened.scripts(), [next])
  assert.equal(reopened.chats('n')[1].unread, 1)
  reopened.deleteScript(script.name, next.updatedAt)
  assert.throws(() => reopened.script(script.name), /not found/)
  reopened.close()
  const wrong = new Store(file, randomBytes(32))
  assert.throws(() => wrong.networks())
  wrong.close()
})

test('read position is monotone across devices and counts only incoming chat', (t) => {
  const db = new Store(':memory:', randomBytes(32))
  t.after(() => db.close())
  db.saveNetwork('n', network)
  const one = db.append({ ...event, highlight: true }).message
  // EPIC5 can highlight script output without creating a Catch up item.
  const output = db.append({ ...event, kind: 'output', highlight: true }).message
  assert.ok(output.highlight)
  db.append({ ...event, kind: 'event' })
  db.append({ ...event, self: true })
  const two = db.append({ ...event, target: '#Fixture' }).message
  assert.equal(two.target, '#fixture')
  assert.deepEqual(db.counts('n', '#FIXTURE'), {
    networkId: 'n',
    target: '#fixture',
    unread: 2,
    mentions: 1,
    readThrough: 0,
    lastId: two.id,
  })
  assert.equal(db.read('n', '#fixture', one.id), true)
  assert.equal(db.counts('n', '#fixture').unread, 1)
  assert.equal(db.counts('n', '#fixture').mentions, 0)
  assert.equal(db.read('n', '#fixture', 0), false)
  db.read('n', '#fixture', Number.MAX_SAFE_INTEGER)
  assert.equal(db.counts('n', '#fixture').readThrough, two.id)
  db.append(event)
  assert.equal(db.counts('n', '#fixture').unread, 1)
})

test('muted notices, DMs and mentions stay readable for an exact sender on one network', (t) => {
  const db = new Store(':memory:', randomBytes(32))
  t.after(() => db.close())
  db.saveNetwork('n', network)
  db.saveNetwork('other', network)
  const incoming = { ...event, nick: '[Bot]', highlight: true }
  const first = db.append(incoming).message
  assert.deepEqual(db.history('n', '#fixture', 100, '').messages, [first])
  assert.equal(db.sql.get`SELECT 1 FROM sqlite_schema WHERE name='muted_messages'`, undefined)
  db.savePreferences({ mute: { networkId: 'n', nick: '[bot]', muted: true } })
  const reads = t.mock.method(db, 'preferences')
  const notice = db.append({ ...incoming, kind: 'notice', text: 'Scheduled update' }).message
  const action = db.append({ ...incoming, kind: 'action', highlight: false }).message
  const dm = db.append({ ...incoming, target: '[Bot]' }).message
  for (const message of [notice, action, dm]) {
    assert.equal(message.muted, true)
    assert.equal(message.highlight, false)
    assert.deepEqual(
      db.history('n', message.target, message.id + 1, message.text).messages.at(-1),
      message,
    )
  }
  assert.ok(reads.mock.callCount() <= 1)
  assert.equal(db.counts('n', '[bot]').mentions, 0)
  assert.equal(db.counts('n', '[bot]').unread, 0)
  assert.equal(db.counts('n', '#fixture').unread, 1)
  assert.equal(db.counts('n', '#fixture').mentions, 1)
  db.read('n', '#fixture', first.id)
  assert.equal(db.counts('n', '#fixture').unread, 0)
  for (const change of [{ nick: '{bot}' }, { nick: '[Bot]2' }, { networkId: 'other' }]) {
    const { message } = db.append({ ...incoming, ...change })
    assert.equal(message.highlight, true)
    assert.ok(!('muted' in message))
  }
  assert.equal(db.counts('other', '#fixture').unread, 1)
  assert.equal(db.counts('n', '#fixture').mentions, 2)
  assert.ok(!('muted' in db.append({ ...event, nick: '[bot]', self: true }).message))
})

test('unmuting keeps previously muted messages quiet through restart, trimming and partial reads', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ghostlight-mute-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'db.sqlite')
  const key = randomBytes(32)
  const initial = new Store(file, key)
  initial.saveNetwork('n', network)
  const mute = { networkId: 'n', nick: 'Bob' }
  initial.savePreferences({ mute: { ...mute, muted: true } })
  initial.close()

  const db = new Store(file, key, 3)
  for (let i = 0; i < 3; i++) db.append(event)
  const before = db.append({ ...event, nick: 'carol', highlight: true }).message
  const quiet = db.append({ ...event, highlight: true }).message
  assert.equal(quiet.muted, true)
  db.savePreferences({ mute: { ...mute, muted: false } })
  const after = db.append({ ...event, highlight: true }).message
  assert.ok(!('muted' in after))
  assert.equal(db.counts('n', '#fixture').unread, 2)
  assert.equal(db.counts('n', '#fixture').mentions, 2)
  assert.equal(db.sql.get`SELECT count(*) AS n FROM muted_messages`?.n, 1)
  db.close()

  const reopened = new Store(file, key)
  assert.deepEqual(reopened.history('n', '#fixture', 100, '').messages, [before, quiet, after])
  reopened.read('n', '#fixture', before.id)
  assert.equal(reopened.counts('n', '#fixture').unread, 1)
  assert.equal(reopened.counts('n', '#fixture').mentions, 1)
  reopened.deleteNetwork('n')
  assert.equal(reopened.sql.get`SELECT count(*) AS n FROM muted_messages`?.n, 0)
  assert.equal(reopened.sql.get`PRAGMA user_version`?.user_version, 1)
  reopened.close()
})

test('history pagination is stable, literal search is bound, hidden DMs reopen with retained messages, network removal cascades', (t) => {
  const db = new Store(':memory:', randomBytes(32))
  t.after(() => db.close())
  db.saveNetwork('n', network)
  for (let i = 0; i < 102; i++) db.append({ ...event, text: 'Item ' + i })
  db.append({ ...event, target: 'Bob', text: '100%_literal' })
  db.append({ ...event, target: '[Bob]', text: 'first' })
  db.append({ ...event, target: '{Bob}', text: 'second' })
  db.hideChat('n', 'bob')
  assert.ok(!db.chats('n').some((chat) => chat.target === 'Bob'))
  assert.equal(db.append({ ...event, target: 'bob' }).changed, true)
  const history = (target: string, q = '', before = Number.MAX_SAFE_INTEGER) =>
    db.history('n', target, before, q)
  assert.equal(history('Bob', '%_LITERAL').messages.length, 1)
  assert.equal(history('[bob]').messages[0].text, 'first')
  assert.equal(history('{bob}').messages[0].text, 'second')
  assert.equal(history('Bob', "' OR 1=1 --").messages.length, 0)
  const newest = history('#fixture')
  assert.equal(newest.hasMore, true)
  assert.equal(newest.messages[0].text, 'Item 2')
  const older = history('#fixture', '', newest.messages[0].id)
  assert.equal(older.hasMore, false)
  assert.deepEqual(
    older.messages.map((msg) => msg.text),
    ['Item 0', 'Item 1'],
  )
  db.deleteNetwork('n')
  assert.equal(history('#fixture').messages.length, 0)
  assert.equal(db.chats('n').length, 0)
  assert.equal(db.sql.all`PRAGMA foreign_key_check`.length, 0)
})

test('history trimming remains isolated to the network and updates old unread totals', (t) => {
  const db = new Store(':memory:', randomBytes(32), 3)
  t.after(() => db.close())
  db.saveNetwork('n', network)
  db.saveNetwork('other', network)
  db.append({ ...event, networkId: 'other' })
  db.append({ ...event, target: 'bob', kind: 'output', highlight: true })
  for (let i = 0; i < 5; i++) db.append({ ...event, text: String(i) })
  assert.equal(db.counts('n', '#fixture').unread, 3)
  assert.equal(db.counts('n', 'bob').mentions, 0)
  assert.equal(db.counts('other', '#fixture').unread, 1)
  assert.deepEqual(
    db.history('n', '#fixture', 100, '').messages.map((m) => m.text),
    ['2', '3', '4'],
  )
})

test('unsolicited senders cannot make the sidebar grow indefinitely or hide incoming chat', (t) => {
  const db = new Store(':memory:', randomBytes(32))
  t.after(() => db.close())
  db.saveNetwork('n', network)
  for (let i = 0; i < 300; i++) db.append({ ...event, target: 'sender' + i })
  assert.equal(db.chats('n').length, 256)
  assert.equal(db.history('n', '*', 1000, 'sender299').messages[0].text, '[sender299] hey')
  assert.equal(db.append({ ...event, target: 'sender1' }).message.target, 'sender1')
  db.openChat('n', 'sender299')
  assert.equal(db.append({ ...event, target: 'sender299' }).message.target, 'sender299')
})
