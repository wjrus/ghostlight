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
import { collect, contents, restore } from '../server/backup-data.ts'
import { badFile, decryptBackup, encryptBackup, maxPlain, tooLarge } from '../server/backup-file.ts'
import { HistoryReader } from '../server/history.ts'
import { PersonalStore } from '../server/personal.ts'
import { portableSettings, prepareSettings } from '../server/portable.ts'
import { changeReading, readingList } from '../server/reading-list.ts'
import { SessionClient } from '../server/session-client.ts'
import { Store } from '../server/store.ts'
import { Watches } from '../server/watches.ts'
import { fixture, network } from './fixture.ts'

const binary = { 'Content-Type': 'application/octet-stream' }
function payload(password: string, passphrase: string, data: Buffer, confirm = 'RESTORE') {
  return Buffer.concat([
    Buffer.from(JSON.stringify({ password, passphrase, confirm }) + '\n'),
    data,
  ])
}

test('pre-rename archives use their original authenticated header', async () => {
  // Synthetic fixture produced by the beta 3 exporter.
  const file = Buffer.from(
    'RVBJQ1dFQjG+HB5YG7CtCKiqH7yDOwm/+cgqKIplxBMgfdxFPtzqv87W4Qi0DdoHdYs3uAu6i4dbdMMnozK0cPp6TuSdBF1MYdrN2reLuA==',
    'base64',
  )
  const phrase = 'synthetic test archive'
  assert.equal((await decryptBackup(file, phrase)).toString(), 'fixture')
  const swapped = Buffer.concat([Buffer.from('GHOSTLIGHT1'), file.subarray(8)])
  await assert.rejects(decryptBackup(swapped, phrase), { message: badFile })
})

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
    nicknames: { nicks: ['Studio', 'Alice'], recover: true },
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
  const old = Date.now() - 2 * 86400000
  store.append({ ...chat, text: 'expired line' }, old)
  const archive = { ...chat, target: '#Archive', text: 'permanent line' }
  store.append(archive, old)
  store.sql.run`INSERT INTO history_policy(network,key,days,sensitive,revision,permanent)
    VALUES('first','',1,0,1,0),('first','#private',0,1,1,0),('first','#archive',0,0,1,1)`
  changeReading(store, { id, bookmark: true })
  changeReading(store, { id, handled: true })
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
    assert.equal(
      reply.headers['content-disposition'],
      'attachment; filename="ghostlight-backup.ghostlight"',
    )
    assert.equal(reply.bytes.subarray(0, 11).toString(), 'GHOSTLIGHT1')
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
  assert.ok(plain.includes(archive.text) && !plain.includes('dismissedAlerts'))
  const partial = await decryptBackup(await download(false), passphrase)
  assert.ok(
    !partial.includes(chat.text) && !partial.includes(note.text) && !partial.includes(archive.text),
  )
  assert.ok(((await http('health', undefined, cookie)).json as SystemHealth).backup?.exportedAt)
  const upload = (bytes: Buffer, phrase = passphrase) =>
    target.http('restore', payload(target.password, phrase, bytes), dest, binary)
  const discarded = t.mock.method(HistoryReader.prototype, 'discardPending')
  const request = SessionClient.prototype.request
  let discardedBeforeAdoption = false
  t.mock.method(
    SessionClient.prototype,
    'request',
    function (this: SessionClient, ...args: Parameters<typeof request>) {
      if (args[0] === '/portable/adopt') discardedBeforeAdoption = discarded.mock.callCount() === 1
      return request.apply(this, args)
    },
  )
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
  assert.equal(discarded.mock.callCount(), 0)
  assert.equal((await upload(file)).status, 200)
  assert.ok(discardedBeforeAdoption)
  const restored = target.store.networks()[0]!.config
  assert.equal(restored.autoConnect, false)
  assert.deepEqual(restored.nicknames, { nicks: ['Studio', 'Alice'], recover: true })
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
  assert.deepEqual(readingList(target.store), { bookmarks: [id], handled: [id], reminders: [] })
  assert.equal(target.store.historyPolicy.get('first', '#ARCHIVE')?.permanent, true)
  target.store.historyPolicy.expire()
  assert.equal(target.store.history('first', '#archive', 999, '').messages[0]?.text, archive.text)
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

test('settings-only archives preserve explicit permanent channels and default older rules off', async (t) => {
  const source = new Store(':memory:', randomBytes(32))
  t.after(() => source.close())
  const target = await fixture()
  t.after(target.stop)
  const stores = (database: Store) => ({
    database,
    personal: new PersonalStore(database, randomBytes(32)),
    watches: new Watches(database, randomBytes(32)),
  })
  source.saveNetwork('first', network)
  source.openChat('first', '&Archive')
  source.sql.run`INSERT INTO history_policy(network,key,days,sensitive,revision,permanent)
    VALUES('first','&archive',0,0,1,1)`
  const settings = portableSettings(source)
  const data = contents(collect(stores(source), settings, false))
  const rule = { network: 'first', key: '&archive', days: 0, sensitive: 0, permanent: 1 }
  assert.deepEqual(data.header.policies, [rule])
  const destination = stores(target.store)
  const prepared = prepareSettings(target.store, settings)
  function apply(policies: object[]) {
    const header = { ...data.header, policies }
    restore(destination, { header, history: data.history }, prepared, () => true)
  }
  for (const invalid of [
    { key: '' },
    { key: '*' },
    { key: 'Bob' },
    { days: 7 },
    { sensitive: 1 },
    { permanent: true },
    { permanent: 2 },
    { permanent: null },
  ]) {
    assert.throws(() => apply([{ ...rule, ...invalid }]), { message: badFile })
    assert.equal(target.store.networks().length, 0)
  }
  apply([rule, { network: 'first', key: '#fixture', days: 7, sensitive: 0 }])
  target.store.reloadPolicies()
  assert.equal(target.store.historyPolicy.get('first', '&archive')?.permanent, true)
  assert.equal(target.store.historyPolicy.get('first', '#fixture')?.days, 7)
  assert.ok(!target.store.historyPolicy.get('first', '#fixture')?.permanent)
})

test('export and restore share the 512 open chat limit per network', async (t) => {
  const source = await fixture()
  t.after(source.stop)
  const cookie = await source.login()
  const { store, password } = source
  store.saveNetwork('first', network)
  store.saveNetwork('second', network)
  // Each network already has a console and a channel.
  for (let i = 0; i < 511; i++) store.openChat('first', 'Guest' + i)
  const passphrase = randomBytes(24).toString('hex')
  const download = () => source.http('backup', { password, passphrase, history: false }, cookie)
  const rejected = await download()
  assert.equal(rejected.status, 413)
  assert.match(rejected.raw, /Close chats.*512/)
  assert.equal(rejected.headers['content-disposition'], undefined)
  assert.equal(store.chats('first').length, 513)

  store.hideChat('first', 'Guest0')
  const file = await download()
  assert.equal(file.status, 200)
  const target = await fixture()
  t.after(target.stop)
  const body = payload(target.password, passphrase, file.bytes)
  assert.equal((await target.http('restore', body, await target.login(), binary)).status, 200)
  assert.equal(target.store.chats('first').length, 512)
  assert.equal(target.store.chats('second').length, 2)
  assert.equal(target.store.isOpen('first', 'Guest0'), false)
})

test('oversized permanent history fails the export without truncating the log', async (t) => {
  const app = await fixture()
  t.after(app.stop)
  const cookie = await app.login()
  const { store, password } = app
  store.saveNetwork('first', network)
  store.sql.run`INSERT INTO history_policy(network,key,days,sensitive,revision,permanent)
    VALUES('first','',1,0,1,0),('first','#fixture',0,0,1,1)`
  const text = '\x02'.repeat(16384)
  const lines = Math.ceil(maxPlain / Buffer.byteLength(JSON.stringify(text)))
  const time = Date.now() - 2 * 86400000
  for (let i = 0; i < lines; i++)
    store.append(
      {
        networkId: 'first',
        target: '#fixture',
        kind: 'message',
        nick: 'Bob',
        text,
        self: false,
        highlight: false,
      },
      time,
    )
  const passphrase = randomBytes(24).toString('hex')
  const reply = await app.http('backup', { password, passphrase, history: true }, cookie)
  assert.equal(reply.status, 413)
  assert.ok(reply.raw.includes(tooLarge))
  assert.equal(reply.headers['content-disposition'], undefined)
  assert.equal(store.sql.get`SELECT count(*) AS n FROM messages`?.n, lines)
  assert.equal(
    (await app.http('backup', { password, passphrase, history: false }, cookie)).status,
    200,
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
