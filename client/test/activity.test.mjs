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

function output(id, text, extra) {
  return event(id, '*** ' + text, { kind: 'output', ...extra })
}

const users = output(2, 'Users on #RADIO: @Pilot +sKY Guest')
const modes = output(3, 'Mode for channel #radio is "+nt"')
const created = output(4, 'Channel #radio was created at Wed Dec 16 02:36:36 2026')

test('each personal join gets its own expandable row, including in older history', () => {
  const initial = [event(1, join), users, modes, created]
  const again = [
    event(100, join),
    output(101, 'Topic for #radio: Now playing'),
    output(102, 'The topic was set by Pilot 30 sec ago'),
    output(103, 'Users on #radio: @Pilot Guest'),
    output(104, 'Users on #radio: @+Sky'),
    output(105, 'Mode for channel #radio is "+t"'),
  ]
  const input = [...initial, ...again, event(106, part), event(107, mode)]
  const rows = activityRows(input, 4, new Set())
  assert.deepEqual(
    rows.map((row) => [row.message.id, row.summary, row.open]),
    [
      [1, 'Joined #radio', false],
      [100, 'Joined #radio', false],
      [106, '1 part · 1 mode change', false],
    ],
  )
  const opened = activityRows(input, -1, new Set([1, 100, 106]))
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

test('keep other joins, manual output, chat and unrelated channel activity visible', () => {
  const first = event(1, join)
  const summary = (messages, unread = -1) =>
    activityRows(messages, unread, new Set()).map((row) => row.summary ?? row.message.id)
  for (const changed of [
    { kind: 'message' },
    { kind: 'notice' },
    { kind: 'event' },
    { nick: 'Bot' },
    { highlight: true },
    { networkId: 'another' },
    { target: '#other' },
    { lookup: { type: 'whois', id: 'a' } },
    { time: first.time + 60_000 },
    { text: '*** Users on #radio: @SkyAway' },
    { text: '*** Users on #other: @Sky' },
  ]) {
    assert.deepEqual(summary([first, { ...users, ...changed }, modes]), [1, 2, 3])
  }
  assert.deepEqual(summary([{ ...first, kind: 'message' }, users]), [1, 2])
  assert.deepEqual(summary([event(1, join.replace('#radio', '#other')), users]), [1, 2])
  assert.deepEqual(summary([first, modes, created]), [1, 3, 4])
  assert.deepEqual(summary([first, users, modes], 1), [1, 2, 3])
  assert.deepEqual(summary([first, users, modes], 2), ['Joined #radio', 3])
  const midnight = new Date(2026, 3, 9, 0).getTime()
  assert.deepEqual(
    summary([
      { ...first, time: midnight - 10 },
      { ...users, time: midnight },
    ]),
    [1, 2],
  )
  assert.deepEqual(summary([first, users, modes, created, { ...modes, id: 5 }]), [
    'Joined #radio',
    5,
  ])
  assert.deepEqual(summary([first, users, { ...modes, kind: 'message' }, created]), [
    'Joined #radio',
    3,
    4,
  ])
  assert.deepEqual(summary([event(0, quit), first, users, modes, event(4, part)]), [
    0,
    'Joined #radio',
    4,
  ])
})

test('personal joins include EPIC mode defaults with the matching mode and creation details', () => {
  const first = event(1, join)
  const warning = event(3, 'Defaulting +z to CHANMODE type D', { kind: 'output' })
  const mode = output(5, 'Mode for channel #RADIO is "+stnzc"')
  const date = { ...created, id: 6, time: mode.time }
  const summarize = (details, unread = -1) =>
    activityRows([first, users, ...details], unread, new Set()).map(
      (row) => row.summary ?? row.message.id,
    )
  for (const defaults of [
    [warning],
    [warning, { ...warning, id: 4, text: 'Defaulting +c to CHANMODE type D' }],
  ]) {
    const details = [...defaults, mode, date]
    assert.deepEqual(summarize(details), ['Joined #radio'])
    const input = [first, users, ...details]
    assert.deepEqual(
      activityRows(input, -1, new Set([1])).map((row) => row.message),
      input,
    )
  }
  // Mode defaults have no channel name of their own. Require the complete reply.
  assert.deepEqual(summarize([warning]), ['Joined #radio', 3])
  assert.deepEqual(summarize([warning, mode, date], 3), ['Joined #radio', 3, 5, 6])
  assert.deepEqual(summarize([warning, mode, date], 4), ['Joined #radio', 6])
  assert.deepEqual(summarize([warning, output(5, 'Mode for channel #else is "+z"')]), [
    'Joined #radio',
    3,
    5,
  ])
  for (const change of [
    { kind: 'message' },
    { kind: 'notice' },
    { highlight: true },
    { text: 'Defaulting +z to CHANMODE type D instead' },
    { networkId: 'elsewhere' },
    { target: '#else' },
  ]) {
    assert.deepEqual(summarize([{ ...warning, ...change }, mode, date]), ['Joined #radio', 3, 5, 6])
  }
})

test('creating a channel folds its initial server MODE only with the matching self join', () => {
  const first = event(1, join)
  const initial = event(2, '*** Mode change "+nt" on channel #radio by irc.example.org')
  const names = output(3, 'Users on #radio: @Sky')
  const input = [first, initial, names, { ...modes, id: 4 }, { ...created, id: 5 }]
  const summary = (messages, unread = -1) =>
    activityRows(messages, unread, new Set()).map((row) => row.summary ?? row.message.id)
  assert.deepEqual(summary(input), ['Joined #radio'])
  assert.deepEqual(
    activityRows(input, -1, new Set([1])).map((row) => row.message),
    input,
  )
  assert.deepEqual(summary(input, 2), ['1 join · 1 mode change', 3, 4, 5])
  for (const other of [
    { text: mode },
    { text: initial.text.replace('irc.example.org', 'Pilot') },
    { text: initial.text.replace('#radio', '#else') },
    { text: initial.text.replace('+nt', '+o Sky') },
    { networkId: 'elsewhere' },
    { highlight: true },
    { time: first.time + 6000 },
    { kind: 'message' },
  ])
    assert.ok(
      !activityRows([first, { ...initial, ...other }, names], -1, new Set()).some(
        (row) => row.joined,
      ),
    )
  assert.deepEqual(summary([first, initial, output(3, 'Users on #radio: @Pilot')]), [
    '1 join · 1 mode change',
    3,
  ])
  assert.deepEqual(summary([first, names, initial]), ['Joined #radio', 2])
})
