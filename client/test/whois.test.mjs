import assert from 'node:assert/strict'
import { test } from 'node:test'
import { timelineRows } from '../src/reading.ts'
import { whoisChannels, whoisEnd, whoisFields } from '../src/whois.ts'

const identity = '*** Nova is ~nova@cloak.example.org (Nova (studio))'
const channels = '*** on channels: @#radio +#music #chat '
const end = '*** nova End of /WHOIS list. '

test('stock EPIC5 WHOIS output becomes labeled fields without losing server text', () => {
  const fields = (text) => whoisFields('Nova', text)
  assert.deepEqual(fields(identity), [
    { label: 'User', value: '~nova@cloak.example.org' },
    { label: 'Name', value: 'Nova (studio)' },
  ])
  assert.deepEqual(fields(channels), [{ label: 'Channels', value: '@#radio +#music #chat' }])
  assert.deepEqual(fields('*** on irc via server irc.example.org (Example IRC)'), [
    { label: 'Server', value: 'irc.example.org (Example IRC)' },
  ])
  assert.deepEqual(fields('*** Nova is actually using ~nova@example.org'), [
    { label: 'Real host', value: '~nova@example.org' },
  ])
  assert.deepEqual(
    fields('*** Nova has been idle 17 minutes, signed on at Thu Jan 01 12:34:56 2026'),
    [
      { label: 'Idle', value: '17 minutes' },
      { label: 'Signed on', value: 'Thu Jan 01 12:34:56 2026' },
    ],
  )
  assert.deepEqual(fields('*** NOVA has been idle 42 seconds'), [
    { label: 'Idle', value: '42 seconds' },
  ])
  assert.deepEqual(fields('*** Nova is logged in as studio '), [
    { label: 'Account', value: 'studio' },
  ])
  assert.deepEqual(fields('*** Nova is using a secure connection '), [
    { label: 'Security', value: 'Secure connection' },
  ])
  assert.deepEqual(fields('*** Nova is away: <lunch>'), [{ label: 'Away', value: '<lunch>' }])
  for (const raw of [
    '*** Other is away: lunch',
    '*** Nova is logged in as two words',
    '*** Nova: No such nick/channel',
    '\x02Custom WHOIS\x0f',
  ])
    assert.deepEqual(fields(raw), [])
})

test('WHOIS recognizes server-specific security, mode and connection details', () => {
  const fields = (body) => whoisFields('Nova', '*** NOVA ' + body + ' ')
  assert.deepEqual(fields('is using a Secure Connection'), [
    { label: 'Security', value: 'Secure connection' },
  ])
  assert.deepEqual(fields('is using a Secure Connection [TLSv1.3/TLS_AES_256_GCM_SHA384]'), [
    { label: 'Security', value: 'Secure connection [TLSv1.3/TLS_AES_256_GCM_SHA384]' },
  ])
  assert.deepEqual(fields('is using modes +ixz'), [{ label: 'Modes', value: '+ixz' }])
  assert.deepEqual(fields('is connecting from *@192.0.2.58 192.0.2.58'), [
    { label: 'IP', value: '192.0.2.58' },
  ])
  assert.deepEqual(fields('is connecting from test@host.example.org 2001:db8::21'), [
    { label: 'Real host', value: 'test@host.example.org' },
    { label: 'IP', value: '2001:db8::21' },
  ])
  assert.deepEqual(fields('is actually using test@192.0.2.58'), [
    { label: 'Real host', value: 'test@192.0.2.58' },
  ])
  assert.deepEqual(fields('* * is connected via the ghostlight WebIRC gateway'), [
    { label: 'Gateway', value: 'ghostlight (WEBIRC)' },
  ])
  for (const old of ['', 'old '])
    assert.deepEqual(fields('has ' + old + 'client certificate fingerprint abc123'), [
      { label: old ? 'Old cert' : 'Cert', value: 'abc123' },
    ])
  assert.deepEqual(fields('is using a secure connection according to a script'), [])
  assert.deepEqual(fields('is using modes +ixz custom message'), [])
  assert.deepEqual(whoisFields('Nova', '*** Other is connecting from *@192.0.2.58 192.0.2.58'), [])
})

test('operator WHOIS shows server notices, privileges, security groups and gateway details', () => {
  const fields = (body) => whoisFields('Nova', '*** NOVA ' + body + ' ')
  assert.deepEqual(fields('is using modes +ioxz bcdkOS'), [
    { label: 'Modes', value: '+ioxz' },
    { label: 'Snomask', value: 'bcdkOS' },
  ])
  for (const suffix of ['', ' (admin)', ' (admin) [example-admin]']) {
    assert.deepEqual(fields('is an IRC Operator' + suffix), [
      { label: 'Operator', value: 'IRC Operator' + suffix },
    ])
  }
  assert.deepEqual(fields('is in security-groups: unknown-users,webirc-users,tls-users'), [
    { label: 'Groups', value: 'unknown-users, webirc-users, tls-users' },
  ])
  const gateway = ' is connecting via WebIRC gateway example'
  const name = { label: 'Gateway', value: 'example (WEBIRC)' }
  assert.deepEqual(fields('192.0.2.1 192.0.2.1' + gateway), [
    name,
    { label: 'Via', value: '192.0.2.1' },
  ])
  assert.deepEqual(fields('proxy.example.org 2001:db8::3' + gateway), [
    name,
    { label: 'Via', value: 'proxy.example.org 2001:db8::3' },
  ])
  assert.deepEqual(fields('* *' + gateway), [name])
  assert.deepEqual(fields('* * is connecting via a WebIRC gateway'), [
    { label: 'Gateway', value: 'WEBIRC' },
  ])
  assert.deepEqual(fields('is an IRC Operator (admin) [example] custom reply'), [])
  assert.deepEqual(fields('is in security-groups: a,b custom reply'), [])
  assert.deepEqual(whoisFields('Other', '*** Nova is an IRC Operator'), [])
})

test('channel controls retain status prefixes and target only valid channel names', () => {
  assert.deepEqual(whoisChannels('@+#radio +#chat #music @&local #bad:name other'), [
    { token: '@+#radio', channel: '#radio' },
    { token: '+#chat', channel: '#chat' },
    { token: '#music', channel: '#music' },
    { token: '@&local', channel: '&local' },
    { token: '#bad:name', channel: undefined },
    { token: 'other', channel: undefined },
  ])
})

test('only a matching end marker finishes the reply', () => {
  assert.ok(whoisEnd('Nova', end))
  assert.ok(whoisEnd('nova', '*** Nova End of WHOIS'))
  assert.ok(!whoisEnd('Other', end))
  assert.ok(!whoisEnd('Nova', '*** Nova is away: End of WHOIS'))
})

test('WHOIS frames follow contiguous native output, keeping every message and its ID', () => {
  const lookup = { type: 'whois', id: 'one' }
  const lines = [identity, channels, 'custom detail', end].map((text, id) => ({
    id: id + 1,
    text,
    kind: 'output',
    nick: '',
    lookup,
  }))
  const rows = (messages) => timelineRows(messages, -1, undefined, new Set())
  const open = rows(lines)
  assert.deepEqual(
    open.map((row) => row.message),
    lines,
  )
  assert.ok(open.every((row) => row.reply.type === 'whois' && row.reply.nick === 'Nova'))
  assert.equal(open[0].summary, 'WHOIS · Nova')
  assert.equal(open[1].last, undefined)
  assert.equal(open.at(-1).last, 'complete')
  assert.equal(rows(lines.slice(0, 2)).at(-1).last, 'partial')
  const closed = timelineRows(lines, -1, undefined, new Set(['one']))
  assert.equal(closed.length, 1)
  assert.equal(closed[0].reply.nick, 'Nova')
  assert.equal(closed[0].open, false)
  for (const messages of [
    lines.slice(1),
    lines.map((row) => ({ ...row, lookup: undefined })),
    lines.map((row) => ({ ...row, lookup: { ...lookup, type: 'whowas' } })),
    lines.map((row) => ({ ...row, kind: 'message' })),
    [lines[0], { ...lines[1], lookup: undefined }, lines[2], lines[3]],
    [lines[0], { ...lines[1], text: '*** Other is user@example.org (Other)' }, lines[2], lines[3]],
  ])
    assert.ok(rows(messages).every((row) => !row.reply))
})
