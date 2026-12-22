import assert from 'node:assert/strict'
import { test } from 'node:test'
import { timelineRows } from '../src/reading.ts'

const who = [
  '#room           Bob       H@  user@example.org (Bob Example)',
  '#room           AnotherNa G+  guest@cloak.example.org (Another One)',
  '*** irc.example.org #room End of /WHO list.',
]
const list = [
  '*** Channel Users Topic',
  '*** #radio\t112    On the air',
  '*** #studio\t2      ',
  '*** Prv\t8      ',
  '*** End of /LIST ',
]
const links = [
  '*** irc.example.org      irc.example.org      0 Example IRC',
  '*** test.example.org     irc.example.org      1 Test IRC',
  '*** * End of LINKS ',
]
function messages(lines, target, lookup) {
  return lines.map((text, i) => ({
    id: i + 1,
    networkId: 'test',
    time: 1000 + i,
    text,
    target,
    kind: 'output',
    nick: '',
    lookup,
  }))
}
const rows = (messages, collapsed = [], unread = -1) =>
  timelineRows(messages, unread, undefined, new Set(collapsed))

test('WHO uses the actual channel, preserves flags and leaves shortened names alone', () => {
  const input = messages(who, '#room')
  const group = rows(input)
  assert.deepEqual(
    group.map((row) => row.message),
    input,
  )
  assert.equal(group[0].summary, 'WHO · #room')
  assert.deepEqual(group[1].reply, {
    type: 'who',
    nick: 'AnotherNa',
    flags: 'G+',
    address: 'guest@cloak.example.org',
    name: 'Another One',
  })
  assert.equal(group.at(-1).last, 'complete')
  assert.equal(rows(input, [group[0].groupKey]).length, 1)
  const channel = '#a-very-long-channel'
  const long = messages(
    [who[0].replace('#room          ', channel.slice(0, 15)), '*** ' + channel + ' End of WHO'],
    channel,
  )
  assert.equal(rows(long)[0].title, channel)
  const native = messages(['#room\tAFullNickname H   u@example.org (2 User)', who[2]], '#room')
  assert.equal(rows(native)[0].reply.name, '2 User')
})

test('LIST supports full, paged and truncated replies while preserving every action', () => {
  const input = messages(list, '*')
  const group = rows(input)
  assert.deepEqual(
    group.map((row) => row.message),
    input,
  )
  assert.equal(group[0].summary, 'LIST · 3 channels')
  assert.deepEqual(group[1].reply.channel, { name: '#radio', users: 112, topic: 'On the air' })
  assert.equal(group[2].reply.channel.topic, '')
  assert.equal(group[3].reply.channel.name, 'Prv')
  assert.equal(group[4].last, 'complete')
  assert.equal(rows(input, [group[0].groupKey]).length, 1)
  const partial = rows(input.slice(1, 4))
  assert.equal(partial[0].summary, 'LIST · Channels')
  assert.equal(partial.at(-1).last, 'partial')
  const truncated = rows(
    messages(
      [...list.slice(0, 3), '*** Channel list truncated. Request a narrower match.', list[4]],
      '*',
    ),
  )
  assert.equal(truncated[0].title, 'Channels')
  assert.ok(truncated.at(-2).reply.truncated)
  assert.equal(truncated.at(-1).last, 'complete')
})

test('LINKS requires a native lookup and keeps custom output in the original group', () => {
  const input = messages(links, '#room', { type: 'links', id: 'links-id' })
  const group = rows(input)
  assert.equal(group[0].summary, 'LINKS · 2 servers')
  assert.deepEqual(group[1].reply, {
    type: 'links',
    server: 'test.example.org',
    uplink: 'irc.example.org',
    hops: '1',
    description: 'Test IRC',
  })
  assert.equal(group.at(-1).last, 'complete')
  assert.equal(rows(input, ['links-id']).length, 1)
  assert.equal(rows(input.slice(0, -1)).at(-1).last, 'partial')
  input[1].text = 'Custom server output'
  assert.equal(rows(input)[0].summary, 'LINKS · 3 lines')
  assert.ok(rows(input).every((row) => !row.reply))
  assert.ok(rows(messages(links, '#room')).every((row) => !row.reply))
})

test('a clear separates new replies from a collapsed table above the viewport', () => {
  const input = messages(list, '*')
  const group = timelineRows(input, -1, undefined, new Set(['LIST:1']), 2)
  assert.deepEqual(
    group.map((row) => row.message.id),
    [1, 3, 4, 5],
  )
  assert.equal(group[1].open, true)
  assert.equal(group[1].reply.channel.name, '#studio')
})

test('participant text, other buffers, scripts and unrelated output stay separate', () => {
  for (const input of [messages(who, '#room'), messages(list, '*')]) {
    for (const change of [
      { kind: 'message' },
      { nick: 'bob' },
      { kind: 'notice' },
      { self: true },
      { target: '#other' },
      { highlight: true },
    ])
      assert.ok(
        rows(input.map((message) => ({ ...message, ...change }))).every((row) => !row.reply),
      )
    for (const change of [{ networkId: 'other' }, { time: 50_000 }, { text: 'different output' }])
      assert.ok(!rows([input[0], { ...input[1], ...change }])[0].reply)
    assert.ok(!rows(input, [], 1)[0].reply)
    assert.ok(rows([...input, ...input]).filter((row) => row.command).length === 2)
  }
  assert.ok(!rows(messages(['*** #chat 1 item', '*** #chat 2 items'], '*'))[0].reply)
  assert.ok(!rows(messages([who[0], '*** #other End of WHO'], '#room'))[0].reply)
})
