import assert from 'node:assert/strict'
import { test } from 'node:test'
import { advance, begin, defaults, issue, nickList, storedProgress } from '../src/presence.ts'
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
test('automation is off by default, validates nicknames and observes a bounded preference order', () => {
  const { network } = fixture()
  const state = begin(network)
  assert.equal(advance(network, defaults, state, 100, 900000), undefined)
  const options = { ...defaults, nicks: nickList('Taken, Alice Alice_'), recover: true }
  assert.equal(issue(options), '')
  assert.ok(issue({ ...options, nicks: ['A', 'a'] }))
  assert.ok(issue({ ...options, nicks: ['a\n/quit'] }))
  assert.ok(issue({ ...options, nicks: ['/nick'] }))
  assert.ok(issue({ ...options, minutes: 1 }))
  assert.equal(advance(network, options, state, 100, 50000).text, '//nick Taken')
  assert.equal(advance(network, options, state, 100, 51000), undefined)
  assert.equal(advance(network, options, state, 100, 110000).text, '//nick Alice')
  assert.equal(advance(network, options, state, 100, 190000), undefined)
  assert.equal(advance(network, options, state, 100, 900000), undefined)
  const changed = begin(network)
  assert.equal(advance(network, options, changed, 100, 50000).text, '//nick Taken')
  network.currentNick = 'NewChoice'
  assert.equal(advance(network, options, changed, 100, 110000), undefined)
})
test('only confirmed automatic away is cleared, once, after trusted activity', () => {
  const { network, member } = fixture()
  const options = { ...defaults, minutes: 5 }
  const state = begin(network)
  assert.equal(advance(network, options, state, 200, 300190), undefined)
  assert.equal(advance(network, options, state, 200, 300200).text, '//away Away from keyboard')
  const second = storedProgress(network, structuredClone(state))
  assert.equal(advance(network, options, second, 200, 300201), undefined)
  assert.equal(advance(network, options, second, 300202, 300203), undefined)
  member.away = true
  assert.equal(advance(network, options, second, 300202, 300204).text, '//away')
  assert.equal(advance(network, options, second, 300205, 300206), undefined)
  member.away = false
  assert.equal(advance(network, options, second, 300205, 300207), undefined)
  assert.equal(advance(network, options, second, 300205, 600206).text, '//away Away from keyboard')
})
test('manual away, missing roster confirmation and reconnections do not trigger automatic returns', () => {
  const { network, member } = fixture()
  const options = { ...defaults, minutes: 5 }
  const state = begin(network)
  member.away = true
  assert.equal(advance(network, options, state, 200, 301000), undefined)
  member.away = false
  advance(network, options, state, 200, 301001)
  assert.equal(advance(network, options, state, 302000, 370000), undefined)
  assert.equal(state.away, 'paused')
  member.away = true
  assert.equal(advance(network, options, state, 370100, 370101), undefined)
  network.connectedAt = 370200
  assert.equal(storedProgress(network, state).away, undefined)
  network.chats.length = 0
  assert.equal(advance(network, options, begin(network), 370201, 990001), undefined)
})
