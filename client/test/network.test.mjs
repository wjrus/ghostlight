import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  networkBaseline,
  networkDraft,
  networkEdit,
  networkInput,
  networkIssue,
} from '../src/network.ts'

const example = {
  ...networkDraft(),
  host: 'irc.example.org',
  nick: 'demo',
  channels: 'lobby, #chat',
}

test('first connection uses TLS with explicit defaults and a nickname-derived identity', () => {
  const input = networkInput(example)
  assert.equal(input.name, 'irc.example.org')
  assert.equal(input.tls, true)
  assert.equal(input.skipCertificateVerification, false)
  assert.equal(input.tlsFingerprint, '')
  assert.equal(input.port, 6697)
  assert.equal(input.autoConnect, true)
  assert.equal(input.username, 'demo')
  assert.equal(input.realname, 'demo')
  assert.deepEqual(input.channels, ['#lobby', '#chat'])
  assert.equal(networkIssue(input), undefined)
})

test('default sidebar names follow host edits while a custom name lasts until cleared', () => {
  const original = networkInput({ ...example, host: 'a'.repeat(50) + '.example.org' })
  assert.equal(original.name, 'a'.repeat(48))
  const form = networkDraft(original)
  assert.equal(form.name, '')
  form.host = ' Other.Example.org '
  assert.equal(networkInput(form).name, 'other.example.org')
  form.name = '  The Radio Club  '
  const named = networkDraft(networkInput(form))
  assert.equal(named.name, 'The Radio Club')
  named.host = 'new.example.org'
  assert.equal(networkInput(named).name, 'The Radio Club')
  named.name = '  '
  assert.equal(networkInput(named).name, 'new.example.org')
})

test('no-op edits and renames never resubmit the opening settings or a stale channel list', () => {
  const network = { ...networkInput(example), hasServerPassword: true }
  const form = networkDraft(network)
  const original = networkInput(form, network)
  const baseline = networkBaseline({ ...network, connectionRevision: 'first' })
  const edit = (changes) => networkEdit(original, networkInput({ ...form, ...changes }, network))
  network.channels.push('#new')
  assert.deepEqual(baseline.previousChannels, ['#lobby', '#chat'])
  assert.equal(baseline.previousConnectionRevision, 'first')
  assert.equal(baseline.previousName, network.name)
  assert.equal(baseline.previousNick, network.nick)
  assert.equal(edit({}), 'rename')
  assert.equal(edit({ name: 'Radio', host: 'IRC.EXAMPLE.ORG', channels: 'lobby chat' }), 'rename')
  assert.equal(edit({ channels: '#chat, #lobby' }), 'channels')
  assert.equal(edit({ name: 'Radio', channels: '#lobby' }), 'channels')
  assert.equal(edit({ autoConnect: false }), 'disconnect')
  assert.equal(networkEdit({ ...original, autoConnect: false }, original), 'connect')
  for (const changes of [
    { host: 'other.example.org' },
    { port: 6698 },
    { nick: 'another' },
    { username: 'another' },
    { realname: 'Another' },
    { skipCertificateVerification: true },
    { tlsFingerprint: 'ab'.repeat(32) },
    { tls: false },
    { saslUsername: 'other' },
    { saslPassword: 'example' },
    { serverPassword: 'example' },
    { clearPassword: true },
  ])
    assert.equal(edit({ name: 'Radio', ...changes }), 'connection')
})

test('certificate verification is per network and cannot conflict with a pin or plaintext', () => {
  const pinned = { ...networkInput(example), tlsFingerprint: 'ab'.repeat(32) }
  const form = networkDraft(pinned)
  assert.equal(form.skipCertificateVerification, false)
  assert.equal(networkInput(form).tlsFingerprint, pinned.tlsFingerprint)
  form.skipCertificateVerification = true
  assert.match(networkIssue(networkInput(form)), /TLS/)
  form.tlsFingerprint = ''
  const unverified = networkInput(form, pinned)
  assert.equal(unverified.tlsFingerprint, '')
  assert.equal(unverified.tls, true)
  assert.equal(networkIssue(unverified, pinned), undefined)
  assert.equal(networkDraft(unverified).skipCertificateVerification, true)
  assert.ok(networkIssue({ ...unverified, tls: false }))
  assert.equal(networkDraft().skipCertificateVerification, false)
})

test('turning off verification requires a fresh decision for every saved credential', () => {
  const previous = {
    ...networkInput(example),
    saslUsername: 'demo',
    hasSaslPassword: true,
    hasServerPassword: true,
  }
  const form = { ...networkDraft(previous), skipCertificateVerification: true }
  for (const change of [{}, { clearPassword: true }, { clearSasl: true }]) {
    const input = networkInput({ ...form, ...change }, previous)
    assert.match(networkIssue(input, previous), /Re-enter or clear saved passwords/)
  }
  const cleared = networkInput({ ...form, clearPassword: true, clearSasl: true }, previous)
  assert.equal(networkIssue(cleared, previous), undefined)
  const replaced = networkInput(
    { ...form, serverPassword: 'example', saslPassword: 'example' },
    previous,
  )
  assert.equal(networkIssue(replaced, previous), undefined)
  const alreadyUnverified = { ...previous, skipCertificateVerification: true }
  const edit = networkInput(networkDraft(alreadyUnverified), alreadyUnverified)
  assert.equal(networkIssue(edit, alreadyUnverified), undefined)
  assert.equal(
    networkIssue({ ...edit, skipCertificateVerification: false }, alreadyUnverified),
    undefined,
  )
  assert.match(
    networkIssue({ ...edit, host: 'other.example.org' }, alreadyUnverified),
    /changing servers/,
  )
})

test('editing an existing network preserves secrets by omission until explicitly cleared', () => {
  const previous = {
    ...networkInput(example),
    saslUsername: 'demo',
    hasSaslPassword: true,
    hasServerPassword: true,
  }
  const form = networkDraft(previous)
  const unchanged = networkInput(form, previous)
  assert.equal(networkIssue(unchanged, previous), undefined)
  assert.doesNotMatch(JSON.stringify(unchanged), /saslPassword|serverPassword/)
  for (const changed of [{ host: 'other.example.org' }, { port: 6698 }]) {
    assert.match(
      networkIssue(networkInput({ ...form, ...changed }, previous), previous),
      /Re-enter/,
    )
  }
  assert.match(networkIssue({ ...unchanged, tls: false }, previous), /TLS/)
  const cleared = networkInput(
    { ...form, clearSasl: true, clearPassword: true, tls: false },
    previous,
  )
  assert.equal(cleared.saslPassword, '')
  assert.equal(cleared.saslUsername, '')
  assert.equal(cleared.serverPassword, '')
  assert.equal(networkIssue(cleared, previous), undefined)
})

test('input validation rejects malformed addresses, identities and oversized credentials', () => {
  for (const changes of [
    { host: '127.0.0.1' },
    { port: 1 },
    { nick: '2bob' },
    { username: 'bad user' },
    { channels: '#bad:room' },
    { channels: '#room, #ROOM' },
    { serverPassword: 'invalid space' },
    { saslUsername: 'name' },
    { saslPassword: 'example' },
    { serverPassword: '🙂'.repeat(65) },
    { tls: false, serverPassword: 'example' },
  ])
    assert.ok(networkIssue(networkInput({ ...example, ...changes })))
})
