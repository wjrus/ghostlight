import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { MAX_BACKUP_BYTES } from '../contract.ts'
import { canRestore, collect, contents, restore } from '../server/backup-data.ts'
import { badFile, decryptBackup, encryptBackup } from '../server/backup-file.ts'
import { backups } from '../server/backup.ts'
import { HistoryQuery } from '../server/history-query.ts'
import { HistoryReader } from '../server/history.ts'
import { PersonalStore } from '../server/personal.ts'
import { portableSettings, prepareSettings } from '../server/portable.ts'
import { SessionClient } from '../server/session-client.ts'
import { Store } from '../server/store.ts'
import { Watches } from '../server/watches.ts'
import { network } from './fixture.ts'

function workspace(t: TestContext, disk = false) {
  const dir = disk ? mkdtempSync(join(tmpdir(), 'ghostlight-history-')) : undefined
  const database = dir
    ? new Store(join(dir, 'history.sqlite'), randomBytes(32))
    : new Store(':memory:', randomBytes(32), 3)
  const stores = {
    database,
    personal: new PersonalStore(database, randomBytes(32)),
    watches: new Watches(database, randomBytes(32)),
  }
  const idle = new SessionClient(import.meta.dirname + '/unused')
  backups(stores, idle, () => {})
  t.after(() => {
    idle.stop()
    database.close()
    if (dir) rmSync(dir, { recursive: true, force: true })
  })
  return stores
}

const address = { networkId: 'n', target: 'Bob' }
const message = {
  networkId: 'n',
  target: '#fixture',
  nick: 'Carol',
  kind: 'message' as const,
  self: false,
  highlight: false,
}
function closeChat(source: ReturnType<typeof workspace>, item: 'note' | 'watch' | 'none') {
  const { database, personal, watches } = source
  database.saveNetwork('n', network)
  database.openChat('n', 'Bob')
  if (item === 'note')
    personal.change({ ...address, kind: 'chat', version: '', text: 'Fixture note' })
  if (item === 'watch')
    watches.change({
      watch: { ...address, kind: 'phrase', value: 'Example', expiresAt: 0, once: false },
    })
  database.hideChat('n', 'Bob')
}

function apply(dest: ReturnType<typeof workspace>, data: ReturnType<typeof contents>) {
  const settings = prepareSettings(dest.database, data.header.settings as Record<string, unknown>)
  restore(dest, data, settings, () => true)
}

for (const history of [false, true]) {
  for (const item of ['none', 'note', 'watch'] as const) {
    test(`restore after pruning a closed chat with ${item}, history ${history}`, (t) => {
      const source = workspace(t)
      closeChat(source, item)
      const db = source.database
      for (let i = 0; i < 6; i++) db.append({ ...message, text: 'Example ' + i })
      assert.equal(db.sql.get`SELECT 1 FROM chats WHERE key='bob'`, undefined)
      const data = contents(collect(source, portableSettings(db), history))
      const dest = workspace(t)
      apply(dest, data)
      assert.equal(dest.database.isOpen('n', 'Bob'), false)
      assert.deepEqual(
        dest.personal.list().notes.map((note) => note.text),
        item === 'note' ? ['Fixture note'] : [],
      )
      assert.deepEqual(
        dest.watches.list().watches.map((watch) => watch.value),
        item === 'watch' ? ['Example'] : [],
      )
      assert.equal(dest.database.history('n', '#fixture', 100, '').messages.length, history ? 3 : 0)
    })
  }
}

test('pruned chat references require a restored network and respect sensitive policies', (t) => {
  const source = workspace(t)
  closeChat(source, 'note')
  const db = source.database
  for (let i = 0; i < 6; i++) db.append({ ...message, text: 'Example ' + i })
  const data = contents(collect(source, portableSettings(db), false))
  const dest = workspace(t)
  const note = { ...address, kind: 'chat', text: 'Private' }
  const watch = { ...address, kind: 'phrase', value: 'Example', once: false, expiresAt: 0 }
  for (const invalid of [{ networkId: 'missing' }, { target: 'two words' }]) {
    for (const change of [
      { notes: [{ ...note, ...invalid }] },
      { watches: [{ ...watch, ...invalid }] },
    ]) {
      assert.throws(() => apply(dest, { ...data, header: { ...data.header, ...change } }), {
        message: badFile,
      })
      assert.ok(canRestore(dest.database))
    }
  }
  data.header.policies = [{ network: 'n', key: 'bob', days: 0, sensitive: 1 }]
  data.header.watches = [watch]
  apply(dest, data)
  assert.equal(dest.personal.list().notes.length, 0)
  assert.equal(dest.watches.list().watches.length, 0)
  assert.equal(dest.database.sql.get`SELECT 1 FROM chats WHERE key='bob'`, undefined)
})

test('encrypted backup at the default 100,000-line retention limit restores a pruned chat note', async (t) => {
  const source = workspace(t, true)
  const dest = workspace(t, true)
  closeChat(source, 'note')
  const db = source.database
  db.db
    .prepare(
      `WITH RECURSIVE fixture(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM fixture WHERE i<100500)
    INSERT INTO messages(network,key,time,kind,nick,text,self,highlight)
    SELECT 'n','#fixture',?-100500+i,'message','Carol','Example '||i,0,0 FROM fixture`,
    )
    .run(Date.now())
  db.recount('n', '#fixture')
  db.read('n', '#fixture', 100500)
  db.transaction(() => db.trimHistory('n'))
  assert.equal(db.sql.get`SELECT 1 FROM chats WHERE key='bob'`, undefined)
  const phrase = randomBytes(20).toString('hex')
  const archive = await encryptBackup(
    collect(source, portableSettings(db), true),
    phrase,
    MAX_BACKUP_BYTES,
  )
  apply(dest, contents(await decryptBackup(archive, phrase)))
  assert.equal(dest.database.sql.get`SELECT count(*) AS total FROM messages`?.total, 100000)
  assert.equal(dest.personal.list().notes[0]?.text, 'Fixture note')
  assert.equal(dest.database.isOpen('n', 'Bob'), false)
  const query = new HistoryQuery(dest.database.db)
  assert.equal(
    query.read('/api/history', new URLSearchParams({ networkId: 'n', target: '#fixture' })).messages
      .length,
    100,
  )
})

test('a warm index and a disk worker both find restored text at reused IDs', async (t) => {
  const source = workspace(t)
  const dest = workspace(t, true)
  const db = dest.database
  for (const owner of [source, dest]) {
    owner.database.saveNetwork('n', network)
    owner.database.append({ ...message, text: owner === source ? 'waterfall' : 'mountain' })
  }
  db.append({ ...message, text: 'a newer line' })
  const query = new HistoryQuery(db.db)
  const worker = new HistoryReader(db)
  const params = (q: string) => new URLSearchParams({ q })
  const count = (q: string) => query.read('/api/search', params(q)).messages.length
  const read = async (q: string) => (await worker.read('/api/search', params(q))).messages.length
  try {
    assert.ok(query.warm())
    assert.equal(count('mountain'), 1)
    assert.equal(await read('mountain'), 1)
    db.deleteNetwork('n')
    assert.ok(canRestore(db))
    const pending = read('mountain')
    apply(dest, contents(collect(source, portableSettings(source.database), true)))
    worker.discardPending()
    await assert.rejects(pending, { status: 409 })
    assert.equal(count('wa'), 1)
    assert.equal(count('waterfall'), 1)
    assert.equal(await read('waterfall'), 1)
    while (query.warm()) {}
    assert.equal(count('waterfall'), 1)
    assert.equal(count('mountain'), 0)
  } finally {
    await worker.stop()
  }
})
