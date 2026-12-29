import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Network, State } from '../contract.ts'
import { IrcState } from '../server/irc.ts'
import { NicknameRecovery } from '../server/nicknames.ts'
import { fixture, network } from './fixture.ts'

function fallback() {
  const irc = new IrcState('Alice')
  irc.sent('NICK Alice')
  assert.equal(irc.receive(':s 433 * Other :In use').collision, undefined)
  assert.equal(irc.receive(':s 433 * ALICE :In use').collision, 'Alice')
  irc.sent('NICK Alice_')
  irc.receive(':s 001 Alice_ :Welcome')
  const sent: string[] = []
  const recovery = new NicknameRecovery(irc, (name) => {
    sent.push(name)
    irc.sent('NICK ' + name, true)
  })
  function receive(line: string) {
    const change = irc.receive(line)
    recovery.observe(change)
    return change
  }
  return { sent, receive, recovery, irc }
}

test('a busy nick is retried without a shared channel or a browser, then stops on confirmation', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] })
  const { sent, receive, recovery, irc } = fallback()
  recovery.start(['Alice'], 15_000)
  t.mock.timers.tick(14_999)
  assert.deepEqual(sent, [])
  t.mock.timers.tick(1)
  for (const delay of [60_000, 60_000, 120_000, 180_000, 240_000, 300_000, 300_000]) {
    assert.equal(receive(':s 433 Alice_ Alice :In use').collision, undefined)
    const count: number = sent.length
    t.mock.timers.tick(delay - 1)
    assert.equal(sent.length, count)
    t.mock.timers.tick(1)
    assert.equal(sent.length, count + 1)
  }
  assert.equal(irc.nick, 'Alice_')
  const confirmed = receive(':alice_ NICK :Alice')
  assert.equal(confirmed.recovered, true)
  assert.equal(confirmed.confirmedNick, undefined)
  assert.equal(irc.nick, 'Alice')
  t.mock.timers.tick(600_000)
  assert.deepEqual(sent, Array(8).fill('Alice'))
})

test('a full list gets another pass every five minutes while all names are busy', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] })
  const { sent, receive, recovery } = fallback()
  const names = ['One', 'Two', 'Three', 'Four', 'Five']
  recovery.start(names, 15_000)
  t.mock.timers.tick(15_000)
  for (let round = 0; round < 4; round++) {
    for (const name of names) {
      assert.equal(sent.at(-1), name)
      receive(`:s 433 Alice_ ${name} :In use`)
      t.mock.timers.tick(60_000)
    }
  }
  assert.equal(sent.length, 21)
})

test('recovery only moves up the preference list and observes the server case map', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] })
  const { sent, receive, recovery } = fallback()
  recovery.start(['[First]', 'Second', 'Alice_', 'Last'], 0)
  t.mock.timers.tick(1)
  assert.deepEqual(sent, ['[First]'])
  receive(':s 433 Alice_ [First] :In use')
  t.mock.timers.tick(60_000)
  assert.deepEqual(sent, ['[First]', 'Second'])
  receive(':Alice_ NICK :Second')
  receive(':Last QUIT :Gone')
  receive(':{first} NICK :{FIRST}')
  t.mock.timers.tick(11_000)
  assert.equal(sent.length, 2)
  receive(':{first} NICK :Elsewhere')
  t.mock.timers.tick(1)
  assert.deepEqual(sent, ['[First]', 'Second', '[First]'])
  receive(':s 433 Second [First] :In use')
  receive(':[First] QUIT :Gone')
  receive(':[First] QUIT :Gone')
  t.mock.timers.tick(9000)
  assert.equal(sent.length, 3)
  t.mock.timers.tick(1000)
  assert.equal(sent.length, 4)
  receive(':Second NICK :[First]')
  t.mock.timers.tick(600_000)
  assert.equal(sent.length, 4)
})

test('simultaneous timeouts favor the highest preference regardless of event order', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] })
  for (const order of [
    ['First', 'Second'],
    ['Second', 'First'],
  ]) {
    const { sent, receive, recovery } = fallback()
    recovery.start(['First', 'Second'], 0)
    t.mock.timers.tick(1)
    receive(':s 433 Alice_ First :In use')
    for (const nick of order) receive(`:${nick} QUIT :Timed out`)
    t.mock.timers.tick(10_000)
    assert.deepEqual(sent, ['First', 'First'])
    recovery.stop()
  }
})

test('a release signal cannot queue a lower choice behind an outstanding request', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] })
  const { sent, receive, recovery } = fallback()
  recovery.start(['First', 'Second'], 0)
  t.mock.timers.tick(1)
  receive(':Second QUIT :Gone')
  t.mock.timers.tick(11_000)
  assert.deepEqual(sent, ['First'])
  receive(':Alice_ NICK :First')
  t.mock.timers.tick(90_000)
  assert.deepEqual(sent, ['First'])
})

test('explicit stop, forced changes and invalid nicknames end retries', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] })
  for (const reason of ['manual', 'forced', 'invalid']) {
    const { sent, receive, recovery } = fallback()
    recovery.start(['Alice'], 0)
    t.mock.timers.tick(1)
    if (reason === 'manual') recovery.stop()
    if (reason === 'forced') receive(':Alice_ NICK :Guest')
    if (reason === 'invalid') receive(':s 432 Alice_ Alice :Invalid nick')
    receive(':Alice QUIT :Disconnected')
    t.mock.timers.tick(400_000)
    assert.deepEqual(sent, ['Alice'])
  }
})

test('nickname settings are validated, shared and scoped to one saved server', async (t) => {
  const app = await fixture()
  t.after(app.stop)
  const cookie = await app.login()
  const other = (await app.http('login', { password: app.password })).cookie
  const first = (await app.http('network', network, cookie)).json as Network
  const second = (await app.http('network', { ...network, host: 'two.example.org' }, cookie))
    .json as Network
  const save = (row: Network, nicknames: unknown) =>
    app.http(
      'nicknames',
      {
        networkId: row.id,
        previousConnectionRevision: row.connectionRevision,
        previous: row.nicknames,
        nicknames,
      },
      cookie,
    )
  for (const nicks of [
    [],
    ['a', 'A'],
    ['bad\nQUIT'],
    ['/nick'],
    [1],
    ['a', 'b', 'c', 'd', 'e', 'f'],
  ])
    assert.equal((await save(first, { nicks, recover: true })).status, 400)
  assert.equal((await save(first, { nicks: ['Test'], recover: 1 })).status, 400)
  const prefs = { nicks: ['Studio', 'Alice'], recover: true }
  assert.equal((await save(first, prefs)).status, 200)
  assert.equal((await save(first, { nicks: [], recover: false })).status, 409)
  assert.equal((await save(second, { nicks: ['Elsewhere'], recover: false })).status, 200)
  const state = ((await app.http('state', undefined, other)).json as State).networks
  assert.deepEqual(state[0].nicknames, prefs)
  assert.deepEqual(state[1].nicknames, { nicks: ['Elsewhere'], recover: false })
  const edit = (changes: object) =>
    app.http('network', { ...network, id: first.id, ...changes }, cookie)
  assert.deepEqual(((await edit({ name: 'Renamed' })).json as Network).nicknames, prefs)
  assert.deepEqual(((await edit({ nick: 'New' })).json as Network).nicknames, {
    ...prefs,
    recover: false,
  })
  assert.equal(((await edit({ host: 'new.example.org' })).json as Network).nicknames, undefined)
  assert.equal((await save(first, prefs)).status, 409)
  assert.deepEqual(app.store.networks()[1].config.nicknames?.nicks, ['Elsewhere'])
})
