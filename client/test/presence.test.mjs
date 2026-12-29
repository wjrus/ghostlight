import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  advance,
  begin,
  browserPresence,
  defaults,
  issue,
  nickList,
  storedProgress,
} from '../src/presence.ts'
import { commonChannels, whoisLine } from '../src/profile.ts'

function fixture() {
  const member = { nick: 'Alice_', away: false, prefix: '' }
  const network = {
    id: 'one',
    currentNick: 'ALICE_',
    connectedAt: 100,
    status: 'online',
    chats: [{ target: '#radio', kind: 'channel', joined: true, members: [member] }],
  }
  return { member, network }
}
test('profile results follow one matching EPIC5 group and retain the reported account', () => {
  const { network } = fixture()
  assert.deepEqual(
    commonChannels(network, 'Alice_').map((item) => item.target),
    ['#radio'],
  )
  const chat = { networkId: 'one', target: '#RADIO' }
  const reply = {
    networkId: 'one',
    target: '#radio',
    text: '*** Bob is user@example.org (Bob Example)',
    lookup: { id: 'first', type: 'whois' },
  }
  assert.equal(whoisLine('bob', chat, reply).id, 'first')
  assert.equal(
    whoisLine('bob', chat, { ...reply, text: '*** Bob is logged in as studio' }, 'first').account,
    'studio',
  )
  assert.equal(
    whoisLine('bob', chat, { ...reply, text: '*** on channels: @#radio' }, 'first').id,
    'first',
  )
  assert.equal(
    whoisLine('bob', chat, { ...reply, text: '*** Bob End of WHOIS' }, 'first').end,
    true,
  )
  assert.equal(whoisLine('bob', chat, { ...reply, target: '#different' }), undefined)
  assert.equal(whoisLine('bob', chat, { ...reply, lookup: undefined }), undefined)
  assert.equal(whoisLine('alice', chat, reply), undefined)
  assert.equal(whoisLine('bob', chat, reply, 'second'), undefined)
})
test('preferred names are validated and only the IRC service can request recovery', () => {
  const { network } = fixture()
  const state = begin(network)
  const options = { nicks: nickList('Taken, Alice Alice_'), recover: true }
  assert.equal(issue(options), '')
  assert.ok(issue({ ...options, nicks: ['A', 'a'] }))
  assert.ok(issue({ ...options, nicks: ['a\n/quit'] }))
  assert.ok(issue({ ...options, nicks: ['/nick'] }))
  assert.ok(issue({ ...options, nicks: [] }))
  assert.ok(issue({ ...options, nicks: ['One', 'Two', 'Three', 'Four', 'Five', 'Six'] }))
  network.nicknames = options
  assert.equal(advance(network, 0, state, 100, 900000), undefined)
  assert.equal(advance(network, 1, state, 100, 900000), undefined)
})
test('an old browser list migrates only for its owner network and preserves local away progress', () => {
  const { network } = fixture()
  Object.assign(network, { host: 'irc.example.org', port: 6697, tls: true })
  const nicknames = { nicks: ['Alice', 'Alice_'], recover: true }
  const status = { ...begin(network), away: 'requested', changed: 20 }
  const old = {
    ...nicknames,
    server: 'irc.example.org:6697:true',
    minutes: 5,
    status: { ...status, nick: 'Alice_', attempts: 1, nextAttempt: 5000 },
  }
  const raw = JSON.stringify(old)
  const initial = browserPresence(network, raw, false)
  assert.deepEqual(initial.legacy, nicknames)
  assert.deepEqual(initial.status, status)
  assert.equal(initial.minutes, 5)
  assert.equal(initial.migrated, false)
  const hosted = browserPresence(network, raw, true)
  assert.equal(hosted.legacy, undefined)
  assert.equal(hosted.minutes, 5)
  for (const change of [{ host: 'other.example.org' }, { port: 7000 }, { tls: false }]) {
    const moved = browserPresence({ ...network, ...change }, raw, false)
    assert.equal(moved.legacy, undefined)
    assert.equal(moved.minutes, 0)
  }
  for (const invalid of [{ nicks: [] }, { nicks: ['bad name'] }, { recover: 1 }, { minutes: 1 }]) {
    assert.equal(
      browserPresence(network, JSON.stringify({ ...old, ...invalid }), false).legacy,
      undefined,
    )
  }
  assert.equal(browserPresence(network, '{', false).legacy, undefined)
  for (const saved of [
    defaults,
    { ...nicknames, recover: false },
    { nicks: ['Other'], recover: true },
  ]) {
    const synced = browserPresence({ ...network, nicknames: saved }, raw, false)
    assert.equal(synced.legacy, undefined)
    assert.equal(synced.migrated, true)
    assert.deepEqual(synced.status, status)
  }
})
test('only confirmed automatic away is cleared, once, after trusted activity', () => {
  const { network, member } = fixture()
  const state = begin(network)
  assert.equal(advance(network, 5, state, 200, 300190), undefined)
  assert.equal(advance(network, 5, state, 200, 300200), '//away Away from keyboard')
  const second = storedProgress(network, structuredClone(state))
  assert.equal(advance(network, 5, second, 200, 300201), undefined)
  assert.equal(advance(network, 5, second, 300202, 300203), undefined)
  member.away = true
  assert.equal(advance(network, 5, second, 300202, 300204), '//away')
  assert.equal(advance(network, 5, second, 300205, 300206), undefined)
  member.away = false
  assert.equal(advance(network, 5, second, 300205, 300207), undefined)
  assert.equal(advance(network, 5, second, 300205, 600206), '//away Away from keyboard')
})
test('manual away, missing roster confirmation and reconnections do not trigger automatic returns', () => {
  const { network, member } = fixture()
  const state = begin(network)
  member.away = true
  assert.equal(advance(network, 5, state, 200, 301000), undefined)
  member.away = false
  advance(network, 5, state, 200, 301001)
  assert.equal(advance(network, 5, state, 302000, 370000), undefined)
  assert.equal(state.away, 'paused')
  member.away = true
  assert.equal(advance(network, 5, state, 370100, 370101), undefined)
  network.connectedAt = 370200
  assert.equal(storedProgress(network, state).away, undefined)
  network.chats.length = 0
  assert.equal(advance(network, 5, begin(network), 370201, 990001), undefined)
})
