import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { request, type IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { test, type TestContext } from 'node:test'
import { getCACertificates, setDefaultCACertificates } from 'node:tls'
import type { StageState } from '../demo/contract.ts'
import { createStage, registration } from '../demo/gateway.ts'
import { startEngine } from '../runner/main.ts'
import type { Destination, Dial } from '../server/transport.ts'
import { api, origin } from './fixture.ts'
import { syntheticIRC } from './irc-server.ts'

const remote = { action: 'add', host: 'irc.example.org', port: 6697, nick: 'RadioFan' }
const room = { networkId: 'stage', target: '#radio' }
const dm = { networkId: 'stage', target: 'bob' }

const proxy = '127.0.0.1'

function joined(state: StageState, networkId: string, target: string) {
  return state.networks.some(
    (network) =>
      network.id === networkId &&
      network.online &&
      network.channels.some((channel) => channel.name === target),
  )
}

async function setup(t: TestContext) {
  let ip = '192.0.2.5'
  const directory = mkdtempSync('/tmp/ghostlight-stage-')
  const path = join(directory, 'accounts.sqlite')
  const previousSocket = process.env.STAGE_ENGINE_SOCKET
  const original = getCACertificates('default')
  const stage = await syntheticIRC()
  // Each synthetic server generates a fresh certificate. Trust both in this
  // test process without disabling hostname checks on either connection.
  const stageCA = getCACertificates('default')
  const external = await syntheticIRC()
  setDefaultCACertificates([...stageCA, ...getCACertificates('default')])
  const destinations: Destination[] = []
  const stageDial =
    (ip: string, secure: boolean): Dial =>
    async (destination, signal) => {
      assert.equal(destination.host, 'irc.stage.test')
      assert.equal(destination.tls, true)
      const socket = await stage.dial({ ...destination, host: 'irc.example.org' }, signal)
      socket.write(registration(ip, '0'.repeat(64), secure))
      return socket
    }
  const dial: Dial = (destination, signal) => {
    destinations.push(destination)
    return external.dial(destination, signal)
  }
  process.env.STAGE_ENGINE_SOCKET = join(directory, 'guests.sock')
  const runner = startEngine(process.env.STAGE_ENGINE_SOCKET, true)
  await once(runner, 'listening')

  async function start() {
    const gateway = createStage(origin, undefined, proxy, { path, stageDial, dial })
    gateway.server.listen(0, proxy)
    await once(gateway.server, 'listening')
    return gateway
  }
  let gateway: ReturnType<typeof createStage>
  t.after(async () => {
    await gateway?.close()
    external.stop()
    stage.stop()
    runner.close()
    await once(runner, 'close')
    if (previousSocket) process.env.STAGE_ENGINE_SOCKET = previousSocket
    else delete process.env.STAGE_ENGINE_SOCKET
    setDefaultCACertificates(original)
    rmSync(directory, { recursive: true, force: true })
  })
  gateway = await start()
  async function restart() {
    await gateway.close()
    gateway = await start()
  }

  async function post(route: string, body: object, cookie = '', status = 200) {
    const response = await api(gateway.server)(route, body, cookie, { 'X-Real-IP': ip })
    assert.equal(response.status, status, 'POST /api/' + route)
    return response
  }
  async function watch(cookie: string) {
    const req = request({
      host: proxy,
      port: (gateway.server.address() as AddressInfo).port,
      path: '/api/events',
      headers: { Host: new URL(origin).host, Origin: origin, Cookie: cookie, 'X-Real-IP': ip },
    })
    req.end()
    const [res] = (await once(req, 'response')) as [IncomingMessage]
    assert.equal(res.statusCode, 200)
    let state: StageState | undefined
    createInterface({ input: res }).on('line', (line) => {
      if (line.startsWith('data: ')) state = JSON.parse(line.slice(6)) as StageState
    })
    const wait = (check: (state: StageState) => void) =>
      t.waitFor(
        () => {
          assert.ok(state)
          check(state)
          return state
        },
        { timeout: 5000 },
      )
    await wait((state) => assert.ok(joined(state, 'stage', '#stage')))
    return { cookie, wait, closed: () => t.waitFor(() => assert.ok(res.readableEnded)) }
  }
  async function guest() {
    return watch((await post('join', {})).cookie)
  }
  return {
    stage,
    external,
    destinations,
    post,
    watch,
    guest,
    restart,
    move: (address: string) => {
      ip = address
    },
  }
}

test(
  'Stage signup rotates the guest token and restores only that account after a restart',
  { timeout: 30000 },
  async (t) => {
    const { stage, post, watch, guest, restart } = await setup(t)
    const profile = { name: 'Quinn', password: randomBytes(16).toString('hex') }
    await post('signup', profile, '', 401)
    const visitor = await guest()
    await post('channel', { ...room, action: 'join' }, visitor.cookie)
    await visitor.wait((state) => assert.ok(joined(state, 'stage', room.target)))
    await post('query', { ...dm, action: 'open' }, visitor.cookie)
    await post('input', { ...dm, text: 'private rehearsal' }, visitor.cookie)
    await visitor.wait((state) =>
      assert.ok(
        state.messages.some((line) => line.target === 'bob' && line.text === 'private rehearsal'),
      ),
    )
    await t.waitFor(() => assert.ok(stage.received.includes('PRIVMSG bob :private rehearsal')))

    const { cookie } = await post('signup', profile, visitor.cookie)
    assert.ok(cookie && cookie !== visitor.cookie)
    await visitor.closed()
    await post('input', { ...dm, text: 'stale guest' }, visitor.cookie, 401)
    const member = await watch(cookie)
    await member.wait((state) => {
      assert.equal(state.account, profile.name)
      assert.equal(state.nick, profile.name)
      assert.ok(joined(state, 'stage', room.target))
    })
    await post('input', { ...room, text: '/me takes a bow' }, cookie)
    await member.wait((state) =>
      assert.ok(state.messages.some((line) => line.action && line.text === 'takes a bow')),
    )
    assert.ok(stage.received.includes('NICK Quinn'))
    assert.ok(!stage.received.includes('PRIVMSG bob :stale guest'))

    await post('leave', {}, cookie)
    await member.closed()
    await post('input', { ...dm, text: 'after logout' }, cookie, 401)
    stage.send(':bob!user@example.org PRIVMSG Quinn :during logout')
    const resumed = await watch((await post('login', profile)).cookie)
    await resumed.wait((state) =>
      assert.ok(
        state.messages.some((line) => line.target === dm.target && line.text === 'during logout'),
      ),
    )
    assert.equal(stage.received.filter((line) => line === 'JOIN #radio').length, 1)
    assert.ok(!stage.received.some((line) => line.startsWith('QUIT')))

    // A new guest from the very same proxy address still has an empty history.
    const other = await guest()
    await post('signup', { ...profile, name: 'quinn' }, other.cookie, 409)
    await other.wait((state) => {
      assert.equal(state.account, undefined)
      assert.ok(!joined(state, 'stage', room.target))
      assert.ok(!state.messages.some((line) => line.text === 'private rehearsal'))
    })
    await restart()
    await post('input', { ...dm, text: 'old session' }, resumed.cookie, 401)
    // Saved accounts rejoin before any browser logs in.
    await t.waitFor(
      () => assert.equal(stage.received.filter((line) => line === 'JOIN #radio').length, 2),
      { timeout: 5000 },
    )
    stage.send(':bob!user@example.org PRIVMSG #radio :during restart')
    const wrong = await post(
      'login',
      { ...profile, password: randomBytes(16).toString('hex') },
      '',
      401,
    )
    assert.ok(!wrong.cookie)
    assert.doesNotMatch(wrong.raw, /private rehearsal|takes a bow/)
    const login = await post('login', { ...profile, name: 'quinn' })
    assert.ok(login.cookie && login.cookie !== cookie)
    const restored = await watch(login.cookie)
    await restored.wait((state) => {
      assert.equal(state.nick, profile.name)
      assert.ok(state.messages.some((line) => line.text === 'during restart'))
      assert.ok(joined(state, 'stage', room.target))
      assert.ok(
        state.networks.find((network) => network.id === 'stage')?.queries.includes(dm.target),
      )
      assert.ok(
        state.messages.some(
          (line) => line.target === dm.target && line.text === 'private rehearsal',
        ),
      )
      assert.ok(
        state.messages.some(
          (line) => line.target === room.target && line.action && line.text === 'takes a bow',
        ),
      )
    })
    assert.equal(stage.received.filter((line) => line === 'JOIN #radio').length, 2)
    assert.equal(
      stage.received.filter((line) => line === 'PRIVMSG bob :private rehearsal').length,
      1,
    )
    const quits = stage.received.filter((line) => line.startsWith('QUIT')).length
    await post('leave', { disconnect: true }, restored.cookie)
    await restored.closed()
    await t.waitFor(() =>
      assert.equal(stage.received.filter((line) => line.startsWith('QUIT')).length, quits + 1),
    )
    await watch((await post('login', profile)).cookie)
    await t.waitFor(() =>
      assert.equal(stage.received.filter((line) => line === 'JOIN #radio').length, 3),
    )
  },
)

test(
  'Stage keeps added TLS networks, rooms and network controls scoped to the signed-in account',
  { timeout: 30000 },
  async (t) => {
    const { stage, external, destinations, post, watch, guest, restart } = await setup(t)
    const visitor = await guest()
    await post('network', remote, visitor.cookie, 403)
    const profile = { name: 'Alex', password: randomBytes(16).toString('hex') }
    const { cookie } = await post('signup', profile, visitor.cookie)
    const member = await watch(cookie)
    for (const invalid of [
      { host: '127.0.0.1' },
      { host: 'localhost' },
      { host: '::1' },
      { port: 80 },
    ]) {
      await post('network', { ...remote, ...invalid }, cookie, 400)
    }
    assert.equal(destinations.length, 0)
    const { id } = (await post('network', remote, cookie)).json as { id: string }
    assert.ok(id && id !== room.networkId)
    await member.wait((state) =>
      assert.ok(state.networks.some((network) => network.id === id && network.online)),
    )
    const second = { networkId: id, target: room.target }
    for (const chat of [room, second]) await post('channel', { ...chat, action: 'join' }, cookie)
    await member.wait((state) => {
      assert.ok(joined(state, 'stage', room.target))
      assert.ok(joined(state, id, room.target))
    })
    await post('input', { ...room, text: 'stage side' }, cookie)
    await post('input', { ...second, text: 'remote side' }, cookie)
    stage.send(':bob!user@example.org PRIVMSG #radio :local reply')
    external.send(':bob!user@example.org PRIVMSG #radio :remote reply')
    await member.wait((state) => {
      for (const [text, networkId] of [
        ['local reply', 'stage'],
        ['remote reply', id],
      ]) {
        assert.deepEqual(
          state.messages.filter((line) => line.text === text).map((line) => line.networkId),
          [networkId],
        )
      }
    })
    await t.waitFor(() => {
      assert.deepEqual(
        stage.received.filter((line) => line.startsWith('PRIVMSG ')),
        ['PRIVMSG #radio :stage side'],
      )
      assert.deepEqual(
        external.received.filter((line) => line.startsWith('PRIVMSG ')),
        ['PRIVMSG #radio :remote side'],
      )
    })

    const other = await guest()
    const account = { name: 'Riley', password: randomBytes(16).toString('hex') }
    const stranger = await watch((await post('signup', account, other.cookie)).cookie)
    await post('network', { action: 'remove', networkId: id }, stranger.cookie, 404)
    await post('input', { ...second, text: 'foreign' }, stranger.cookie, 404)
    await stranger.wait((state) => {
      assert.equal(state.networks.length, 1)
      assert.ok(!state.messages.some((line) => line.networkId === id))
    })

    const control = (action: string) => post('network', { action, networkId: id }, cookie)
    await control('disconnect')
    await member.wait((state) =>
      assert.equal(state.networks.find((network) => network.id === id)?.online, false),
    )
    await control('connect')
    await member.wait((state) => assert.ok(joined(state, id, room.target)))
    assert.equal(external.received.filter((line) => line === 'JOIN #radio').length, 2)
    await restart()
    const restored = await watch((await post('login', profile)).cookie)
    await restored.wait((state) => {
      assert.ok(joined(state, id, room.target))
      assert.ok(
        state.messages.some((line) => line.networkId === id && line.text === 'remote reply'),
      )
    })
    assert.ok(stage.received.some((line) => line.startsWith('WEBIRC ')))
    assert.ok(
      !external.received.some((line) => line.startsWith('WEBIRC ') || line.includes('foreign')),
    )
    assert.equal(destinations.length, 3)
    for (const destination of destinations) {
      assert.equal(destination.host, remote.host)
      assert.equal(destination.port, remote.port)
      assert.equal(destination.tls, true)
      assert.ok(!destination.skipCertificateVerification && !destination.pinnedCertificate)
    }
    await post('network', { action: 'remove', networkId: id }, restored.cookie)
    await restored.wait((state) => {
      assert.ok(joined(state, 'stage', room.target))
      assert.ok(!state.networks.some((network) => network.id === id))
      assert.ok(!state.messages.some((line) => line.networkId === id))
    })
  },
)

test(
  'changing address requires sign-in and rebinds WEBIRC without disturbing external IRC',
  { timeout: 25000 },
  async (t) => {
    const { stage, external, guest, watch, post, move, destinations } = await setup(t)
    const visitor = await guest()
    const profile = { name: 'Robin', password: randomBytes(16).toString('hex') }
    const { cookie } = await post('signup', profile, visitor.cookie)
    const first = await watch(cookie)
    const { id } = (await post('network', remote, cookie)).json as { id: string }
    await first.wait((state) =>
      assert.ok(state.networks.some((net) => net.id === id && net.online)),
    )
    move('192.0.2.6')
    await post('input', { ...room, text: 'stale address' }, cookie, 401)
    await first.closed()
    assert.equal(stage.received.filter((line) => line.startsWith('WEBIRC ')).length, 1)
    const session = await post('login', profile)
    const second = await watch(session.cookie)
    await second.wait((state) =>
      assert.ok(state.networks.some((net) => net.id === id && net.online)),
    )
    const registrations = stage.received.filter((line) => line.startsWith('WEBIRC '))
    assert.equal(registrations.length, 2)
    assert.ok(registrations[1].includes(' 192.0.2.6 192.0.2.6'))
    assert.equal(destinations.length, 1)
    assert.ok(!external.received.some((line) => /^(QUIT|WEBIRC) /.test(line)))
    await post('leave', { disconnect: true }, session.cookie)
  },
)
