import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { test } from 'node:test'
import { legacyNamespace } from '../compat.ts'
import type { SecurityInfo, Session } from '../contract.ts'
import { Access, deviceName, sessionLifetime } from '../server/access.ts'
import { Auth } from '../server/auth.ts'
import { Store } from '../server/store.ts'
import { HttpError } from '../server/validation.ts'
import { fixture, network, origin } from './fixture.ts'

function digest(cookie: string) {
  return createHash('sha256').update(cookie.split('=')[1]).digest('hex')
}

test('device controls require a password, disclose no credentials or raw client data and revoke immediately', async (t) => {
  const { http, password, store, login, stop } = await fixture()
  t.after(stop)
  assert.equal((await http('security')).status, 401)
  for (const path of ['security', 'activity', 'add-passkey', 'add-passkey-options']) {
    assert.equal((await http(path, {})).status, 401)
  }
  const current = await login()
  const other = await http('login', { password }, '', {
    'User-Agent': 'private-hint Macintosh Chrome/128.4.2',
    'X-Real-IP': '203.0.113.17',
  })
  const security = (body?: object) => http('security', body, current)
  const saved = await http('network', { ...network, name: 'Private test network' }, current)
  assert.equal(saved.status, 200)
  const info = await security()
  const { devices, log } = info.json as SecurityInfo
  assert.equal(devices.length, 2)
  assert.ok(devices[0].current && !devices[1].current)
  assert.equal(devices[1].device, 'Chrome on macOS')
  assert.equal(log[0].event, 'Network saved')
  assert.equal(log[1].event, 'Signed in')
  for (const secret of [
    password,
    current,
    other.cookie,
    digest(current),
    digest(other.cookie),
    'private-hint',
    '128.4.2',
    '203.0.113.17',
    'Private test network',
    network.host,
    '#fixture',
  ])
    assert.ok(!info.raw.includes(secret))
  assert.equal((await security({ password: 'bad', revoke: devices[1].id })).status, 403)
  assert.equal((await security({ password, revoke: devices[0].id })).status, 409)
  assert.equal(
    (await security({ password, revoke: devices[1].id, revokeOthers: true })).status,
    400,
  )
  assert.equal((await http('state', undefined, other.cookie)).status, 200)
  assert.equal((await security({ password, revoke: devices[1].id })).status, 200)
  assert.equal((await http('state', undefined, other.cookie)).status, 401)
  assert.equal(store.active(digest(other.cookie)), false)
  const third = await http('login', { password })
  assert.equal((await security({ password, revokeOthers: true })).status, 200)
  assert.equal((await http('state', undefined, third.cookie)).status, 401)
  assert.equal((await http('state', undefined, current)).status, 200)
  assert.equal(store.sql.get`SELECT count(*) AS n FROM devices`?.n, 1)
})

test('inactivity is enforced by the shared session deadline, never extended by read-only traffic', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const { http, password, store, login, stop } = await fixture()
  t.after(stop)
  const active = await login()
  const quiet = (await http('login', { password })).cookie
  const timeout = (lockMinutes: number) => http('security', { password, lockMinutes }, active)
  assert.equal((await timeout(2)).status, 400)
  assert.equal((await timeout(1)).status, 200)
  const session = async (cookie: string) =>
    (await http('session', undefined, cookie)).json as Session
  assert.equal((await session(active)).idle?.remainingMs, 60000)
  t.mock.timers.tick(40000)
  assert.equal((await http('state', undefined, quiet)).status, 200)
  assert.equal((await session(quiet)).idle?.remainingMs, 20000)
  assert.equal((await http('activity', {}, active)).status, 200)
  t.mock.timers.tick(20000)
  assert.equal(store.active(digest(quiet)), false)
  assert.equal((await session(quiet)).authenticated, false)
  assert.equal((await http('activity', {}, quiet)).status, 401)
  assert.equal((await session(active)).idle?.remainingMs, 40000)
  const fresh = await http('login', { password })
  assert.equal((fresh.json as Session).idle?.minutes, 1)
  assert.equal((await timeout(0)).status, 200)
  assert.equal((await session(active)).idle, undefined)
  assert.equal((await session(quiet)).authenticated, false)
  t.mock.timers.tick(70000)
  assert.equal((await session(fresh.cookie)).authenticated, true)
})

test('older sessions keep their security scope and expire on sign-out', async (t) => {
  const { http, login, stop } = await fixture()
  t.after(stop)
  const current = await login()
  const previous = current.replace('ghostlight', legacyNamespace)
  const state = async (cookie: string) => (await http('state', undefined, cookie)).status
  assert.equal(await state(previous), 200)
  assert.equal(await state(previous.replace('__Host-', '')), 401)
  assert.equal(await state(previous + '; __Host-ghostlight=invalid'), 401)
  const logout = await http('logout', {}, previous)
  assert.equal(logout.status, 200)
  assert.ok(
    logout.headers['set-cookie']?.some(
      (item: string) =>
        item.startsWith('__Host-' + legacyNamespace + '=;') && item.endsWith('Max-Age=0'),
    ),
  )
  assert.equal(await state(previous), 401)
  assert.equal(await state(current), 401)
})

test('sign-out revokes the session even when the audit log is unavailable', async (t) => {
  const { http, login, store, stop } = await fixture()
  t.after(stop)
  const current = await login()
  store.db.exec(`CREATE TEMP TRIGGER fail_audit BEFORE INSERT ON access_log
    BEGIN SELECT RAISE(ABORT, 'Audit unavailable'); END;`)
  const errors = t.mock.method(console, 'error', () => {})
  const logout = await http('logout', {}, current)
  assert.equal(logout.status, 200)
  assert.equal((logout.json as Session).authenticated, false)
  assert.match(logout.setCookie, /^__Host-ghostlight=; .*Max-Age=0$/)
  assert.equal((await http('state', undefined, current)).status, 401)
  assert.deepEqual(errors.mock.calls[0].arguments, ['Could not record sign-out.'])
})

test('upgrading keeps existing sessions, enforces absolute expiration and bounds audit retention', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const store = new Store(':memory:', randomBytes(32))
  t.after(() => store.close())
  const session = randomBytes(32).toString('hex')
  const deadline = Date.now() + 30000
  store.sql.run`INSERT INTO sessions VALUES(${session},${deadline})`
  const access = new Access(store)
  const info = () => access.info(session, true, (id) => id === session)
  const previous = info().devices[0]
  assert.ok(previous.current && previous.push)
  assert.equal(previous.lastActive, 0)
  assert.equal(previous.createdAt, deadline - sessionLifetime * 1000)
  new Access(store)
  assert.equal(info().devices[0].id, previous.id)
  access.change(session, 'Browser', { password: '', lockMinutes: 15 })
  access.touch(session)
  assert.equal(info().devices[0].expiresAt, deadline)
  for (let i = 0; i < 230; i++) access.record('Signed in', 'Browser')
  assert.equal(store.sql.get`SELECT count(*) AS n FROM access_log`?.n, 200)
  assert.equal(info().log.length, 100)
  t.mock.timers.tick(91 * 86400000)
  assert.equal(info().log.length, 0)
  assert.equal(info().devices.length, 0)
  assert.equal(deviceName('Unknown synthetic browser'), 'Browser')
})

test('passkey enrollment requires reauthentication, anti-CSRF checks and a session-bound one-time challenge', async (t) => {
  const { http, login, password, stop } = await fixture()
  t.after(stop)
  const first = await login()
  const second = (await http('login', { password })).cookie
  assert.equal((await http('add-passkey-options', { password: 'incorrect' }, first)).status, 403)
  assert.equal(
    (
      await http('add-passkey-options', { password }, first, {
        Origin: 'https://different.example.org',
      })
    ).status,
    403,
  )
  const start = await http('add-passkey-options', { password }, first)
  assert.match(
    start.setCookie,
    /^__Host-ghostlight-challenge=[a-f0-9]{64}; Path=\/; HttpOnly; SameSite=Strict; Max-Age=120; Secure/,
  )
  const options = start.json as {
    rp: { id: string; name: string }
    user: { name: string; displayName: string }
    authenticatorSelection: { residentKey: string; userVerification: string }
  }
  assert.equal(options.rp.id, new URL(origin).hostname)
  assert.equal(options.rp.name, 'Ghostlight')
  assert.equal(options.user.name, 'Ghostlight')
  assert.equal(options.user.displayName, 'Ghostlight')
  assert.equal(options.authenticatorSelection.residentKey, 'required')
  assert.equal(options.authenticatorSelection.userVerification, 'required')
  const add = (cookie: string) =>
    http('add-passkey', { response: {} }, cookie + '; ' + start.cookie)
  assert.equal((await add(second)).status, 403)
  assert.equal((await add(first)).status, 403)
  assert.equal(((await http('security', undefined, first)).json as SecurityInfo).passkeys.length, 0)
})

test('passkey sign-in options keep credential identifiers private and expire on time or first use', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const { http, login, store, stop } = await fixture()
  t.after(stop)
  await login()
  const privateId = randomBytes(32).toString('base64url')
  store.sql
    .run`INSERT INTO passkeys(credential,public_key,counter,device,created) VALUES(${privateId},${randomBytes(65)},0,'Browser',${Date.now()})`
  assert.equal(
    (await http('passkey-options', {}, '', { 'Sec-Fetch-Site': 'cross-site' })).status,
    403,
  )
  const start = async () => http('passkey-options', {})
  const finish = (cookie: string) => http('passkey', { response: {} }, cookie)
  const first = await start()
  const second = await start()
  assert.ok(!first.raw.includes(privateId))
  assert.notEqual(first.cookie, second.cookie)
  const options = first.json as {
    rpId: string
    challenge: string
    userVerification: string
    allowCredentials?: unknown[]
  }
  assert.equal(options.rpId, new URL(origin).hostname)
  assert.equal(options.userVerification, 'required')
  assert.ok(!options.allowCredentials?.length)
  assert.notEqual(options.challenge, (second.json as { challenge: string }).challenge)
  assert.equal((await finish('')).status, 403)
  assert.equal((await finish(first.cookie)).status, 400)
  assert.equal((await finish(first.cookie)).status, 403)
  t.mock.timers.tick(120001)
  assert.equal((await finish(second.cookie)).status, 403)
  assert.equal(store.sql.get`SELECT count(*) AS n FROM sessions`?.n, 1)
})

test('password confirmation rechecks the live session after slow verification', async (t) => {
  const { login, store, password, stop } = await fixture()
  t.after(stop)
  const session = digest(await login())
  const auth = new Auth(store, new URL(origin))
  const check = auth.reauthenticate(session, password, 'loopback')
  store.sql.run`DELETE FROM sessions`
  await assert.rejects(
    check,
    (error: unknown) => error instanceof HttpError && error.status === 401,
  )
  assert.equal(new Auth(store, new URL('http://127.0.0.1:8787')).passkeys.enabled, false)
})

test('A community alias shares the owner login but keeps request origins and passkeys site-specific', async (t) => {
  const shared = { Host: 'chat.example.org', Origin: 'https://chat.example.org' }
  const { http, login, stop, password } = await fixture({ communityOrigin: shared.Origin })
  t.after(stop)
  const original = await login()
  const request = (headers: Record<string, string>) => http('login', { password }, '', headers)
  assert.equal((await request({ Host: shared.Host })).status, 403)
  assert.equal((await request({ Origin: shared.Origin })).status, 403)
  assert.equal(
    (await request({ Host: 'other.example.org', Origin: 'https://other.example.org' })).status,
    403,
  )
  assert.equal((await request({ ...shared, 'Sec-Fetch-Site': 'cross-site' })).status, 403)
  const owner = await request(shared)
  assert.equal(owner.status, 200)
  assert.notEqual(owner.cookie, original)
  assert.equal((await http('state', undefined, owner.cookie, shared)).status, 200)
  assert.equal((await http('state', undefined, original)).status, 200)
  assert.equal(
    (
      await http(
        'state',
        undefined,
        owner.cookie.replace('ghostlight=', 'ghostlight-stage='),
        shared,
      )
    ).status,
    401,
  )
  const enrollment = await http('add-passkey-options', { password }, owner.cookie, shared)
  assert.equal((enrollment.json as { rp: { id: string } }).rp.id, shared.Host)
  const challenge = await http('passkey-options', {}, '', shared)
  assert.equal((challenge.json as { rpId: string }).rpId, shared.Host)
  const legacy = await http('passkey-options', {})
  assert.equal((legacy.json as { rpId: string }).rpId, new URL(origin).hostname)
  assert.equal((await http('passkey', { response: {} }, challenge.cookie)).status, 403)
  assert.equal((await http('passkey', { response: {} }, legacy.cookie, shared)).status, 403)
  await http('logout', {}, owner.cookie, shared)
  assert.equal((await http('state', undefined, owner.cookie, shared)).status, 401)
  assert.equal((await http('state', undefined, original)).status, 200)
})
