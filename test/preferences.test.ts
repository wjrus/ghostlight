import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { AccountPreferences, Network, State } from '../contract.ts'
import { Store } from '../server/store.ts'
import { fixture, network } from './fixture.ts'

test('preferences survive a restart in an encrypted row on an existing database', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'ghostlight-preferences-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const file = join(directory, 'test.sqlite')
  const key = randomBytes(32)
  const store = new Store(file, key)
  store.saveNetwork('first', network)
  store.saveNetwork('second', network)
  assert.equal(store.preferences().revision, 0)
  assert.equal(store.sql.get`SELECT 1 FROM sqlite_schema WHERE name='preferences'`, undefined)
  const saved = store.savePreferences({
    display: { previewsCollapsed: true },
    channels: [{ networkId: 'first', target: '#fixture', mode: 'collapsed' }],
    mute: { networkId: 'first', nick: 'QuietBot', muted: true },
    order: ['second', 'first'],
  })
  store.close()
  const bytes = readFileSync(file)
  assert.ok(!bytes.includes('previewsCollapsed') && !bytes.includes('QuietBot'))
  const wrongKey = new Store(file, randomBytes(32))
  assert.throws(() => wrongKey.preferences())
  wrongKey.close()
  const reopened = new Store(file, key)
  t.after(() => reopened.close())
  assert.deepEqual(reopened.preferences(), saved)
  assert.deepEqual(
    reopened.networks().map(({ id }) => id),
    ['first', 'second'],
  )
  assert.equal(reopened.sql.get`PRAGMA user_version`?.user_version, 1)
})

async function account(t: TestContext) {
  const app = await fixture()
  t.after(app.stop)
  const cookie = await app.login()
  const save = (patch: object, owner = cookie) => app.http('preferences', patch, owner)
  const state = async () => (await app.http('state', undefined, cookie)).json as State
  async function add(name: string) {
    const result = await app.http('network', { ...network, name }, cookie)
    assert.equal(result.status, 200)
    return (result.json as Network).id
  }
  return { app, cookie, save, state, add }
}

test('different browsers merge independent edits and imports preserve explicit false settings', async (t) => {
  const { app, save, state, add } = await account(t)
  const other = await app.http('login', { password: app.password })
  assert.equal(other.status, 200)
  const first = await add('First')
  const second = await add('Second')
  const channel = { networkId: first, target: '#FiXtUrE', imagesOnly: false }
  const edits = await Promise.all([
    save({ display: { externalPreviews: false }, channels: [channel] }),
    save({ display: { seconds: true, collapseActivity: false } }, other.cookie),
  ])
  assert.deepEqual(
    edits.map(({ status }) => status),
    [200, 200],
  )
  const legacy = {
    importOnly: true,
    display: { externalPreviews: true, imagePreviews: false, seconds: false },
    channels: [first, second].map((networkId) => ({
      networkId,
      target: '#fixture',
      imagesOnly: true,
    })),
  }
  const expected = {
    revision: 3,
    display: {
      externalPreviews: false,
      imagePreviews: false,
      seconds: true,
      collapseActivity: false,
    },
    imagesOnly: { [first + '/#fixture']: false, [second + '/#fixture']: true },
    order: [],
  }
  assert.deepEqual((await save(legacy, other.cookie)).json, expected)
  assert.deepEqual((await save(legacy)).json, expected)
  assert.deepEqual((await state()).preferences, expected)
})

test('channel modes support old browsers and survive repeated edits and imports', async (t) => {
  const { save, add } = await account(t)
  const networkId = await add('First')
  const key = networkId + '/#fixture'
  async function change(setting: object, importOnly = false) {
    const channels = [{ networkId, target: '#FiXtUrE', ...setting }]
    const result = await save({ channels, importOnly })
    assert.equal(result.status, 200)
    return result.json as AccountPreferences
  }
  const legacy = await change({ imagesOnly: true })
  assert.equal(legacy.channelPreviews, undefined)
  assert.deepEqual(await change({ mode: 'expanded' }, true), legacy)
  const mirrors = { default: false, expanded: false, media: true, collapsed: true, off: true }
  for (const [mode, imagesOnly] of Object.entries(mirrors)) {
    const current = await change({ mode })
    assert.equal(current.channelPreviews?.[key], mode)
    assert.equal(current.imagesOnly[key], imagesOnly)
    assert.deepEqual(await change({ mode }), current)
    assert.deepEqual(await change({ imagesOnly: !imagesOnly }, true), current)
  }
  // An explicit change from an older browser can override even a mode with
  // the same mirrored boolean, such as switching from off to images only.
  const restored = await change({ imagesOnly: true })
  assert.equal(restored.channelPreviews?.[key], undefined)
  assert.equal(restored.imagesOnly[key], true)
})

test('mutes preserve spelling, fold ASCII only, and unmute by network', async (t) => {
  const { save, add } = await account(t)
  const first = await add('First')
  const second = await add('Second')
  async function change(networkId: string, nick: string, muted: boolean) {
    const result = await save({ mute: { networkId, nick, muted } })
    assert.equal(result.status, 200)
    return result.json as AccountPreferences
  }
  const initial = await change(first, '[Bot]', true)
  assert.deepEqual(initial.mutedNicks, { [first]: ['[Bot]'] })
  assert.deepEqual(await change(first, '[BOT]', true), initial)
  await change(first, '{bot}', true)
  await change(second, '[bot]', true)
  const removed = await change(first, '[bot]', false)
  assert.deepEqual(removed.mutedNicks, { [first]: ['{bot}'], [second]: ['[bot]'] })
  assert.deepEqual(await change(first, '[Bot]', false), removed)
  assert.deepEqual((await change(first, '{Bot}', false)).mutedNicks, { [second]: ['[bot]'] })
})

test('the mute limit applies to distinct nicknames per network', (t) => {
  const store = new Store(':memory:', randomBytes(32))
  t.after(() => store.close())
  store.saveNetwork('first', network)
  store.saveNetwork('second', network)
  const add = (nick: string, networkId = 'first') =>
    store.savePreferences({ mute: { networkId, nick, muted: true } })
  for (let i = 0; i < 128; i++) add('Bot' + i)
  assert.equal(add('BOT0').revision, 128)
  assert.throws(() => add('Extra'), /128/)
  assert.deepEqual(add('Extra', 'second').mutedNicks?.second, ['Extra'])
})

test('network order appends new networks and deleting a network removes only its settings', async (t) => {
  const { app, cookie, save, state, add } = await account(t)
  const first = await add('First')
  const second = await add('Second')
  const order = [second, first]
  const display = { linkPreviews: false }
  const channels = order.map((networkId) => ({ networkId, target: '#fixture', mode: 'off' }))
  const mute = { networkId: first, nick: 'Bot', muted: true }
  assert.equal((await save({ order, display, channels, mute })).status, 200)
  assert.equal((await save({ mute: { ...mute, networkId: second } })).status, 200)
  const third = await add('Third')
  assert.deepEqual(
    (await state()).networks.map((item) => item.id),
    [second, first, third],
  )
  assert.equal((await save({ order })).status, 409)
  assert.equal((await app.http('remove', { networkId: first }, cookie)).status, 200)
  const snapshot = await state()
  assert.deepEqual(
    snapshot.networks.map((item) => item.id),
    [second, third],
  )
  assert.deepEqual(snapshot.preferences, {
    revision: 3,
    display,
    imagesOnly: { [second + '/#fixture']: true },
    channelPreviews: { [second + '/#fixture']: 'off' },
    mutedNicks: { [second]: ['Bot'] },
    order: [second],
  })
})

test('preference patches reject invalid fields, stale channels and invalid order atomically', async (t) => {
  const { app, cookie, save, state, add } = await account(t)
  const networkId = await add('First')
  const channel = { networkId, target: '#fixture', imagesOnly: true }
  const mute = { networkId, nick: 'Bot', muted: true }
  const before = (await state()).preferences
  const display = { linkPreviews: false }
  const crossOrigin = await app.http('preferences', { display }, cookie, {
    Origin: 'https://other.example.org',
  })
  assert.equal(crossOrigin.status, 403)
  for (const patch of [
    {},
    { display, unknown: true },
    { display: { notify: true } },
    { display: { futureSetting: true } },
    { display: { constructor: false } },
    { display: {} },
    { display: { linkPreviews: 'false' } },
    { importOnly: 'yes', display },
    { channels: [{ ...channel, target: 'Alice' }] },
    { channels: [{ ...channel, target: '*' }] },
    { channels: [{ ...channel, imagesOnly: 1 }] },
    { channels: [{ ...channel, mode: 'media' }] },
    { channels: [{ networkId, target: '#fixture', mode: 'invalid' }] },
    { channels: Array(101).fill(channel) },
    { mute: { ...mute, nick: '#fixture' } },
    { mute: { ...mute, muted: 'false' } },
    { mute, importOnly: true },
    { order: [networkId, networkId] },
    { order: [networkId], importOnly: true },
  ])
    assert.equal((await save(patch)).status, 400)
  assert.equal((await save({ display, order: ['missing'] })).status, 409)
  assert.equal((await save({ display, mute: { ...mute, networkId: 'missing' } })).status, 409)
  const channels = [channel, { ...channel, target: '#missing' }]
  assert.equal((await save({ display, channels })).status, 409)
  assert.equal((await app.http('close', channel, cookie)).status, 200)
  assert.equal((await save({ channels: [channel] })).status, 409)
  assert.deepEqual((await state()).preferences, before)
})

test('storage supports future display flags but rejects prototype keys and oversized records', (t) => {
  const store = new Store(':memory:', randomBytes(32))
  t.after(() => store.close())
  const save = (display: object) => store.savePreferences({ display })
  const saved = save({ futureSetting: true })
  assert.deepEqual(saved.display, { futureSetting: true })
  for (const key of ['__proto__', 'constructor', 'valueOf', 'x'.repeat(49), 'invalid name'])
    assert.throws(() => save({ [key]: true }), /Invalid display/)
  assert.throws(() => save({ seconds: 'true' }), /Invalid display/)
  const extra = Object.fromEntries(Array.from({ length: 64 }, (_, i) => ['option' + i, true]))
  assert.throws(() => save(extra), /Too many display/)
  assert.deepEqual(store.preferences(), saved)
})
