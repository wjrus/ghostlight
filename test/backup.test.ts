import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { test } from 'node:test'
import {
  MAX_BACKUP_BYTES,
  type State,
  type Personal,
  type WatchList,
  type SystemHealth,
} from '../contract.ts'
import { contents } from '../server/backup-data.ts'
import { decryptBackup, encryptBackup } from '../server/backup-file.ts'
import { changeReading, readingList } from '../server/reading-list.ts'
import { SessionClient } from '../server/session-client.ts'
import { fixture, network } from './fixture.ts'

const binary = { 'Content-Type': 'application/octet-stream' }
function payload(password: string, passphrase: string, data: Buffer, confirm = 'RESTORE') {
  return Buffer.concat([
    Buffer.from(JSON.stringify({ password, passphrase, confirm }) + '\n'),
    data,
  ])
}

test('portable backup requires reauthentication, has a separate passphrase and no public staging endpoint', async (t) => {
  const app = await fixture()
  t.after(app.stop)
  const { http, password } = app
  const passphrase = randomBytes(24).toString('hex')
  const cookie = await app.login()
  assert.equal((await http('backup')).status, 401)
  assert.equal((await http('backup', { password, passphrase, history: false })).status, 401)
  assert.equal((await http('restore', Buffer.alloc(1), '', binary)).status, 401)
  assert.equal((await http('../portable/export', undefined, cookie)).status, 404)
  assert.equal((await http('../portable/prepare', {}, cookie)).status, 404)
  assert.equal(
    (await http('backup', { password: 'synthetic-invalid', passphrase, history: false }, cookie))
      .status,
    403,
  )
  assert.equal(
    (await http('backup', { password, passphrase: password, history: false }, cookie)).status,
    400,
  )
  assert.equal(
    (await http('backup', { password, passphrase: 'short', history: false }, cookie)).status,
    400,
  )
  assert.equal(
    (await http('restore', payload(password, passphrase, Buffer.alloc(1), ''), cookie, binary))
      .status,
    400,
  )
  assert.equal(
    (
      await http('backup', { password, passphrase, history: false }, cookie, {
        origin: 'https://other.example.org',
      })
    ).status,
    403,
  )
})

test('two installations exchange only selected data, replacing keys and enforcing retention without connecting', async (t) => {
  const source = await fixture()
  t.after(source.stop)
  const target = await fixture({
    dial: async () => {
      throw new Error('Unexpected connection')
    },
  })
  t.after(target.stop)
  const cookie = await source.login()
  const dest = await target.login()
  const { store, http } = source
  const passphrase = randomBytes(24).toString('hex')
  const privateValue = randomBytes(12).toString('hex')
  store.saveNetwork('first', {
    ...network,
    serverPassword: privateValue,
    saslPassword: privateValue,
    saslUsername: 'SyntheticBot',
    autoConnect: true,
    skipCertificateVerification: true,
  })
  store.saveScript({ name: 'test.epic', content: 'alias synthetic { echo hello }', autoload: true })
  store.savePreferences({
    display: { seconds: true },
    mute: { networkId: 'first', nick: 'Noisy', muted: true },
  })
  const room = { networkId: 'first', target: '#fixture' }
  const chat = {
    ...room,
    kind: 'message' as const,
    nick: 'Bob',
    self: false,
    highlight: true,
    text: 'retained line',
  }
  const id = store.append(chat).message.id
  store.append({ ...chat, nick: 'Noisy', text: 'muted line' })
  store.append({ ...chat, target: '#private', text: 'sensitive text' })
  store.append({ ...chat, text: 'expired line' }, Date.now() - 2 * 86400000)
  store.sql.run`INSERT INTO history_policy VALUES('first','#fixture',1,0,1)`
  store.sql.run`INSERT INTO history_policy VALUES('first','#private',0,1,1)`
  changeReading(store, { id, bookmark: true })
  const note = { ...room, kind: 'message', messageId: id, version: '', text: 'synthetic note' }
  assert.equal((await http('personal', note, cookie)).status, 200)
  assert.equal(
    (
      await http(
        'watches',
        { watch: { ...room, kind: 'phrase', value: 'retained', expiresAt: 0, once: true } },
        cookie,
      )
    ).status,
    200,
  )
  assert.equal(
    (await http('watches', { search: { name: 'Radio', query: 'on air' } }, cookie)).status,
    200,
  )
  const download = async (history: boolean) => {
    const reply = await http('backup', { password: source.password, passphrase, history }, cookie)
    assert.equal(reply.status, 200)
    assert.equal(reply.headers['cache-control'], 'no-store')
    assert.equal(reply.headers['content-type'], 'application/octet-stream')
    assert.ok(!reply.bytes.includes(chat.text))
    return reply.bytes
  }
  const file = await download(true)
  const second = await download(true)
  assert.notDeepEqual(file, second)
  const raw = await decryptBackup(file, passphrase)
  const plain = raw.toString()
  for (const secret of [
    source.password,
    passphrase,
    privateValue,
    cookie,
    'SyntheticBot',
    'sensitive text',
    'expired line',
    'skipCertificateVerification',
  ])
    assert.ok(!plain.includes(secret))
  assert.ok(plain.includes(chat.text) && plain.includes(note.text))
  const partial = await decryptBackup(await download(false), passphrase)
  assert.ok(!partial.includes(chat.text) && !partial.includes(note.text))
  assert.ok(((await http('health', undefined, cookie)).json as SystemHealth).backup?.exportedAt)
  const upload = (bytes: Buffer, phrase = passphrase) =>
    target.http('restore', payload(target.password, phrase, bytes), dest, binary)
  const altered = Buffer.from(file)
  altered[altered.length - 1] ^= 1
  assert.equal((await upload(altered)).status, 400)
  assert.equal((await upload(file, passphrase + '!')).status, 400)
  assert.equal(target.store.networks().length, 0)
  const { header, history } = contents(raw)
  header.searches = [{ name: 'broken', query: '' }]
  const invalid = await encryptBackup(
    Buffer.concat([Buffer.from(JSON.stringify(header) + '\n'), history]),
    passphrase,
    MAX_BACKUP_BYTES,
  )
  assert.equal((await upload(invalid)).status, 400)
  for (const table of ['networks', 'scripts', 'messages', 'personal_notes', 'watches'])
    assert.equal(target.store.db.prepare('SELECT count(*) n FROM ' + table).get()?.n, 0)
  assert.equal((await upload(file)).status, 200)
  const restored = target.store.networks()[0]!.config
  assert.equal(restored.autoConnect, false)
  assert.equal(restored.skipCertificateVerification, false)
  assert.ok(!restored.serverPassword && !restored.saslPassword)
  assert.equal(target.store.script('test.epic').autoload, false)
  assert.equal(target.store.preferences().display.seconds, true)
  const messages = target.store.history('first', '#fixture', 999, '').messages
  assert.deepEqual(
    messages.map((row) => row.text),
    ['retained line', 'muted line'],
  )
  assert.equal(messages[1]!.muted, true)
  assert.deepEqual(readingList(target.store).bookmarks, [id])
  const personal = (await target.http('personal', undefined, dest)).json as Personal
  assert.equal(personal.notes[0]?.text, note.text)
  const list = (await target.http('watches', undefined, dest)).json as WatchList
  assert.equal(list.watches.length, 1)
  assert.equal(list.alerts.length, 0)
  assert.equal(list.searches[0]?.name, 'Radio')
  const state = (await target.http('state', undefined, dest)).json as State
  assert.equal(state.networks[0]?.status, 'offline')
  assert.equal(target.store.sql.get`SELECT count(*) AS n FROM sessions`?.n, 1)
  assert.equal((await target.http('state', undefined, cookie)).status, 401)
  assert.equal((await upload(file)).status, 409)
  assert.ok(
    ((await target.http('health', undefined, dest)).json as SystemHealth).backup?.restoredAt,
  )
})

test('a session revoked during backup never receives a file', async (t) => {
  const app = await fixture()
  t.after(app.stop)
  const cookie = await app.login()
  const request = SessionClient.prototype.request
  t.mock.method(
    SessionClient.prototype,
    'request',
    async function (this: SessionClient, ...args: Parameters<typeof request>) {
      const response = await request.apply(this, args)
      if (args[0] === '/portable/export') app.store.sql.run`DELETE FROM sessions`
      return response
    },
  )
  const reply = await app.http(
    'backup',
    { password: app.password, passphrase: randomBytes(24).toString('hex'), history: true },
    cookie,
  )
  assert.equal(reply.status, 401)
  assert.equal(reply.headers['content-disposition'], undefined)
})
