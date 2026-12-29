import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test, type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { TLSSocket } from 'node:tls'
import type { CertificateInfo, History, Network, ScriptInfo, State } from '../contract.ts'
import manifest from '../package.json' with { type: 'json' }
import { signoffs } from '../signoffs.ts'
import { network, fixture } from './fixture.ts'
import { syntheticIRC } from './irc-server.ts'
import './session-integration.ts'
import './resilience-integration.ts'
import './order-integration.ts'
import './administration-integration.ts'
import './large-list-integration.ts'
import './registration-integration.ts'

async function until(condition: () => Promise<boolean> | boolean, what: string) {
  for (let i = 0; i < 250; i++) {
    if (await condition()) return
    await delay(30)
  }
  throw new Error('Timed out waiting for ' + what)
}

test(
  'HTTP → native EPIC5 → verified TLS, script hooks and durable offline scrollback',
  { timeout: 35_000 },
  async (t) => {
    const irc = await syntheticIRC()
    t.after(irc.stop)
    await assert.rejects(
      irc.dial({ host: 'wrong.example.org', tls: true, port: 6697 }, new AbortController().signal),
      /certificate verification failed/,
    )
    const app = await fixture({ dial: irc.dial })
    t.after(app.stop)
    let cookie = await app.login()
    const call = async (path: string, body?: object) => {
      const response = await app.http(path, body, cookie)
      assert.equal(response.status, 200, 'Unexpected HTTP status for ' + path)
      assert.ok(
        !response.raw.includes('synthetic-pass') && !response.raw.includes('synthetic-auth'),
      )
      return response.json
    }
    const script = {
      name: 'hello.epic',
      content:
        'alias hello {echo Hello from $J on $T}\non ^public "carol *" {echo Replaced by EPIC5}\n',
      autoload: true,
    }
    await call('script', script)
    const custom = (await call('script', {
      name: 'custom.epic',
      content:
        'alias webinfo {echo Before reload}\neval echo Build $GHOSTLIGHT_VERSION $GHOSTLIGHT_COMMIT\n',
      autoload: true,
      updatedAt: 0,
    })) as ScriptInfo
    await call('script', { name: 'newnick', content: 'echo UNEXPECTED-SHADOW\n', autoload: false })
    const settings = {
      ...network,
      autoConnect: true,
      serverPassword: 'synthetic-pass',
      saslUsername: 'alice',
      saslPassword: 'synthetic-auth',
    }
    const { id: networkId } = (await call('network', settings)) as Network
    const state = async () => ((await call('state')) as State).networks[0]
    const channel = async () => (await state()).chats.find((chat) => chat.target === '#fixture')
    const say = (target: string, text: string) => call('input', { networkId, target, text })
    const history = async (target: string) =>
      ((await call('history?' + new URLSearchParams({ networkId, target }))) as History).messages
    const seen = async (target: string, text: string) =>
      (await history(target)).some((m) => m.text === text)
    await until(async () => (await channel())?.members.length === 3, 'automatic JOIN and NAMES')
    // A stale editor must never be able to run a draft on the live network.
    const trial = { networkId, content: 'msg #fixture unexpected-draft', inputs: [] }
    assert.equal((await app.http('trial', trial, cookie)).status, 404)
    assert.ok(!irc.received.some((line) => line.includes('unexpected-draft')))
    assert.equal((await channel())?.topic, 'Ghostlight integration test')
    const initial = await state()
    assert.deepEqual(initial.features, [
      { name: 'CHANTYPES', value: '#&' },
      { name: 'PREFIX', value: '(ov)@+' },
      { name: 'CASEMAPPING', value: 'ascii' },
      { name: 'CHANMODES', value: 'beI,k,l,imnpst' },
    ])
    assert.equal(initial.connections?.length, 1)
    assert.equal(initial.connections[0].connectedAt, initial.connectedAt)
    assert.ok(initial.connections[0].registrationMs >= 0)
    assert.equal(initial.connections[0].latencyMs, undefined)
    assert.ok(irc.received.includes('CAP END'))
    assert.ok(irc.received.includes('USER alice 0 alice :Alice Example'))
    assert.ok(!(await seen('*', 'UNEXPECTED-SHADOW')))
    await say('#fixture', '/hello')
    await say('#fixture', 'literal $T ; /quit 🙂')
    await until(() => seen('#fixture', 'Hello from EPIC5-3.0.3 on #fixture'), 'startup alias')
    await until(
      () => irc.received.includes('PRIVMSG #fixture :literal $T ; /quit 🙂'),
      'literal text',
    )
    await say('*', '/webinfo')
    await until(() => seen('*', 'Before reload'), 'original alias')
    await until(
      async () => (await state()).epic?.aliases.includes('webinfo') === true,
      'autoloaded alias metadata',
    )
    const autoloaded = (await state()).epic!
    assert.ok(autoloaded.variables?.includes('GHOSTLIGHT_VERSION'))
    assert.ok(autoloaded.variables?.includes('GHOSTLIGHT_COMMIT'))
    assert.ok(await seen('*', `Build ${manifest.version} 0123456789abcdef0123456789abcdef01234567`))
    assert.equal(
      autoloaded.loads.find((entry) => entry.name === custom.name)?.updatedAt,
      custom.updatedAt,
    )
    assert.ok(!JSON.stringify(autoloaded).includes('Before reload'))
    const before = irc.received.length
    const updated = (await call('script', {
      ...custom,
      content: readFileSync(new URL('../epic/custom.epic', import.meta.url), 'utf8'),
    })) as ScriptInfo
    await call('load', { networkId, name: updated.name, updatedAt: updated.updatedAt })
    await say('*', '/webinfo')
    await until(() => seen('*', 'EPIC5-3.0.3 as Alice'), 'updated alias')
    await say('#fixture', "/shrug i don't know")
    const shrug = "PRIVMSG #fixture :¯\\_(ツ)_/¯ i don't know"
    await until(() => irc.received.includes(shrug), 'shrug after live reload')
    assert.deepEqual(irc.received.slice(before), [shrug])
    assert.equal((await channel())?.joined, true)
    await until(
      async () =>
        (await state()).epic?.loads.some(
          (entry) => entry.updatedAt === updated.updatedAt && entry.name === updated.name,
        ) === true,
      'live script revision',
    )
    const broken = (await call('script', {
      name: 'broken.epic',
      content: '# first line\nalias mistake {echo private-invalid-body\n',
      autoload: false,
    })) as ScriptInfo
    await call('load', { networkId, name: broken.name })
    await until(
      async () =>
        (await state()).epic?.loads.some(
          (entry) =>
            entry.name === broken.name &&
            entry.updatedAt === broken.updatedAt &&
            entry.errors === 1 &&
            entry.issue === 'brace' &&
            entry.line === 2,
        ) === true,
      'structured loader errors',
    )
    assert.ok(!JSON.stringify(await state()).includes('private-invalid-body'))
    assert.ok(!(await history('*')).some((message) => message.text.includes('broken.epic')))
    await call('script', {
      name: 'live.epic',
      content: [
        'alias wave {me waves at $*}',
        '^assign radio_display private-display-value',
        'webui command wave 3 Wave at someone',
        'webui panel Studio On air',
        'webui status ok Connected',
        'webui badge LIVE',
        'webui context wave Greet',
        'webui button wave Wave',
        'webui form wave choice hello|goodbye Greeting',
      ].join('\n'),
      autoload: false,
    })
    await call('load', { networkId, name: 'live.epic' })
    await until(
      async () =>
        (await state()).epic?.commands.some(
          (command) => command.name === 'wave' && command.shortcut === 'Alt+Shift+3',
        ) === true,
      'command registration',
    )
    const tools = (await state()).epic!
    assert.deepEqual(tools.panels, [{ title: 'Studio', value: 'On air' }])
    assert.deepEqual(tools.status, { tone: 'ok', text: 'Connected' })
    assert.equal(tools.badge, 'LIVE')
    assert.ok(tools.hooks?.some((item) => item.name === 'PUBLIC' && item.count > 0))
    assert.ok(tools.settings?.includes('DISPLAY'))
    assert.ok(tools.variables?.includes('RADIO_DISPLAY'))
    assert.ok(!JSON.stringify(tools).includes('private-display-value'))
    assert.deepEqual(tools.actions, [
      { name: 'wave', location: 'context', label: 'Greet' },
      { name: 'wave', location: 'inline', label: 'Wave' },
    ])
    assert.deepEqual(tools.forms, [
      { name: 'wave', type: 'choice', label: 'Greeting', choices: ['hello', 'goodbye'] },
    ])
    assert.ok(!irc.received.some((line) => line.includes('waves at')))
    // Presentation changes must preserve even aliases which are not autoloaded.
    const live = irc.received.length
    const lines = irc.lineCount()
    const offline = (await call('network', { ...network, name: 'Offline' })) as Network
    await call('preferences', { order: [offline.id, networkId] })
    await call('preferences', {
      display: { previewsCollapsed: true },
      channels: [{ networkId, target: '#fixture', imagesOnly: true }],
    })
    const moved = (await call('state')) as State
    assert.deepEqual(
      moved.networks.map((item) => item.id),
      [offline.id, networkId],
    )
    assert.equal(moved.networks[1].status, 'online')
    assert.equal(moved.preferences.imagesOnly[networkId + '/#fixture'], true)
    assert.equal(moved.preferences.display.previewsCollapsed, true)
    assert.equal(irc.lineCount(), lines)
    await call('remove', { networkId: offline.id })
    const rename = { networkId, previousName: settings.name, name: '  Test radio  ' }
    const renamed = (await call('rename', rename)) as Network
    assert.equal(renamed.name, 'Test radio')
    assert.equal(renamed.status, 'online')
    assert.equal(renamed.hasSaslPassword && renamed.hasServerPassword, true)
    assert.equal(app.store.networks()[0].config.name, renamed.name)
    assert.equal((await app.http('rename', rename, cookie)).status, 409)
    assert.equal((await app.http('rename', { ...rename, name: ' ' }, cookie)).status, 400)
    assert.equal((await app.http('rename', rename)).status, 401)
    const edit = {
      ...settings,
      id: networkId,
      name: renamed.name,
      serverPassword: undefined,
      saslPassword: undefined,
    }
    await call('network', edit)
    await call('network', { ...edit, name: settings.name })
    assert.equal((await state()).status, 'online')
    assert.deepEqual(irc.received.slice(live), [])
    await call('network', { ...edit, channels: ['#fixture', '#second'] })
    await until(
      async () => (await state()).chats.some((chat) => chat.target === '#second' && chat.joined),
      'live autojoin edit',
    )
    await call('network', edit)
    await until(() => irc.received.includes('PART #second'), 'live autojoin removal')
    assert.deepEqual(
      irc.received
        .slice(live)
        .filter((line) => /^(?:JOIN|PART|NICK|USER |QUIT|PASS|CAP |AUTHENTICATE)/.test(line)),
      ['JOIN #second', 'PART #second'],
    )
    assert.equal((await channel())?.joined, true)
    await say('#fixture', '/wave Bob')
    await until(
      () => irc.received.includes('PRIVMSG #fixture :\x01ACTION waves at Bob\x01'),
      'loaded action',
    )
    await say('#fixture', '/rainbow Hi')
    await until(
      () => seen('#fixture', '\x18{#ff0000,}H\x18{#ff8700,}i\x18{#,}\x0f'),
      'rainbow colors after network edits',
    )
    await say('#fixture', '/sv')
    await until(
      () =>
        irc.received.includes(
          `PRIVMSG #fixture :ircII EPIC5-3.0.3 (20250227) [2157] Ghostlight/${manifest.version} [0123456789ab]`,
        ),
      'version alias after network edits',
    )
    irc.send(':bob!b@example.org PRIVMSG #fixture :synthetic-\x1b[31mpass')
    await until(() => seen('#fixture', '[redacted]'), 'credential split by color')
    irc.send(':irc.example.org 372 Alice :- \x1b[1;31mWelcome\x1b[0m back')
    await until(
      async () =>
        (await history('*')).some((m) => m.text.includes('\x18{#ff0000,}Welcome\x18{#,} back')),
      'ANSI colors in the server MOTD',
    )
    await call('logout', {})
    irc.send(
      ':bob!b@example.org PRIVMSG #fixture :Hello Alice!',
      ':carol!c@example.org PRIVMSG #fixture :suppressed text',
      ':bob!b@example.org PRIVMSG Alice :Private note',
      'PING :offline',
    )
    await until(
      () => irc.received.includes('PONG :offline') || irc.received.includes('PONG offline'),
      'offline PONG',
    )
    cookie = (await app.http('login', { password: app.password })).cookie
    await until(() => seen('bob', 'Private note'), 'private message')
    assert.ok(await seen('#fixture', 'Replaced by EPIC5'))
    assert.ok(!(await seen('#fixture', 'suppressed text')))
    assert.equal((await channel())?.mentions, 1)
    await call('read', { networkId, target: '#fixture', through: (await channel())?.lastId })
    assert.equal((await channel())?.unread, 0)
    await call('join', { networkId, target: '#a$test;' })
    await until(() => irc.received.includes('JOIN #a$test;'), 'literal channel name')
    await until(async () => (await state()).channels.length === 2, 'joining a second channel')
    await call('part', { networkId, target: '#a$test;' })
    await until(async () => (await state()).channels.length === 1, 'part')
    irc.drop()
    await until(async () => (await state()).status === 'reconnecting', 'retry state')
    const retry = await state()
    assert.deepEqual(retry.features, [])
    assert.equal(retry.connections?.[0].disconnectedAt, retry.lastDisconnectAt)
    await until(async () => (await channel())?.joined === true, 'automatic reconnect')
    const reconnected = await state()
    assert.deepEqual(reconnected.features, initial.features)
    assert.equal(reconnected.reconnectCount, 1)
    const stale = await app.http(
      'input',
      {
        networkId,
        target: '#fixture',
        text: 'stale action',
        connectedAt: initial.connectedAt,
      },
      cookie,
    )
    assert.equal(stale.status, 409)
    assert.ok(!irc.received.includes('PRIVMSG #fixture :stale action'))
    assert.equal(reconnected.connections?.length, 2)
    assert.equal(reconnected.connections[0].connectedAt, reconnected.connectedAt)
    assert.equal(reconnected.connections[0].disconnectedAt, undefined)
    assert.deepEqual(reconnected.connections[1], retry.connections?.[0])
    await say('#fixture', '/shrug')
    await until(
      () => irc.received.includes('PRIVMSG #fixture :¯\\_(ツ)_/¯'),
      'updated script autoload',
    )
    await until(
      async () => (await state()).epic?.aliases.includes('sv') === true,
      'version alias metadata after reconnect',
    )
    assert.ok(await seen('#fixture', 'Hello Alice!'))
    await say('#fixture', '/hello')
    await until(
      async () =>
        (await history('#fixture')).filter((m) => m.text === 'Hello from EPIC5-3.0.3 on #fixture')
          .length === 2,
      'autoload on reconnect',
    )
    await say('*', '/quit Test complete')
    await until(async () => (await state()).status === 'offline', 'user quit')
    assert.equal((await state()).autoConnect, false)
    assert.ok(irc.received.includes('QUIT :Test complete'))
    await call('network', { ...settings, id: networkId, saslPassword: 'wrong' })
    await until(async () => (await state()).status === 'offline', 'SASL rejection')
    assert.match((await state()).error, /SASL authentication failed/)
    await call('network', { ...settings, id: networkId, nick: 'Taken' })
    await until(async () => (await state()).status === 'online', 'stock nickname fallback')
    const fallback = await state()
    assert.equal(fallback.currentNick, 'Taken_')
    assert.equal(fallback.nick, 'Taken')
    assert.equal(app.store.networks()[0].config.nick, 'Taken')
    await say('*', '/load newnick')
    await until(() => seen('*', 'UNEXPECTED-SHADOW'), 'explicit owner script load')
  },
)

test('muting service notices and private messages keeps native EPIC5 output readable', async (t) => {
  const irc = await syntheticIRC()
  t.after(irc.stop)
  const app = await fixture({ dial: irc.dial })
  t.after(app.stop)
  const cookie = await app.login()
  const response = await app.http('network', { ...network, autoConnect: true }, cookie)
  assert.equal(response.status, 200)
  const { id: networkId } = response.json as Network
  await until(() => irc.received.includes('JOIN #fixture'), 'automatic JOIN')
  const mute = async (nick: string, muted: boolean) => {
    const result = await app.http('preferences', { mute: { networkId, nick, muted } }, cookie)
    assert.equal(result.status, 200)
  }
  await mute('global', true)
  await mute('CHANSERV', true)
  irc.send(
    ':Global!service@services.example.org NOTICE Alice :Network maintenance',
    ':ChanServ!service@services.example.org NOTICE #fixture :Alice, please read the topic',
    ':ChanServ!service@services.example.org PRIVMSG Alice :Channel details',
  )
  for (const [target, nick, kind, text] of [
    ['Global', 'Global', 'notice', 'Network maintenance'],
    ['#fixture', 'ChanServ', 'notice', 'Alice, please read the topic'],
    ['ChanServ', 'ChanServ', 'message', 'Channel details'],
  ]) {
    const find = () =>
      app.store.history(networkId, target, Number.MAX_SAFE_INTEGER, text).messages[0]
    await until(() => Boolean(find()), text)
    const message = find()
    assert.equal(message.nick, nick)
    assert.equal(message.kind, kind)
    assert.equal(message.muted, true)
    assert.equal(message.highlight, false)
    const counts = app.store.counts(networkId, target)
    assert.equal(counts.unread, 0)
    assert.equal(counts.mentions, 0)
  }
  await mute('Global', false)
  irc.send(':Global!service@services.example.org NOTICE Alice :Network restored')
  await until(() => app.store.counts(networkId, 'Global').mentions === 1, 'unmuted notice')
})

test(
  'Ghostlight saves an accepted /nick without reconnecting and uses it on the next registration',
  { timeout: 25_000 },
  async (t) => {
    const irc = await syntheticIRC()
    t.after(irc.stop)
    const app = await fixture({ dial: irc.dial })
    t.after(app.stop)
    const cookie = await app.login()
    const api = async (path: string, body?: object) => {
      const response = await app.http(path, body, cookie)
      assert.equal(response.status, 200, path)
      return response.json
    }
    const { id: networkId } = (await api('network', { ...network, autoConnect: true })) as Network
    const state = async () => ((await api('state')) as State).networks[0]
    const input = (text: string) => api('input', { networkId, target: '#fixture', text })
    const inChannel = async (nick: string) =>
      (await state()).chats.some((chat) => chat.joined && chat.members.some((m) => m.nick === nick))
    async function checkNick(expected: string) {
      const current = await state()
      assert.equal(current.status, 'online')
      assert.equal(current.currentNick, expected)
      assert.equal(current.nick, expected)
      assert.equal(app.store.networks()[0].config.nick, expected)
    }
    await until(() => inChannel('bob'), 'initial NAMES')
    const connected = irc.received.length
    await input('/alias nickcheck {me connected as $N}')
    await input('/nick Taken')
    await until(() => irc.received.includes('NICK Taken'), 'rejected nickname request')
    // A subsequent member rename proves the rejection was processed and that
    // another user's nickname cannot replace our preferred nickname.
    irc.send(':bob!b@example.org NICK :Robert')
    await until(() => inChannel('Robert'), 'another member changing nick')
    await checkNick(network.nick)

    const pending = irc.holdNextNick()
    await input('/nick Alicia')
    const accept = await pending
    assert.ok(irc.received.includes('NICK Alicia'))
    await checkNick(network.nick)
    const changes = () =>
      app.store
        .history(networkId, '#fixture', Number.MAX_SAFE_INTEGER, '')
        .messages.filter((message) => message.kind === 'event' && message.self)
    assert.deepEqual(changes(), [])
    accept()
    await until(() => inChannel('Alicia'), 'nickname confirmation')
    await checkNick('Alicia')
    assert.deepEqual(
      changes().map((message) => message.text),
      ['*** Your nickname changed from Alice to Alicia.'],
    )
    assert.equal(app.store.counts(networkId, '#fixture').unread, 0)
    assert.equal(app.store.counts(networkId, '#fixture').mentions, 0)
    const stale = { ...network, id: networkId, previousNick: network.nick, autoConnect: true }
    const conflict = await app.http('network', { ...stale, nick: 'Carol' }, cookie)
    assert.equal(conflict.status, 409)
    await api('network', { ...stale, name: 'Updated' })
    assert.equal((await state()).name, 'Updated')
    await checkNick('Alicia')
    await input('/nickcheck')
    await until(
      () => irc.received.includes('PRIVMSG #fixture :\x01ACTION connected as Alicia\x01'),
      'live alias after nickname change',
    )
    assert.deepEqual(
      irc.received.slice(connected).filter((line) => /^(?:NICK|USER|JOIN|QUIT) /.test(line)),
      ['NICK Taken', 'NICK Alicia'],
    )

    const reconnect = irc.received.length
    irc.drop()
    await until(
      async () => (await state()).status === 'reconnecting',
      'retry after nickname change',
    )
    await until(() => inChannel('Alicia'), 'rejoin under the saved nickname')
    assert.deepEqual(
      irc.received.slice(reconnect).filter((line) => line.startsWith('NICK ')),
      ['NICK Alicia'],
    )
    await checkNick('Alicia')
  },
)

test('bare /quit and Disconnect choose one fresh signoff while EPIC still controls /quit', async (t) => {
  const irc = await syntheticIRC()
  t.after(irc.stop)
  const app = await fixture({ dial: irc.dial })
  t.after(app.stop)
  const cookie = await app.login()
  const call = async (path: string, body?: object) => {
    const response = await app.http(path, body, cookie)
    assert.equal(response.status, 200, path)
    return response.json
  }
  const { id: networkId } = (await call('network', { ...network, autoConnect: true })) as Network
  const state = async () => ((await call('state')) as State).networks[0]
  const input = (text: string) => call('input', { networkId, target: '*', text })
  const quits = () => irc.received.filter((line) => line.startsWith('QUIT'))
  async function quit(text?: string, setup?: string) {
    const count = quits().length
    if (count) await call('connect', { networkId })
    await until(async () => (await state()).status === 'online', 'registration')
    if (setup) await input(setup)
    if (text) await input(text)
    else await call('disconnect', { networkId })
    await until(async () => (await state()).status === 'offline', 'offline status')
    assert.equal((await state()).autoConnect, false)
    await until(() => quits().length === count + 1, 'one QUIT on IRC')
    return quits()[count]
  }

  const automatic = [await quit(), await quit('/quit'), await quit('//QUIT   ')]
  for (const line of automatic) assert.ok(signoffs.some((phrase) => line === 'QUIT :' + phrase))
  assert.notEqual(automatic[0], automatic[1])
  assert.notEqual(automatic[1], automatic[2])
  const stock = 'ircII EPIC5-3.0.3 -- Are we there yet?'
  assert.equal(await quit('/quit ' + stock), 'QUIT :' + stock)
  assert.equal(await quit('/quit', '/set quit_message Custom goodbye'), 'QUIT :Custom goodbye')
  assert.equal(await quit('/quit', '/alias quit {quote QUIT :alias-$*}'), 'QUIT :alias-')
  assert.equal(quits().length, 6)
})

async function certificateFixture(t: TestContext) {
  const original = await syntheticIRC(false)
  t.after(original.stop)
  const rotated = await syntheticIRC(false)
  t.after(rotated.stop)
  const peer = { current: original }
  const handshakes: { protocol: string | null; fingerprint: string }[] = []
  const app = await fixture({
    dial: async (destination, signal) => {
      const socket = await peer.current.dial(destination, signal)
      if (socket instanceof TLSSocket) {
        handshakes.push({
          protocol: socket.getProtocol(),
          fingerprint: socket.getPeerCertificate().fingerprint256,
        })
      }
      return socket
    },
    inspectCertificate: (destination, signal) =>
      peer.current.inspectCertificate(destination, signal),
  })
  t.after(app.stop)
  const cookie = await app.login()
  async function api(path: string, body?: object) {
    const response = await app.http(path, body, cookie)
    assert.equal(response.status, 200, path)
    return response.json
  }
  const state = async (index = 0) => ((await api('state')) as State).networks[index]
  return { api, state, original, rotated, peer, handshakes }
}

test(
  'one verified private certificate permits EPIC5 login and refuses a rotated peer before PASS, SASL or NICK',
  { timeout: 30_000 },
  async (t) => {
    const { api, state, original, rotated, peer } = await certificateFixture(t)
    const config = {
      ...network,
      host: 'alternate.example.org',
      autoConnect: true,
      serverPassword: 'synthetic-pass',
      saslUsername: 'alice',
      saslPassword: 'synthetic-auth',
    }
    const { id } = (await api('network', config)) as Network
    await until(async () => (await state()).status === 'offline', 'strict verification')
    assert.match((await state()).error, /self-signed/)
    const review = (await api('certificate', {
      host: config.host,
      port: config.port,
    })) as CertificateInfo
    assert.equal(review.trusted, false)
    assert.equal(review.matchesHost, false)
    assert.equal(review.selfSigned, true)
    assert.equal(review.commonName, network.host)
    assert.equal(original.lineCount(), 0)
    await api('network', {
      ...config,
      id,
      previousFingerprint: '',
      tlsFingerprint: review.fingerprint,
    })
    await until(async () => (await state()).status === 'online', 'login with verified certificate')
    assert.ok(original.received.includes('CAP END'))
    assert.equal((await state()).tlsFingerprint, review.fingerprint)
    await api('disconnect', { networkId: id })
    peer.current = rotated
    await api('connect', { networkId: id })
    await until(async () => (await state()).status === 'offline', 'rejection of a new certificate')
    assert.match((await state()).error, /saved fingerprint/)
    assert.equal((await state()).autoConnect, false)
    assert.equal(rotated.lineCount(), 0)
    peer.current = original
    await api('connect', { networkId: id })
    await until(
      async () => (await state()).status === 'online',
      'reconnection to the original certificate',
    )
  },
)

test(
  'encryption-only TLS follows certificate rotation only for the opted-in profile',
  { timeout: 30_000 },
  async (t) => {
    const { api, state, original, rotated, peer, handshakes } = await certificateFixture(t)
    const config = { ...network, host: 'alternate.example.org', autoConnect: true }
    const { id } = (await api('network', {
      ...config,
      skipCertificateVerification: true,
    })) as Network
    await until(async () => (await state()).status === 'online', 'registration without a pin')
    assert.ok(original.received.includes('NICK Alice'))

    peer.current = rotated
    original.drop()
    await until(async () => (await state()).status === 'reconnecting', 'automatic retry')
    await until(async () => (await state()).status === 'online', 'registration after rotation')
    assert.ok(rotated.received.includes('NICK Alice'))
    assert.equal((await state()).skipCertificateVerification, true)
    assert.equal((await state()).tlsFingerprint, undefined)
    assert.equal(handshakes.length, 2)
    for (const { protocol } of handshakes) assert.match(protocol ?? '', /^TLSv1\.[23]$/)
    assert.notEqual(handshakes[0].fingerprint, handshakes[1].fingerprint)

    // A second profile for the same host must still verify the peer by default.
    peer.current = original
    const before = original.lineCount()
    await api('network', { ...config, name: 'Strict' })
    await until(async () => (await state(1)).status === 'offline', 'strict default')
    assert.match((await state(1)).error, /self-signed/)
    assert.equal(original.lineCount(), before)
    assert.equal((await state()).status, 'online')

    await api('network', {
      ...config,
      id,
      previousSkipCertificateVerification: true,
      skipCertificateVerification: false,
    })
    await until(async () => (await state()).status === 'offline', 'restored verification')
    assert.match((await state()).error, /self-signed/)
    assert.equal((await state()).skipCertificateVerification, false)
    assert.equal(original.lineCount(), before)
  },
)
