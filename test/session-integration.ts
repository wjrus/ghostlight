import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { request, type IncomingMessage, type Server } from 'node:http'
import { createServer, connect, type AddressInfo } from 'node:net'
import { individualSocket, socketPath } from '../protocol.ts'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { test } from 'node:test'
import type { History, Message, Network, ScriptInfo, State } from '../contract.ts'
import { createWeb } from '../server/app.ts'
import { Database } from '../server/database.ts'
import { startSessions } from '../server/session-server.ts'
import { Store } from '../server/store.ts'
import { api, network, origin } from './fixture.ts'
import { syntheticIRC } from './irc-server.ts'

async function startWeb(path: string, sessionSocket: string) {
  const database = new Database(path)
  const web = createWeb(database, { origin, sessionSocket })
  web.server.listen(0, '127.0.0.1')
  await once(web.server, 'listening')
  return {
    server: web.server,
    http: api(web.server),
    async stop() {
      await web.stop()
      database.close()
    },
  }
}

async function subscribe(server: Server, cookie: string) {
  const req = request({
    host: '127.0.0.1',
    port: (server.address() as AddressInfo).port,
    path: '/api/events',
    headers: { Host: new URL(origin).host, Origin: origin, Cookie: cookie },
  })
  req.end()
  const [response] = (await once(req, 'response')) as [IncomingMessage]
  assert.equal(response.statusCode, 200)
  const lines = createInterface({ input: response })[Symbol.asyncIterator]()
  async function read(type: string) {
    for (;;) {
      const line = await lines.next()
      assert.ok(!line.done, 'Event stream ended before ' + type)
      if (line.value !== 'event: ' + type) continue
      const data = (await lines.next()).value ?? ''
      assert.match(data, /^data: /)
      return JSON.parse(data.slice(6)) as unknown
    }
  }
  return { response, read }
}

test(
  'replacing web preserves the IRC socket, live EPIC5 aliases, scrollback and owner session',
  { timeout: 20_000 },
  async (t) => {
    const directory = mkdtempSync('/tmp/ghostlight-sessions-')
    const path = join(directory, 'ghostlight.sqlite')
    const socket = join(directory, 'sessions.sock')
    const store = new Store(path, randomBytes(32))
    const irc = await syntheticIRC()
    let sessions: Awaited<ReturnType<typeof startSessions>> | undefined
    let web: Awaited<ReturnType<typeof startWeb>> | undefined
    let stream: Awaited<ReturnType<typeof subscribe>> | undefined
    t.after(async () => {
      stream?.response.destroy()
      await web?.stop()
      await sessions?.stop()
      irc.stop()
      store.close()
      rmSync(directory, { recursive: true, force: true })
    })

    let connections = 0
    const primary = join(directory, 'runner')
    symlinkSync(socketPath, primary)
    sessions = await startSessions(store, socket, {
      engineSocket: primary,
      dial(destination, signal) {
        connections++
        return irc.dial(destination, signal)
      },
    })
    web = await startWeb(path, socket)
    const code = randomBytes(32).toString('base64url')
    const digest = createHash('sha256').update(code).digest('hex')
    store.sql.run`UPDATE owner SET setup_hash=${digest}`
    const setup = await web.http('setup', { code, password: randomBytes(24).toString('hex') })
    assert.equal(setup.status, 200)
    const { cookie } = setup
    async function call(route: string, body?: object) {
      assert.ok(web)
      const reply = await web.http(route, body, cookie)
      assert.equal(reply.status, 200, route)
      return reply.json
    }
    const { id: networkId } = (await call('network', { ...network, autoConnect: true })) as Network
    const target = '#fixture'
    const input = (text: string) => call('input', { networkId, target, text })
    const channel = (state: State) => state.networks[0].chats.find((chat) => chat.target === target)
    await t.waitFor(
      async () => assert.equal(channel((await call('state')) as State)?.members.length, 3),
      { timeout: 7500 },
    )
    stream = await subscribe(web.server, cookie)
    assert.ok(channel((await stream.read('state')) as State)?.joined)
    // This alias lives only in the running interpreter and cannot autoload.
    await input('/alias checklive {say alias-$*}')
    await input('/checklive before')
    await t.waitFor(() => assert.ok(irc.received.includes('PRIVMSG #fixture :alias-before')))
    const boundary = irc.received.length

    // Shut down with a browser still listening. No HTTP server or web
    // database connection exists while the next IRC message arrives.
    await web.stop()
    web = undefined
    await t.waitFor(() => assert.ok(stream?.response.destroyed))
    const text = 'Hello Alice while web is down'
    irc.send(':bob!b@example.org PRIVMSG #fixture :' + text, 'PING :during-restart')
    await t.waitFor(() =>
      assert.ok(irc.received.some((line) => /^PONG :?during-restart$/.test(line))),
    )
    const stored = await t.waitFor(() => {
      const message = store.history(networkId, target, Number.MAX_SAFE_INTEGER, text).messages[0]
      assert.equal(message?.text, text)
      return message
    })

    web = await startWeb(path, socket)
    assert.equal((await web.http('state')).status, 401)
    assert.deepEqual(await call('session'), { authenticated: true, needsSetup: false })
    stream = await subscribe(web.server, cookie)
    const restored = (await stream.read('state')) as State
    assert.equal(restored.networks[0].status, 'online')
    assert.ok(channel(restored)?.joined)
    assert.equal(channel(restored)?.mentions, 1)
    const history = (await call('history?' + new URLSearchParams({ networkId, target }))) as History
    assert.deepEqual(
      history.messages.filter((entry) => entry.text === text),
      [stored],
    )
    await input('/checklive after')
    await t.waitFor(() => assert.ok(irc.received.includes('PRIVMSG #fixture :alias-after')))
    const echo = (await stream.read('message')) as Message
    assert.equal(echo.target, target)
    assert.equal(echo.text, 'alias-after')
    assert.ok(echo.self)
    assert.equal(connections, 1)
    assert.deepEqual(
      irc.received
        .slice(boundary)
        .filter((line) => /^(?:CAP|NICK|USER|QUIT|JOIN|PART)(?: |$)/.test(line)),
      [],
    )
    // A network joining the running interpreter inherits its current aliases.
    const second = (await call('network', {
      ...network,
      nick: 'Erin',
      name: 'Second',
      autoConnect: true,
    })) as Network
    const snapshot = async (id: string) => {
      const item = ((await call('state')) as State).networks.find((entry) => entry.id === id)
      assert.ok(item)
      return item
    }
    const secondStart = await t.waitFor(async () => {
      const next = await snapshot(second.id)
      assert.ok(next.chats.some((room) => room.joined))
      assert.ok(next.epic?.aliases.includes('checklive'))
      assert.ok(next.connectedAt)
      return next.connectedAt
    })
    assert.equal(connections, 2)
    // One explicit load uses the selected server context. Both networks
    // see the new definitions and load report without a second execution.
    const script = {
      name: 'shared.epic',
      autoload: false,
      content:
        'alias sharedhello {say hello-$*}\nalias loadprobe {msg #fixture loaded-on-$N}\nloadprobe\n',
    }
    const { name, updatedAt } = (await call('script', script)) as ScriptInfo
    await call('load', { networkId: second.id, name, updatedAt })
    await t.waitFor(async () => {
      for (const id of [networkId, second.id]) {
        const epic = (await snapshot(id)).epic
        assert.ok(epic?.aliases.includes('sharedhello'))
        assert.equal(epic?.loads.find((entry) => entry.name === name)?.updatedAt, updatedAt)
      }
      assert.deepEqual(
        irc.received.filter((line) => line.includes('loaded-on-')),
        ['PRIVMSG #fixture :loaded-on-Erin'],
      )
    })
    // Proxy the optional per-network socket to the same verified native
    // runner, proving selection without staging an untested second image.
    let staged = 0
    const candidate = createServer((client) => {
      staged++
      const runner = connect(socketPath)
      client.on('error', () => runner.destroy())
      runner.on('error', () => client.destroy())
      client.pipe(runner).pipe(client)
    })
    const pathForNetwork = individualSocket(second.id, primary)
    assert.ok(pathForNetwork)
    candidate.listen(pathForNetwork)
    await once(candidate, 'listening')
    t.after(() => candidate.close())
    const restart = { networkId: second.id, connectedAt: secondStart }
    assert.equal((await web.http('restart', restart)).status, 401)
    assert.equal((await web.http('restart', { ...restart, connectedAt: 1 }, cookie)).status, 409)
    await call('restart', restart)
    await t.waitFor(
      async () => {
        const next = await snapshot(second.id)
        assert.equal(next.reconnectCount, 1)
        assert.equal(next.individualEngine, true)
        assert.equal(staged, 1)
        assert.ok(next.connectedAt && next.connectedAt > secondStart)
        assert.ok(next.lastDisconnectAt)
        assert.ok(next.chats.some((room) => room.joined))
      },
      { timeout: 7500 },
    )
    assert.equal((await web.http('restart', restart, cookie)).status, 409)
    assert.equal((await snapshot(networkId)).connectedAt, restored.networks[0].connectedAt)
    await input('/checklive neighbour')
    await t.waitFor(() => assert.ok(irc.received.includes('PRIVMSG #fixture :alias-neighbour')))
    assert.equal(connections, 3)
    assert.equal(irc.received.filter((line) => line.startsWith('QUIT ')).length, 1)
    // Stop taking new connections. The next restart falls back to the
    // shared engine, leaving the first network on its original connection.
    candidate.close()
    await call('restart', {
      networkId: second.id,
      connectedAt: (await snapshot(second.id)).connectedAt,
    })
    await t.waitFor(
      async () => {
        const next = await snapshot(second.id)
        assert.equal(next.reconnectCount, 2)
        assert.ok(!next.individualEngine)
        assert.equal(next.status, 'online')
        assert.ok(next.epic?.aliases.includes('sharedhello'))
        assert.equal(next.epic?.loads.find((entry) => entry.name === name)?.updatedAt, updatedAt)
      },
      { timeout: 7500 },
    )
    assert.equal(connections, 4)
    assert.equal(staged, 1)
    assert.equal((await snapshot(networkId)).connectedAt, restored.networks[0].connectedAt)
    await call('logout', {})
    await stream.read('logout')
    await t.waitFor(() => assert.ok(stream?.response.destroyed))
    assert.equal((await web.http('state', undefined, cookie)).status, 401)
  },
)
