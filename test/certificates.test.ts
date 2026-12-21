import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Certificates, type Inspector } from '../server/certificates.ts'
import type { Network } from '../contract.ts'
import { fixture, network } from './fixture.ts'

const fingerprint = Array(32).fill('AB').join(':')
const other = Array(32).fill('CD').join(':')
const inspect: Inspector = async ({ host, port }) => ({
  info: {
    host,
    port,
    fingerprint,
    matchesHost: false,
    selfSigned: true,
    trusted: false,
    commonName: 'alternate.example.org',
    validFrom: Date.now() - 1000,
    validTo: Date.now() + 86_400_000,
  },
  pem: 'synthetic server-only certificate',
})

test('a certificate pin requires an explicit review for this exact host, port and fingerprint', async () => {
  const certs = new Certificates(inspect)
  const pin = { ...network, tlsFingerprint: fingerprint }
  assert.throws(() => certs.settings(pin), /Inspect/)
  const meta = await certs.review({ ...network, host: 'IRC.EXAMPLE.ORG' })
  assert.equal(meta.fingerprint, fingerprint)
  assert.throws(() => certs.settings({ ...pin, tlsFingerprint: other }), /Inspect/)
  assert.throws(() => certs.settings({ ...pin, tls: false }), /TLS/)
  assert.throws(() => certs.settings({ ...pin, tlsFingerprint: '*' }), /Invalid/)
  for (const change of [{ host: 'second.example.org' }, { port: 6698 }]) {
    assert.throws(() => certs.settings({ ...pin, ...change }), /Inspect/)
    const saved = certs.settings(pin)
    // Even when the same public certificate is served in two places, reviewing
    // the second host must never approve an implicit transfer of trust.
    await certs.review({ ...network, ...change })
    assert.throws(() => certs.settings({ ...network, ...change }, saved), /previous certificate/)
    assert.throws(() => certs.settings({ ...pin, ...change }, saved), /previous certificate/)
    assert.throws(
      () => certs.settings({ ...network, ...change, previousFingerprint: fingerprint }, saved),
      /previous certificate/,
    )
    const explicit = certs.settings({ ...pin, ...change, previousFingerprint: fingerprint }, saved)
    assert.equal(explicit.tlsFingerprint, fingerprint)
    assert.equal(explicit.pinnedCertificate, saved.pinnedCertificate)
  }
})

test('encryption-only TLS requires a boolean opt-in and cannot coexist with a pin or plaintext', async () => {
  const certs = new Certificates(inspect)
  const unverified = { ...network, skipCertificateVerification: true }
  assert.equal(certs.settings({ ...network }).skipCertificateVerification, false)
  for (const value of ['true', 'false', 1, null]) {
    assert.throws(
      () => certs.settings({ ...network, skipCertificateVerification: value }),
      /Invalid/,
    )
  }
  assert.throws(() => certs.settings({ ...unverified, tls: false }), /TLS/)
  await certs.review({ ...network })
  const pinned = certs.settings({ ...network, tlsFingerprint: fingerprint })
  const edit = { ...unverified, previousSkipCertificateVerification: false }
  assert.throws(() => certs.settings(edit, pinned), /Remove the trusted certificate/)
  const updated = certs.settings(
    { ...edit, tlsFingerprint: '', previousFingerprint: fingerprint },
    pinned,
  )
  assert.equal(updated.skipCertificateVerification, true)
  assert.equal(updated.tlsFingerprint, undefined)
  assert.equal(updated.pinnedCertificate, undefined)
  assert.throws(() => certs.settings({ ...network }, updated), /changed elsewhere/)
  assert.throws(() => certs.settings(edit, updated), /changed elsewhere/)
  const restored = certs.settings(
    { ...network, previousSkipCertificateVerification: true, skipCertificateVerification: false },
    updated,
  )
  assert.equal(restored.skipCertificateVerification, false)
  assert.throws(
    () => certs.settings({ ...unverified, previousSkipCertificateVerification: true }, restored),
    /changed elsewhere/,
  )
})

test('turning off verification cannot silently reuse saved server or SASL passwords', async (t) => {
  const app = await fixture()
  t.after(app.stop)
  const cookie = await app.login()
  const save = (body: object) => app.http('network', { ...network, ...body }, cookie)
  const created = await save({
    serverPassword: 'synthetic-server',
    saslUsername: 'alice',
    saslPassword: 'synthetic-sasl',
  })
  assert.equal(created.status, 200)
  const edit = {
    id: (created.json as Network).id,
    skipCertificateVerification: true,
    previousSkipCertificateVerification: false,
  }
  for (const change of [{ serverPassword: '' }, { saslPassword: '' }]) {
    const refused = await save({ ...edit, ...change })
    assert.equal(refused.status, 400)
    assert.match(refused.raw, /Re-enter or clear/)
  }
  assert.equal(app.store.networks()[0].config.skipCertificateVerification, false)
  const updated = await save({ ...edit, serverPassword: 'synthetic-new', saslPassword: '' })
  assert.equal(updated.status, 200)
  assert.doesNotMatch(updated.raw, /synthetic/)
  assert.equal((updated.json as Network).skipCertificateVerification, true)
  const renamed = await save({
    ...edit,
    name: 'New name',
    previousSkipCertificateVerification: true,
  })
  assert.equal(renamed.status, 200)
  const saved = app.store.networks()[0].config
  assert.equal(saved.skipCertificateVerification, true)
  assert.equal(saved.serverPassword, 'synthetic-new')
  assert.equal(saved.saslPassword, '')
})

test('expired observations, invalid dates, new trust and stale edits fail closed', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 })
  const pin = { ...network, tlsFingerprint: fingerprint }
  const certs = new Certificates(inspect)
  await certs.review({ ...network })
  const saved = certs.settings(pin)
  t.mock.timers.tick(610_000)
  assert.throws(() => certs.settings(pin), /Inspect/)
  assert.deepEqual(certs.settings({ ...network }, saved), saved)
  for (const change of [
    { trusted: true },
    { validTo: Date.now() - 500 },
    { validFrom: Date.now() + 500 },
  ]) {
    const restricted = new Certificates(async (...args) => {
      const result = await inspect(...args)
      return { ...result, info: { ...result.info, ...change } }
    })
    await restricted.review({ ...network })
    assert.throws(() => restricted.settings(pin), /verification|validity/)
  }
  assert.throws(
    () => certs.settings({ ...network, tlsFingerprint: '' }, saved),
    /changed elsewhere/,
  )
  assert.throws(
    () => certs.settings({ ...pin, previousFingerprint: other }, saved),
    /changed elsewhere/,
  )
  const cleared = certs.settings(
    { ...network, tlsFingerprint: '', previousFingerprint: fingerprint },
    saved,
  )
  assert.equal(cleared.pinnedCertificate, undefined)
  assert.equal(cleared.tlsFingerprint, undefined)
})

test('authenticated inspection accepts only supported endpoints and never exposes internal certificates or credentials', async (t) => {
  let checks = 0
  const app = await fixture({
    inspectCertificate: async (endpoint, signal) => {
      assert.deepEqual(endpoint, { host: network.host, port: network.port })
      checks++
      return inspect(endpoint, signal)
    },
  })
  t.after(app.stop)
  const cookie = await app.login()
  const api = (path: string, body?: object) => app.http(path, body, cookie)
  for (const change of [
    { host: 'localhost' },
    { host: '127.0.0.1' },
    { port: 22 },
    { port: '6697' },
  ])
    assert.equal((await api('certificate', { ...network, ...change })).status, 400)
  assert.equal(checks, 0)
  const probe = await api('certificate', { ...network, serverPassword: 'synthetic-secret' })
  assert.equal(probe.status, 200)
  assert.equal(checks, 1)
  const created = await api('network', {
    ...network,
    serverPassword: 'synthetic-secret',
    tlsFingerprint: fingerprint,
    pinnedCertificate: 'forged',
  })
  assert.equal(created.status, 200)
  const stored = app.store.networks()[0].config
  assert.equal(stored.pinnedCertificate, 'synthetic server-only certificate')
  assert.equal((created.json as Network).tlsFingerprint, fingerprint)
  for (const reply of [probe, created, await api('state')]) {
    assert.doesNotMatch(reply.raw, /synthetic|pinnedCertificate|forged/)
  }
  const id = (created.json as Network).id
  const changed = await api('network', {
    ...network,
    id,
    tlsFingerprint: '',
    previousFingerprint: '',
  })
  assert.equal(changed.status, 409)
  const cleared = await api('network', {
    ...network,
    id,
    tlsFingerprint: '',
    previousFingerprint: fingerprint,
  })
  assert.equal(cleared.status, 200)
  assert.equal(app.store.networks()[0].config.pinnedCertificate, undefined)
})
