import assert from 'node:assert/strict'
import { test } from 'node:test'
import { randomBytes } from 'node:crypto'
import { fixture, network } from './fixture.ts'
import type { Personal } from '../contract.ts'
import { PersonalStore } from '../server/personal.ts'
import { Store } from '../server/store.ts'
const room = { networkId: 'first', target: '#Fixture' }
const note = { ...room, kind: 'chat', text: 'synthetic private memo', version: '' }
test('private notes require owner, reject stale edits and follow their message', async (t) => {
  const app = await fixture()
  t.after(app.stop)
  const { http, store } = app
  store.saveNetwork('first', network)
  const messageId = store.append({
    ...room,
    nick: 'abc',
    text: 'sample',
    kind: 'message',
    highlight: false,
    self: false,
  }).message.id
  const cookie = await app.login()
  assert.equal((await http('personal')).status, 401)
  assert.equal((await http('personal', note)).status, 401)
  const change = (value: object) => http('personal', value, cookie)
  assert.equal((await change({ ...note, kind: 'nick' })).status, 404)
  assert.equal((await change({ ...note, text: 'x'.repeat(2001) })).status, 400)
  assert.equal((await change({ ...note, kind: 'message', messageId: messageId + 1 })).status, 404)
  const created = await change(note)
  assert.equal(created.status, 200)
  const content = store.sql.get`SELECT content FROM personal_notes`?.content
  assert.ok(content instanceof Uint8Array && !Buffer.from(content).includes(note.text))
  assert.equal((await change({ ...note, target: '#fiXTURE' })).status, 409)
  assert.equal((await change({ ...note, kind: 'message', messageId })).status, 200)
  assert.equal((await change({ ...note, kind: 'nick', target: 'Somebody' })).status, 200)
  const list = async () => ((await http('personal', undefined, cookie)).json as Personal).notes
  assert.equal((await list()).length, 3)
  store.sql.run`DELETE FROM messages WHERE id=${messageId}`
  assert.equal((await list()).length, 2)
  const item = (created.json as Personal).notes[0]!
  assert.equal(item.text, note.text)
  assert.equal((await change({ ...item, text: '' })).status, 200)
  assert.equal((await list()).length, 1)
  store.sql.run`DELETE FROM networks WHERE id='first'`
  assert.deepEqual(await list(), [])
})
test('chat snooze is network scoped, expires and can be cancelled', (t) => {
  const db = new Store(':memory:', randomBytes(32))
  t.after(() => db.close())
  db.saveNetwork('first', network)
  db.saveNetwork('other', network)
  const data = new PersonalStore(db, randomBytes(32))
  const now = Date.now()
  const value = { ...room, kind: 'snooze', until: now + 3600000 }
  assert.throws(() => data.change({ ...value, until: now - 1 }))
  assert.throws(() => data.change({ ...value, until: now + 370 * 86400000 }))
  assert.equal(data.change(value).snoozes.length, 1)
  assert.equal(data.blocked('first', '#fixture', now), true)
  assert.equal(data.blocked('other', '#fixture', now), false)
  assert.equal(data.blocked('first', '#fixture', value.until), false)
  assert.equal(data.change({ ...value, until: 0 }).snoozes.length, 0)
  assert.equal(data.blocked('first', '#fixture', now), false)
})
