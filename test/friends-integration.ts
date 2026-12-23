// scripts/verify-friends creates two fresh installations and private test CAs.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFileSync, renameSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { test, type TestContext } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { connect } from 'node:tls'
import { parseIrcLine } from '../server/irc.ts'

const fixture = process.env.FRIENDS_FIXTURE
assert.match(fixture ?? '', /^\/tmp\/ghostlight-friends\.[A-Za-z0-9]{8}\/(manual|auto)$/)

async function client(t: TestContext, role: 'hub' | 'leaf', nick: string) {
  const address = readFileSync(fixture + '/' + role + '.port', 'utf8').trim()
  assert.match(address, /^127\.0\.0\.1:[1-9][0-9]{0,4}$/)
  const servername = role + '.example.org'
  const socket = connect({
    host: '127.0.0.1',
    port: Number(address.split(':')[1]),
    servername,
    ca: readFileSync(fixture + '/' + role + '-tls/fullchain.pem'),
  })
  t.after(() => {
    socket.destroy()
  })
  await once(socket, 'secureConnect')
  assert.ok(socket.authorized)
  const send = (line: string) => socket.write(line + '\r\n')
  const input = createInterface({ input: socket })
  input.on('line', (line) => {
    if (line.startsWith('PING ')) send('PONG ' + line.slice(5))
  })
  const replies = input[Symbol.asyncIterator]()
  async function receive(...commands: string[]) {
    for (;;) {
      const line = await replies.next()
      assert.ok(!line.done, role + ' closed while waiting for ' + commands.join('/'))
      const reply = parseIrcLine(line.value)
      if (!reply) continue
      if (commands.includes(reply.command)) return reply
      // A server without an MOTD finishes registration with 422.
      if (reply.command === '422') continue
      assert.doesNotMatch(
        reply.command,
        /^(?:ERROR|[45]\d\d)$/,
        role + ' received ' + reply.command,
      )
    }
  }
  send('NICK ' + nick)
  send('USER guest 0 * :Synthetic TLS client')
  const welcome = await receive('001')
  assert.equal(welcome.prefix, servername)
  assert.equal(welcome.params[0], nick)
  const arrival = await receive('JOIN')
  assert.equal(arrival.prefix.split('!')[0], nick)
  assert.equal(arrival.params[0], '#stage')
  // A link can bring in an unrelated JOIN for the welcome channel.
  async function joined(room: string) {
    for (;;) {
      const reply = await receive('JOIN')
      if (reply.params[0] === room) return reply.prefix
    }
  }
  return { send, receive, joined }
}

const auto = fixture?.endsWith('/auto')
const mode = auto ? 'automatic' : 'manual'
test('native guests share one ' + mode + ' IRC network', { timeout: 100_000 }, async (t) => {
  const hub = await client(t, 'hub', 'Alice')
  const leaf = await client(t, 'leaf', 'Bob')
  async function servers() {
    const result = new Set<string>()
    hub.send('LINKS')
    for (;;) {
      const reply = await hub.receive('364', '365')
      assert.equal(reply.params[0], 'Alice')
      if (reply.command === '365') return result
      result.add(reply.params[1])
    }
  }
  let linked = await servers()
  if (auto) {
    // Both guests are online before the first route becomes available.
    // Rehash must establish the link without disconnecting either one.
    assert.deepEqual(linked, new Set(['hub.example.org']))
    renameSync(fixture + '/leaf/links.next', fixture + '/leaf/links.conf')
  }
  // Registration may finish before UnrealIRCd's first autoconnect attempt.
  for (let attempt = 0; attempt < 35 && !linked.has('leaf.example.org'); attempt++) {
    await sleep(2000)
    linked = await servers()
  }
  assert.deepEqual(linked, new Set(['hub.example.org', 'leaf.example.org']))

  leaf.send('PRIVMSG #stage :Welcome channel')
  assert.deepEqual((await hub.receive('PRIVMSG')).params, ['#stage', 'Welcome channel'])
  hub.send('JOIN #friends')
  assert.match(await hub.joined('#friends'), /^Alice!/)
  leaf.send('JOIN #friends')
  assert.match(await leaf.joined('#friends'), /^Bob!/)
  assert.match(await hub.joined('#friends'), /^Bob!/)
  leaf.send('PRIVMSG #friends :Across servers')
  const channel = await hub.receive('PRIVMSG')
  assert.match(channel.prefix, /^Bob!/)
  assert.deepEqual(channel.params, ['#friends', 'Across servers'])
  hub.send('PRIVMSG Bob :Private reply')
  const direct = await leaf.receive('PRIVMSG')
  assert.match(direct.prefix, /^Alice!/)
  assert.deepEqual(direct.params, ['Bob', 'Private reply'])

  // The second gateway has no local Alice. Only the IRC link can reject it.
  leaf.send('NICK Alice')
  assert.deepEqual((await leaf.receive('433')).params.slice(0, 2), ['Bob', 'Alice'])
})
