import assert from 'node:assert/strict'
import type { ServerResponse } from 'node:http'
import { EventEmitter } from 'node:events'
import { test } from 'node:test'
import type { Member, State, SyncState } from '../contract.ts'
import { applySync } from '../client/src/roster.ts'
import { IrcState, isEpicDisplay } from '../server/irc.ts'
import { SessionEvents, syncState } from '../server/session-events.ts'
import { network } from './fixture.ts'

function state(members: Member[]): State {
  const chat = {
    target: '#fixture',
    kind: 'channel',
    topic: '',
    joined: true,
    unread: 0,
    mentions: 0,
    readThrough: 0,
    lastId: 0,
    members,
  } as const
  return {
    networks: [
      {
        ...network,
        id: 'first',
        hasServerPassword: false,
        hasSaslPassword: false,
        currentNick: network.nick,
        status: 'online',
        error: '',
        chats: [chat],
      },
    ],
    scripts: [],
    themeRevision: 0,
    preferences: { revision: 0, display: {}, imagesOnly: {}, order: [] },
  }
}

test('sync reuses immutable aliases and clears them when the interpreter exits', () => {
  const online = state([])
  const runtime = { aliases: ['custom'], loads: [], commands: [], panels: [] }
  online.networks[0].epic = runtime
  const delta = JSON.stringify(syncState(online, online))
  assert.ok(!delta.includes('aliases'))
  const stable = applySync(online, JSON.parse(delta))
  assert.equal(stable.networks[0].epic, runtime)
  const reset = state([])
  reset.networks[0].status = 'reconnecting'
  const disconnected = JSON.parse(JSON.stringify(syncState(stable, reset)))
  assert.equal(disconnected.networks[0].epic, null)
  assert.deepEqual(applySync(stable, disconnected), reset)
  assert.deepEqual(applySync(reset, syncState(reset, online)), online)
})

test('member lists are reused while unchanged and immutable through roster changes', () => {
  const irc = new IrcState('Alice')
  irc.receive(':Alice JOIN #fixture')
  irc.receive(':Alice JOIN #other')
  irc.receive(':bob JOIN #fixture')
  const first = irc.members('#fixture')
  const other = irc.members('#other')
  irc.receive(':Alice TOPIC #fixture :another topic')
  assert.equal(irc.members('#fixture'), first)
  for (const line of [
    ':bob AWAY :away',
    ':Alice MODE #fixture +o bob',
    ':bob NICK :Fred',
    ':Fred QUIT :bye',
    ':bob JOIN #fixture',
    ':bob PART #fixture',
    ':server 353 Alice = #fixture :@Alice bob',
    ':server 366 Alice #fixture :end',
  ]) {
    const before = irc.members('#fixture')
    irc.receive(line)
    if (!line.includes(' 366 ')) assert.notEqual(irc.members('#fixture'), before)
    assert.equal(irc.members('#other'), other)
    assert.deepEqual(first, [
      { nick: 'Alice', prefix: '', away: false },
      { nick: 'bob', prefix: '', away: false },
    ])
  }
  irc.receive(':server 005 Alice PREFIX=(ov)!+ :supported')
  assert.equal(irc.members('#fixture')[0].prefix, '!')
  irc.receive(':server 353 Alice = #fixture :!Alice')
  const old = irc.members('#fixture')
  irc.receive(':server 366 Alice #fixture :end')
  assert.equal(old.length, 2)
  assert.equal(irc.members('#fixture').length, 1)
  irc.reset()
  assert.deepEqual(irc.members('#fixture'), [])
})

test('sparse roster updates round trip mode changes, departures, joins and reconnects', () => {
  const roster = Array.from({ length: 8000 }, (_, i) => ({
    nick: 'N' + i,
    prefix: '',
    away: false,
  }))
  const original = state(roster)
  const changed = roster.slice(0, -1)
  changed.unshift({ ...roster.at(-1)!, prefix: '@' })
  changed[4000] = { ...changed[4000], away: true }
  changed.splice(6000, 2, { nick: 'new', prefix: '', away: false })
  const next = state(changed)
  const delta = JSON.stringify(syncState(original, next))
  assert.ok(delta.length < 1500, 'A sparse update must not resend the full channel')
  const applied = applySync(original, JSON.parse(delta))
  assert.deepEqual(applied, next)
  assert.equal(applied.networks[0].chats[0].members[2], roster[1])
  const stable = applySync(applied, JSON.parse(JSON.stringify(syncState(applied, next))))
  assert.equal(stable.networks[0].chats[0].members, applied.networks[0].chats[0].members)
  const empty = state([])
  assert.deepEqual(applySync(next, syncState(next, empty)), empty)
  assert.deepEqual(applySync(empty, syncState(empty, next)), next)
  assert.throws(() => applySync(empty, JSON.parse(delta)), /roster/)
  assert.throws(() => applySync({ ...next, networks: [] }, syncState(next, next)), /roster/)
})

test('each stream starts with full state, older clients keep it, read failures end subscriptions', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let current = state([{ nick: 'Alice', prefix: '', away: false }])
  let available = true
  const events = new SessionEvents(() => {
    if (!available) throw new Error('Storage unavailable')
    return current
  })
  function subscribe(sync: boolean) {
    const frames: string[] = []
    const fake = Object.assign(new EventEmitter(), {
      writableLength: 0,
      writeHead() {},
      write(value: string) {
        frames.push(value)
      },
      end() {
        frames.push('end')
      },
    })
    events.open(fake as unknown as ServerResponse, sync)
    return frames
  }
  const first = current
  const modern = subscribe(true)
  const legacy = subscribe(false)
  const second = state([])
  current = second
  const recent = subscribe(true)
  events.changed()
  t.mock.timers.tick(150)
  const frame = (frames: string[]): SyncState => JSON.parse(frames[1].slice(5))
  assert.match(modern[0], /^state /)
  assert.match(modern[1], /^sync /)
  assert.match(legacy[1], /^state /)
  assert.deepEqual(applySync(first, frame(modern)), second)
  assert.deepEqual(applySync(second, frame(recent)), second)
  available = false
  events.changed()
  t.mock.timers.tick(150)
  for (const frames of [modern, recent, legacy]) assert.equal(frames[2], 'end')
  available = true
  assert.match(subscribe(true)[0], /^state /)
  events.stop()
})

test('only well-formed interpreter-scoped lookup references reach history', () => {
  const irc = new IrcState('Alice')
  const event = { level: 'OTHER', target: '#fixture', text: 'user information' }
  const lookup = { type: 'whois', id: 'f'.repeat(32) + '-42' } as const
  assert.equal(isEpicDisplay({ ...event, lookup }), true)
  assert.deepEqual(irc.display({ ...event, lookup })?.lookup, lookup)
  for (const malformed of [null, 1, {}, { ...lookup, type: 'other' }, { ...lookup, id: '42' }])
    assert.equal(isEpicDisplay({ ...event, lookup: malformed }), false)
})
