import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import type { Session } from '../contract.ts'
import { signalDaemon } from '../demo/daemon.ts'
import { clientAddress, createStage, registration } from '../demo/gateway.ts'
import { hosting } from '../server/hosting.ts'
import { api, origin } from './fixture.ts'

function address(peer: string, header?: string) {
  return {
    socket: { remoteAddress: peer },
    headers: { 'x-real-ip': header, 'x-forwarded-for': '192.0.2.10' },
  }
}

test('only the configured gateway peer can supply one client address', () => {
  const proxy = '192.0.2.22'
  const request = address('::ffff:192.0.2.22', '198.51.100.7')
  assert.equal(clientAddress(request), proxy)
  assert.equal(clientAddress(request, proxy), '198.51.100.7')
  assert.throws(() => clientAddress(request, '192.0.2.23'))
  for (const value of [
    undefined,
    '192.0.2.3, 192.0.2.2',
    'fe80::1%en0',
    '127.0.0.1\r\nQUIT',
    'invalid',
  ]) {
    assert.throws(() => clientAddress(address(proxy, value), proxy))
  }
  assert.equal(clientAddress(address('2001:db8:0:0::a')), '2001:db8::a')
})

test('WEBIRC uses a single literal client address and indicates browser TLS only when verified', () => {
  const secret = randomBytes(32).toString('hex')
  const line = (value: string, secure = false) =>
    registration(value, secret, secure).replace(secret, '<secret>')
  assert.equal(line('::ffff:192.0.2.4'), 'WEBIRC <secret> ghostlight 192.0.2.4 192.0.2.4\r\n')
  assert.equal(line('::1', true), 'WEBIRC <secret> ghostlight 0::1 0::1 :secure\r\n')
  assert.equal(line('2001:db8::1'), 'WEBIRC <secret> ghostlight 2001:db8::1 2001:db8::1\r\n')
  assert.throws(() => line('192.0.2.2\nNICK guest'))
  assert.throws(() => registration('192.0.2.2', '', true))
})

test('disabling hosting revokes every browser and clears the daemon selector after a failed save', async (t) => {
  const control = mkdtempSync('/tmp/ghostlight-stop-')
  const path = control + '/accounts.sqlite'
  const socket = control + '/hosting.sock'
  const gateway = createStage(origin, undefined, '127.0.0.1', {
    control,
    path,
    stageDial: () => async () => {
      throw new Error('No IRC connection in this fixture')
    },
  })
  t.after(async () => {
    try {
      await gateway.close()
    } finally {
      rmSync(control, { recursive: true, force: true })
    }
  })
  await gateway.ready
  gateway.server.listen(0, '127.0.0.1')
  await once(gateway.server, 'listening')
  await hosting(socket, { enabled: true, signup: true })
  const call = api(gateway.server)
  const headers = { 'X-Real-IP': '192.0.2.5' }
  const cookies: string[] = []
  for (const name of ['Alice', 'Bob']) {
    const body = { name, password: randomBytes(18).toString('hex') }
    const reply = await call('register', body, '', headers)
    assert.equal(reply.status, 200)
    cookies.push(reply.cookie)
  }
  const browsers = () =>
    Promise.all(
      cookies.map(async (cookie) => {
        const session = await call('session', undefined, cookie, headers)
        assert.equal(session.status, 200)
        return (session.json as Session).authenticated
      }),
    )
  assert.deepEqual(await browsers(), [true, true])
  assert.ok(existsSync(control + '/active'))

  // Only the first snapshot fails. The settings and second workspace remain writable.
  const disable = () => hosting(socket, { enabled: false, signup: false })
  const db = new DatabaseSync(path)
  try {
    db.exec(`CREATE TRIGGER fail_save BEFORE UPDATE OF snapshot ON stage_accounts
      WHEN OLD.name='Alice' BEGIN SELECT RAISE(ABORT, 'Simulated storage failure'); END;`)
    await assert.rejects(disable(), { status: 503 })
  } finally {
    db.exec('DROP TRIGGER IF EXISTS fail_save')
    db.close()
  }
  const status = await hosting(socket)
  assert.equal(status.enabled, false)
  assert.equal(status.clients, 0)
  assert.deepEqual(await browsers(), [false, false])
  assert.ok(!existsSync(control + '/active'))

  // An interrupted disable can leave a stale signal even after settings were committed.
  signalDaemon(control, 'unrealircd')
  assert.equal((await disable()).clients, 0)
  assert.ok(!existsSync(control + '/active'))
})
