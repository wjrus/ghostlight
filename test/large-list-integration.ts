import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Network, History, State } from '../contract.ts'
import { fixture, network } from './fixture.ts'
import { syntheticIRC } from './irc-server.ts'

test(
  'a busy native LIST keeps the connection, aliases and following messages',
  { timeout: 25000 },
  async (t) => {
    const irc = await syntheticIRC()
    t.after(irc.stop)
    const app = await fixture({ dial: irc.dial })
    t.after(app.stop)
    const cookie = await app.login()
    const { id: networkId } = (await app.http('network', { ...network, autoConnect: true }, cookie))
      .json as Network
    const active = async () =>
      ((await app.http('state', undefined, cookie)).json as State).networks[0]
    const input = async (text: string) =>
      assert.equal((await app.http('input', { networkId, target: '*', text }, cookie)).status, 200)
    await t.waitFor(() => assert.ok(irc.received.includes('JOIN #fixture')), { timeout: 5000 })
    const first = await active()
    await input('/alias stillhere {echo still-loaded}')
    await input('//list')
    await t.waitFor(() => assert.ok(irc.received.some((line) => line.trim() === 'LIST')))
    irc.send(':irc.example.org 321 Alice Channel :Users Name')
    for (let i = 0; i < 3000; i++)
      irc.send(':irc.example.org 322 Alice #music' + i + ' 25 :Our station')
    irc.send(':irc.example.org 323 Alice :End of LIST', 'PING :after-list')
    await t.waitFor(
      async () =>
        assert.ok(
          (await active()).status !== 'online' ||
            irc.received.some((line) => line.includes('after-list')),
        ),
      { timeout: 14000 },
    )
    const result = await active()
    assert.equal(result.status, 'online', result.error)
    assert.equal(result.connectedAt, first.connectedAt)
    await input('/stillhere')
    await t.waitFor(
      async () => {
        const page = (
          await app.http(
            'history?' + new URLSearchParams({ networkId, target: '*' }),
            undefined,
            cookie,
          )
        ).json as History
        assert.ok(page.messages.some((m) => m.text === 'still-loaded'))
        assert.ok(page.messages.some((m) => m.text.includes('End of LIST')))
        assert.ok(page.messages.some((m) => m.text.includes('Channel list truncated')))
      },
      { timeout: 5000 },
    )
  },
)
