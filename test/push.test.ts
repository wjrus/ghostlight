import assert from 'node:assert/strict'
import { createECDH, randomBytes } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { generateVAPIDKeys } from 'web-push'
import { createWeb } from '../server/app.ts'
import { PersonalStore } from '../server/personal.ts'
import { PushService, pushRequest, webIdentity, webKey } from '../server/push.ts'
import { changeReading } from '../server/reading-list.ts'
import { Store } from '../server/store.ts'
import { Watches } from '../server/watches.ts'
import { HttpError } from '../server/validation.ts'
import { fixture, network, origin } from './fixture.ts'

function subscription() {
  return {
    endpoint: 'https://web.push.apple.com/test/' + randomBytes(16).toString('hex'),
    keys: {
      p256dh: createECDH('prime256v1').generateKeys().toString('base64url'),
      auth: randomBytes(16).toString('base64url'),
    },
  }
}

type Deliver = NonNullable<ConstructorParameters<typeof PushService>[3]>

function directory(t: TestContext) {
  const path = mkdtempSync(join(tmpdir(), 'ghostlight-push-'))
  t.after(() => rmSync(path, { recursive: true, force: true }))
  return path
}

for (const kind of ['note', 'watch', 'search']) {
  test(`web requires the original notification key when a ${kind} exists`, (t) => {
    const store = new Store(':memory:', randomBytes(32))
    t.after(() => store.close())
    const path = join(directory(t), 'identity.json')
    const identity = webIdentity(store, path)
    if (kind === 'note') {
      store.saveNetwork('network', network)
      new PersonalStore(store, webKey(identity, 'personal')).change({
        networkId: 'network',
        kind: 'nick',
        target: 'Alice',
        text: 'Synthetic note',
        version: '',
      })
    } else {
      const watches = new Watches(store, webKey(identity, 'watches'))
      if (kind === 'watch')
        watches.change({ watch: { kind: 'speaker', value: 'Alice', once: true, expiresAt: 0 } })
      else watches.change({ search: { name: 'Saved search', query: 'example' } })
    }
    const original = readFileSync(path)
    rmSync(path)
    for (const url of [origin, 'http://localhost:8787']) {
      assert.throws(
        () => createWeb(store, { origin: url, sessionSocket: 'unused', pushKeyFile: path }),
        /Restore the matching web notification key/,
      )
      assert.equal(existsSync(path), false)
    }
    writeFileSync(path, original, { mode: 0o600 })
    const restored = webIdentity(store, path)
    const notes = new PersonalStore(store, webKey(restored, 'personal')).list()
    const rules = new Watches(store, webKey(restored, 'watches')).list()
    assert.equal(notes.notes.length + rules.searches.length + rules.watches.length, 1)
  })
}

test('damaged notification identity errors never include file contents', (t) => {
  const store = new Store(':memory:', randomBytes(32))
  t.after(() => store.close())
  const path = join(directory(t), 'identity.json')
  for (const content of ['synthetic-private-data', '{"key":"synthetic-private-data"}']) {
    writeFileSync(path, content)
    assert.throws(
      () => webIdentity(store, path),
      /^Error: Unreadable web notification identity\. Restore the matching web notification key in the notifications volume before starting web\.$/,
    )
    assert.equal(readFileSync(path, 'utf8'), content)
  }
})

test('existing encrypted notes and watches retain the version 1 key derivation', (t) => {
  const store = new Store(':memory:', randomBytes(32))
  t.after(() => store.close())
  const path = join(directory(t), 'identity.json')
  writeFileSync(
    path,
    JSON.stringify({ ...generateVAPIDKeys(), key: Buffer.alloc(32).toString('base64url') }),
  )
  const identity = webIdentity(store, path)
  assert.equal(
    webKey(identity, 'personal').toString('hex'),
    '21dd5b2c7184e60c841e629dac6aaf4e3b8991b68abcdc65cbdcc50a5904534f',
  )
  assert.equal(
    webKey(identity, 'watches').toString('hex'),
    'b493d187ec0e0a9cd30a346327442facb6fc145968bdbff3112b5c8bdcb3eb8a',
  )
})

function setup(
  t: TestContext,
  deliver: Deliver,
  blocked?: ConstructorParameters<typeof PushService>[4],
) {
  const path = directory(t)
  const keyFile = join(path, 'identity.json')
  const store = new Store(join(path, 'test.sqlite'), randomBytes(32))
  store.saveNetwork('network', network)
  const push = new PushService(store, origin, webIdentity(store, keyFile), deliver, blocked)
  t.after(() => {
    push.stop()
    store.close()
  })
  const addSession = () => {
    const id = randomBytes(32).toString('hex')
    store.sql.run`INSERT INTO sessions VALUES(${id}, ${Date.now() + 3_600_000})`
    return id
  }
  function mention(time = Date.now()) {
    return store.append(
      {
        networkId: 'network',
        target: '#fixture',
        self: false,
        nick: 'Bob',
        kind: 'message',
        text: 'Alice, hello from the test server',
        highlight: true,
      },
      time,
    ).message.id
  }
  return { store, push, keyFile, addSession, mention }
}

test('subscription-only installs can replace a missing identity and re-enroll', (t) => {
  const deliver = async () => 201
  const { store, push, keyFile, addSession } = setup(t, deliver)
  const session = addSession()
  push.configure(session, { subscription: subscription() })
  push.stop()
  rmSync(keyFile)
  const next = new PushService(store, origin, webIdentity(store, keyFile), deliver)
  t.after(() => next.stop())
  assert.equal(next.status(session).enabled, false)
  next.configure(session, { subscription: subscription() })
  assert.equal(next.status(session).enabled, true)
})

test('push configuration needs an active login and rejects unsafe endpoints or malformed keys', async (t) => {
  // This HTTP fixture uses the real web service. Never run its delivery timer.
  t.mock.timers.enable({ apis: ['setInterval'] })
  const app = await fixture({ pushKeyFile: join(directory(t), 'identity.json') })
  t.after(app.stop)
  const cookie = await app.login()
  assert.equal((await app.http('push')).status, 401)
  assert.equal((await app.http('push', { enabled: false })).status, 401)
  const status = await app.http('push', undefined, cookie)
  assert.equal(status.status, 200)
  assert.equal((status.json as { enabled: boolean }).enabled, false)
  assert.ok(!status.raw.includes('privateKey'))
  const sub = subscription()
  const rejected = async (subscription: object) => {
    const response = await app.http('push', { subscription }, cookie)
    assert.equal(response.status, 400)
    assert.ok(!response.raw.includes(sub.keys.auth))
  }
  for (const endpoint of [
    'http://web.push.apple.com/test',
    'https://example.org/test',
    'https://web.push.apple.com.example.org/test',
    'https://example.org@web.push.apple.com/test',
    'https://web.push.apple.com:8080/test',
    'https://web.push.apple.com/test#fragment',
    'https://web.push.apple.com/',
    'https://127.0.0.1/test',
    sub.endpoint + '\n',
  ])
    await rejected({ ...sub, endpoint })
  for (const keys of [
    {},
    { ...sub.keys, auth: 'invalid' },
    { ...sub.keys, auth: sub.keys.auth + '=' },
    { ...sub.keys, p256dh: Buffer.alloc(65).toString('base64url') },
  ])
    await rejected({ ...sub, keys })
  assert.equal(app.store.sql.get`SELECT COUNT(*) AS n FROM subscriptions`?.n, 0)
  await app.http('logout', {}, cookie)
  assert.equal((await app.http('push', { subscription: sub }, cookie)).status, 401)
})

test('push keeps subscriptions encrypted, wraps only an alert ID and coalesces unread activity', async (t) => {
  const sent: unknown[] = []
  let generated = false
  const sub = subscription()
  const deliver: Deliver = async (details, restored, alert) => {
    const request = pushRequest(details, restored, alert)
    // The callback promise is settled by the service even on delivery failure.
    // Collect results here and assert after polling.
    generated =
      request.method === 'POST' &&
      request.endpoint === sub.endpoint &&
      String(request.headers.TTL) === '300' &&
      !!request.body?.length &&
      !request.body.includes(JSON.stringify(alert))
    sent.push(alert)
    return 201
  }
  const { store, push, keyFile, addSession, mention } = setup(t, deliver)
  const session = addSession()
  mention()
  push.configure(session, { subscription: sub })
  const status = push.status(session)
  assert.ok(status.enabled && status.publicKey)
  assert.equal(statSync(keyFile).mode & 0o777, 0o600)
  const row = store.sql.get`SELECT payload FROM subscriptions`
  assert.ok(row?.payload instanceof Uint8Array)
  const payload = Buffer.from(row.payload)
  for (const value of [sub.endpoint, sub.keys.auth, sub.keys.p256dh])
    assert.ok(!payload.includes(value))

  push.stop()
  const restarted = new PushService(store, origin, webIdentity(store, keyFile), deliver)
  t.after(() => restarted.stop())
  assert.deepEqual(restarted.status(session), status)
  await restarted.poll()
  mention(Date.now() - 301_000)
  await restarted.poll()
  const seen = mention()
  store.read('network', '#fixture', seen)
  await restarted.poll()
  assert.equal(sent.length, 0)
  mention()
  const id = mention()
  await restarted.poll()
  await restarted.poll()
  assert.ok(generated)
  assert.deepEqual(sent, [{ id, kind: 'message' }])
  assert.deepEqual(restarted.configure(session, { enabled: false }), { enabled: false })
  mention()
  await restarted.poll()
  assert.equal(sent.length, 1)
})

test('push retries temporary failures, removes gone subscriptions, and stops on session revocation', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const sent: unknown[] = []
  let response = 503
  const { store, push, addSession, mention } = setup(t, async (_details, _sub, alert) => {
    sent.push(alert)
    return response
  })
  const session = addSession()
  const sub = subscription()
  push.configure(session, { subscription: sub })
  const reminder = mention()
  store.read('network', '#fixture', reminder)
  changeReading(store, { id: reminder, due: Date.now() + 1000 })
  await push.poll()
  assert.equal(sent.length, 0)
  t.mock.timers.tick(2000)
  await push.poll()
  response = 201
  await push.poll()
  const checked = () => store.sql.get`SELECT checked FROM subscriptions`?.checked
  const lastDelivery = checked()
  t.mock.timers.tick(10000)
  await push.poll()
  assert.equal(checked(), lastDelivery, 'idle reminder polls should not write to storage')
  assert.deepEqual(sent, [
    { id: reminder, kind: 'reminder' },
    { id: reminder, kind: 'reminder' },
  ])
  response = 410
  mention()
  await push.poll()
  assert.equal(push.status(session).enabled, false)
  push.configure(session, { subscription: sub })
  const replacement = addSession()
  push.configure(replacement, { subscription: sub })
  assert.equal(push.status(session).enabled, false)
  assert.equal(push.status(replacement).enabled, true)
  store.sql.run`UPDATE sessions SET expires=${Date.now()} WHERE hash=${replacement}`
  mention()
  await push.poll()
  assert.equal(sent.length, 3)
  push.configure(session, { subscription: sub })
  store.sql.run`DELETE FROM sessions WHERE hash=${session}`
  assert.equal(store.sql.get`SELECT COUNT(*) AS n FROM subscriptions`?.n, 0)
  mention()
  await push.poll()
  assert.equal(sent.length, 3)
})

test('a session removed mid-delivery receives no second notification', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const started = Promise.withResolvers<void>()
  const finish = Promise.withResolvers<number>()
  const sent: unknown[] = []
  const { store, push, addSession, mention } = setup(t, async (_details, _sub, alert) => {
    sent.push(alert)
    started.resolve()
    return finish.promise
  })
  const session = addSession()
  push.configure(session, { subscription: subscription() })
  const id = mention()
  changeReading(store, { id, due: Date.now() + 500 })
  t.mock.timers.tick(1000)
  const task = push.poll()
  await started.promise
  await push.poll()
  store.sql.run`DELETE FROM sessions`
  finish.resolve(201)
  await task
  assert.equal(sent.length, 1)
  assert.equal(push.status(session).enabled, false)
})

test('device limit is bounded and failed configuration does not undo existing subscriptions', (t) => {
  const { push, addSession } = setup(t, async () => 201)
  const active = addSession()
  push.configure(active, { subscription: subscription() })
  for (let i = 1; i < 12; i++) push.configure(addSession(), { subscription: subscription() })
  assert.throws(
    () => push.configure(addSession(), { subscription: subscription() }),
    (e) => e instanceof HttpError && e.status === 400,
  )
  assert.equal(push.status(active).enabled, true)
  assert.throws(() => push.configure(active, { subscription: { endpoint: '' } }))
  assert.equal(push.status(active).enabled, true)
})
test('a failed message alert does not resend a delivered reminder', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const attempts: string[] = []
  const { store, push, addSession, mention } = setup(t, async (_details, _sub, alert) => {
    attempts.push(alert.kind)
    return alert.kind === 'reminder' ? 201 : 503
  })
  const session = addSession()
  push.configure(session, { subscription: subscription() })
  const id = mention()
  // Simulate a timer wake-up while a message remains unread.
  changeReading(store, { id, due: Date.now() + 500 })
  t.mock.timers.tick(1000)
  await push.poll()
  await push.poll()
  assert.deepEqual(attempts, ['reminder', 'message', 'message'])
})

test('a late gone response cannot remove a replacement subscription at the same endpoint', async (t) => {
  const sub = subscription()
  const late = Promise.withResolvers<number>()
  const started = Promise.withResolvers<void>()
  const { push, addSession, mention } = setup(t, async () => {
    started.resolve()
    return late.promise
  })
  const session = addSession()
  push.configure(session, { subscription: sub })
  mention()
  const request = push.poll()
  await started.promise
  push.configure(session, { subscription: sub })
  late.resolve(410)
  await request
  assert.equal(push.status(session).enabled, true)
})

test('watch push coalesces duplicates, retries, respects snooze and only sends the alert ID', async (t) => {
  const sent: unknown[] = []
  let quiet = false,
    status = 503
  const { store, push, mention, addSession } = setup(
    t,
    async (_details, _sub, alert) => {
      sent.push(alert)
      return status
    },
    (networkId, target) => quiet && networkId === 'network' && target === '#fixture',
  )
  const watches = new Watches(store, randomBytes(32))
  watches.change({ watch: { kind: 'speaker', value: 'Bob', once: false, expiresAt: 0 } })
  const match = () => {
    watches.scan(store.preferences())
    return { kind: 'watch', id: watches.list().alerts[0].id }
  }
  mention()
  match()
  const session = addSession()
  push.configure(session, { subscription: subscription() })
  await push.poll()
  assert.deepEqual(sent, [], 'Enabling push does not deliver pre-existing watches.')
  mention()
  mention()
  const latest = match()
  await push.poll()
  status = 201
  await push.poll()
  await push.poll()
  assert.deepEqual(sent, [latest, latest])
  quiet = true
  mention()
  match()
  await push.poll()
  quiet = false
  await push.poll()
  assert.equal(sent.length, 2, 'Snoozed matches remain suppressed.')
  const id = mention()
  await push.poll()
  match()
  await push.poll()
  assert.deepEqual(sent.at(-1), { kind: 'message', id })
  assert.equal(sent.length, 3, 'Matching an already pushed message must not notify twice.')
  const extra = store.append({
    networkId: 'network',
    target: '#fixture',
    kind: 'action',
    nick: 'Bob',
    text: 'waves',
    self: false,
    highlight: false,
  }).message
  assert.ok(!extra.highlight)
  const alone = match()
  await push.poll()
  assert.deepEqual(sent.at(-1), alone)
  store.sql.run`DELETE FROM sessions WHERE hash=${session}`
  assert.equal(store.sql.get`SELECT count(*) AS n FROM watch_delivery`?.n, 0)
})
