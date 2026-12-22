import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { History, Network } from '../contract.ts'
import { fixture, network } from './fixture.ts'
import { syntheticIRC } from './irc-server.ts'

test(
  'EPIC5 channel administration uses the normal input path and displays replies in history',
  { timeout: 20_000 },
  async (t) => {
    const irc = await syntheticIRC()
    t.after(irc.stop)
    const app = await fixture({ dial: irc.dial })
    t.after(app.stop)
    const cookie = await app.login()
    const { id: networkId } = (await app.http('network', { ...network, autoConnect: true }, cookie))
      .json as Network
    await t.waitFor(() => assert.ok(irc.received.includes('JOIN #fixture')), { timeout: 5000 })
    const send = async (text: string, expected: string) => {
      const target = text === '//list' ? '*' : '#fixture'
      const response = await app.http('input', { networkId, target, text }, cookie)
      assert.equal(response.status, 200, text)
      await t.waitFor(
        () =>
          assert.ok(
            irc.received.some((line) => line.trimEnd() === expected),
            expected,
          ),
        { timeout: 5000 },
      )
    }
    const output = async (target: string) => {
      const response = await app.http(
        'history?' + new URLSearchParams({ networkId, target }),
        undefined,
        cookie,
      )
      return (response.json as History).messages
        .filter((message) => message.kind === 'output')
        .map((message) => message.text)
        .join('\n')
    }
    // Queries bypass aliases even when a script has replaced a built-in.
    for (const name of ['list', 'mode']) {
      const result = await app.http(
        'input',
        {
          networkId,
          target: '*',
          text: '/alias ' + name + ' {echo unexpected-query-alias}',
        },
        cookie,
      )
      assert.equal(result.status, 200)
    }
    await send('//list', 'LIST')
    irc.send(
      ':irc.example.org 321 Alice Channel :Users Name',
      ':irc.example.org 322 Alice #music 25 :Our station',
      ':irc.example.org 323 Alice :End of LIST',
    )
    await t.waitFor(async () => assert.match(await output('*'), /#music\s+25\s+Our station/))
    const filtered = await app.http(
      'input',
      { networkId, target: '*', text: '//list *music*' },
      cookie,
    )
    assert.equal(filtered.status, 200)
    await t.waitFor(() =>
      assert.equal(irc.received.filter((line) => line.trim() === 'LIST').length, 2),
    )
    irc.send(
      ':irc.example.org 321 Alice Channel :Users Name',
      ':irc.example.org 322 Alice #garden 42 :No match',
      ':irc.example.org 322 Alice #musicnews 35 :New tracks',
      ':irc.example.org 323 Alice :End of LIST',
    )
    await t.waitFor(async () => assert.match(await output('*'), /New tracks/))
    assert.doesNotMatch(await output('*'), /No match/)
    await send('//mode #fixture', 'MODE #fixture')
    await send('//mode #fixture +b', 'MODE #fixture +b')
    irc.send(
      ':irc.example.org 367 Alice #fixture *!*@banned.example.org Oper 1760000000',
      ':irc.example.org 368 Alice #fixture :End of Channel Ban List',
    )
    await t.waitFor(async () =>
      assert.match(await output('#fixture'), /Total number of bans on #fixture - 1/),
    )
    for (const mode of ['I', 'e']) await send('//mode #fixture +' + mode, 'MODE #fixture +' + mode)
    assert.doesNotMatch(await output('*'), /^unexpected-query-alias$/m)
    assert.doesNotMatch(await output('#fixture'), /^unexpected-query-alias$/m)
    const remove = await app.http('input', { networkId, target: '*', text: '/alias -mode' }, cookie)
    assert.equal(remove.status, 200)
    await send(
      '/mode #fixture -b *!*@banned.example.org',
      'MODE #fixture -b *!*@banned.example.org',
    )
    await send('/topic #fixture $N ; friends', 'TOPIC #fixture :$N ; friends')
    await send('/topic -#fixture', 'TOPIC #fixture :')
    await send('/mode #fixture +o bob', 'MODE #fixture +o bob')
    await send('/kick #fixture bob Just a fixture', 'KICK #fixture bob :Just a fixture')
    await send('/invite testnick #fixture', 'INVITE testnick #fixture')
  },
)
