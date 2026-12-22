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
