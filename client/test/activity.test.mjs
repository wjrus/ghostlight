import { test } from 'node:test'
import assert from 'node:assert/strict'
import { activityRows } from '../src/activity.ts'

const join = '*** Sky (visitor@example.org) has joined channel #radio'
const part = '*** Sky has left channel #radio because (Dinner break)'
const mode = '*** Mode change "+v Sky" on channel #radio by Pilot'
const quit = '*** Signoff: Sky (Quit: Dinner break (back later))'
const nick = '*** Sky is now known as SkyAway'
function event(id, text, extra = {}) {
  return {
    id,
    time: new Date(2026, 3, 8, 13, 0, id).getTime(),
    kind: 'event',
    text,
    target: '#radio',
    ...extra,
  }
}

test('collapse adjacent activity and preserve all original rows when opened or disabled', () => {
  const input = [join, nick, mode, part, join, quit].map((text, i) => event(i + 1, text))
  const collapsed = activityRows(input, -1, new Set())
  assert.deepEqual(collapsed, [
    {
      message: input[0],
      summary: '2 joins · 1 part · 1 quit · 1 nick change · 1 mode change',
      open: false,
    },
  ])
  const opened = activityRows(input, -1, new Set([1]))
  assert.equal(opened[0].open, true)
  assert.deepEqual(
    opened.map((row) => row.message),
    input,
  )
  assert.deepEqual(
    activityRows(input, -1),
    input.map((message) => ({ message })),
  )
})

test('nick changes and signoffs group independently and counts reset after chat', () => {
  const input = [nick, quit, '*** SkyAway is now known as Sky', '*** Signoff: Pilot ()'].map(
    (text, i) => event(i + 1, text),
  )
  const chat = event(5, nick, { kind: 'message' })
  const rows = activityRows([...input, chat, event(6, quit), event(7, part)], -1, new Set())
  assert.deepEqual(
    rows.map((row) => row.summary ?? row.message),
    ['2 quits · 2 nick changes', chat, '1 part · 1 quit'],
  )
})

test('activity groups stop at calendar and unread dividers, real chat, highlights and other notices', () => {
  const input = [event(1, join), event(2, mode), event(3, part), event(4, part)]
  const summary = (messages, unread = -1) =>
    activityRows(messages, unread, new Set()).map((row) => row.summary ?? row.message.id)
  assert.deepEqual(summary(input, 2), ['1 join · 1 mode change', '2 parts'])
  assert.deepEqual(summary(input, 1), [1, '2 parts · 1 mode change'])
  const nextDay = new Date(2026, 3, 9, 0).getTime()
  assert.deepEqual(summary([...input, event(5, join, { time: nextDay })]), [
    '1 join · 2 parts · 1 mode change',
    5,
  ])
  for (const split of [
    event(9, '*** Sky has quit'),
    event(9, '*** Signoff: Sky'),
    event(9, '*** Sky is now known as SkyAway (away)'),
    event(9, 'Sky is now SkyAway. This chat still sends to Sky.'),
    event(9, quit, { kind: 'message' }),
    event(9, nick, { kind: 'notice' }),
    event(9, quit, { kind: 'output' }),
    event(9, nick, { highlight: true }),
    event(9, quit, { target: '*' }),
    event(9, nick, { target: 'Sky' }),
    event(9, join, { kind: 'message' }),
    event(9, part, { highlight: true }),
  ]) {
    assert.deepEqual(summary([input[0], split, input[1]]), [1, 9, 2])
    assert.deepEqual(summary([...input.slice(0, 2), split, ...input.slice(2)]), [
      '1 join · 1 mode change',
      9,
      '2 parts',
    ])
  }
})
