import assert from 'node:assert/strict'
import { once } from 'node:events'
import { connect } from 'node:net'
import { createInterface } from 'node:readline'
import { test, type TestContext } from 'node:test'
import { send, socketPath, type FromRunner } from '../protocol.ts'
import { isEpicDisplay, type EpicDisplay } from '../server/irc.ts'

async function network(t: TestContext, nick: string, username = nick.toLowerCase(), startup = '') {
  const runner = connect(socketPath)
  t.after(() => {
    runner.destroy()
  })
  const wire: string[] = []
  const display: EpicDisplay[] = []
  createInterface({ input: runner }).on('line', (row) => {
    const event = JSON.parse(row) as FromRunner
    if (event.type === 'send') wire.push(Buffer.from(event.data, 'base64').toString())
    if (event.type === 'display') {
      assert.ok(isEpicDisplay(event.event))
      display.push(event.event)
    }
  })
  const sent = (line: string) =>
    t.waitFor(() => assert.ok(wire.includes(line), nick + ' expected ' + line), { timeout: 5000 })
  const feed = (data: string) =>
    send(runner, { type: 'receive', data: Buffer.from(data).toString('base64') })
  const input = (target: string, text: string) => send(runner, { type: 'input', target, text })
  send(runner, {
    type: 'start',
    host: 'irc.example.org',
    port: 6697,
    nick,
    username,
    realname: nick + ' Example',
    scripts: startup
      ? [{ name: 'startup.epic', content: startup, autoload: true, updatedAt: 1 }]
      : [],
  })
  await sent('NICK ' + nick)
  assert.deepEqual(wire, [`USER ${username} 0 ${username} :${nick} Example`, 'NICK ' + nick])
  function welcome() {
    feed(`:irc.example.org 001 ${nick} :Welcome`)
    feed(`:irc.example.org 005 ${nick} CHANTYPES=#& :are supported`)
    feed(`:irc.example.org 376 ${nick} :End of MOTD`)
  }
  async function quit() {
    const closed = once(runner, 'close')
    input('*', '/quit Leaving ' + nick)
    await sent('QUIT :Leaving ' + nick)
    await closed
  }
  return { runner, nick, wire, display, sent, welcome, feed, input, quit }
}

test(
  'retiring a network cancels its delayed work before a new server reuses the window',
  { timeout: 15000 },
  async (t) => {
    const first = await network(t, 'Alice')
    first.welcome()
    const second = await network(t, 'Erin')
    second.welcome()
    second.feed(':Erin!user@example.org JOIN :#room')
    first.input('*', '/window kill_all_hidden')
    await t.waitFor(() =>
      assert.ok(first.display.some((row) => row.text.includes('Ghostlight manages EPIC5 windows'))),
    )
    // An asynchronous callback must see its own nick and channel even when
    // the terminal's original window belongs to a different server.
    second.input('#room', '/exec -end {say finished-$N} echo running')
    await second.sent('PRIVMSG #room :finished-Erin')
    second.input('#room', '/timer -refnum delayed 60 msg #room stale-timer')
    second.input('#room', '/exec -end {assign stale yes} echo started && exec sleep 60')
    second.input(
      '*',
      '/alias jobs {echo timer=$timerctl(refnum delayed) child=$execctl(refnums) stale=$stale}',
    )
    second.input('*', '/jobs')
    await t.waitFor(() =>
      assert.ok(second.display.some((row) => /^timer=delayed child=%\d+ stale=$/.test(row.text))),
    )
    await second.quit()

    // A trailing backslash in a valid nick must not escape a server descriptor field.
    const next = await network(t, 'Sam\\', 'sam')
    next.welcome()
    next.input('*', '/jobs')
    await t.waitFor(() =>
      assert.ok(next.display.some((row) => row.text === 'timer= child= stale=')),
    )
    assert.ok(!first.wire.some((line) => line.startsWith('PRIVMSG ')))
    await next.quit()
    await first.quit()
  },
)

test(
  'a command queued immediately behind JOIN sees the joined channel in EPIC5',
  { timeout: 10000 },
  async (t) => {
    const { runner, wire, welcome, feed, input, sent, quit } = await network(t, 'Alice')
    // Both descriptors become readable together. There is no delay here
    // for EPIC5 to catch up with the relay before servicing user input.
    runner.cork()
    welcome()
    for (let i = 0; i < 100; i++) feed(':irc.example.org NOTICE Alice :message ' + i)
    feed(':Alice!a@example.org JOIN :#room')
    input('#room', '/say first')
    input('#room', 'second')
    input('*', '/quote PING :done')
    runner.uncork()
    await sent('PING :done')
    assert.deepEqual(
      wire.filter((line) => line.startsWith('PRIVMSG ')),
      ['PRIVMSG #room :first', 'PRIVMSG #room :second'],
    )
    await quit()
  },
)

test(
  'one EPIC5 process shares live scripts but routes each network independently',
  { timeout: 25000 },
  async (t) => {
    // Even the same address, channel and remote nick can mean different chats.
    const [alice, erin] = await Promise.all([network(t, 'Alice'), network(t, 'Erin')])
    const probe = async (peer: typeof alice) => {
      peer.welcome()
      peer.feed(`:${peer.nick}!user@example.org JOIN :#room`)
      peer.feed(`:irc.example.org 353 ${peer.nick} = #room :${peer.nick} bob custom`)
      peer.feed(`:irc.example.org 366 ${peer.nick} #room :End of NAMES`)
      peer.input('#room', '/alias identity {echo identity $pid() $N $T}')
      peer.input('#room', '/identity')
      return t.waitFor(() => {
        const row = peer.display.find((row) => row.text.startsWith('identity '))
        assert.equal(row?.target, '#room')
        const [, pid, nick, target] = row.text.split(' ')
        assert.match(pid, /^\d+$/)
        assert.equal(nick, peer.nick)
        assert.equal(target, '#room')
        return pid
      })
    }
    const [first, second] = await Promise.all([probe(alice), probe(erin)])
    assert.equal(first, second)
    alice.input('*', '/alias sharedwave {echo servers $myservers(numbers);say wave-$N}')
    alice.input('*', '/on ^public "custom *" {echo caught-$N-$2}')
    alice.input('*', '/quote PING :installed')
    await alice.sent('PING :installed')

    for (const peer of [alice, erin]) {
      peer.feed(':custom!user@example.org PRIVMSG #room :hook')
      peer.feed(`:bob!user@example.org PRIVMSG #room :hello-${peer.nick}`)
      peer.input('#room', '/sharedwave')
    }
    alice.input('#room', '/whois bob')
    await alice.sent('WHOIS bob')
    erin.input('carol', '/whois bob')
    await erin.sent('WHOIS bob')
    // Finish the second lookup first. A process-global lookup queue would
    // misdirect both responses even if chat output itself was routed correctly.
    for (const peer of [erin, alice]) {
      peer.feed(`:irc.example.org 311 ${peer.nick} Bob user example.org * :For ${peer.nick}`)
      peer.feed(`:irc.example.org 318 ${peer.nick} Bob :End of WHOIS`)
      peer.input('*', '/echo drained')
      await t.waitFor(() => assert.ok(peer.display.some((row) => row.text === 'drained')))
    }
    for (const { nick, wire, display } of [alice, erin]) {
      assert.ok(display.some((row) => /^servers \d+ \d+$/.test(row.text)))
      assert.deepEqual(
        wire.filter((line) => /^(PRIVMSG|WHOIS|QUIT) /.test(line)),
        ['PRIVMSG #room :wave-' + nick, 'WHOIS bob'],
      )
      assert.deepEqual(
        display.filter((row) => row.kind).map((row) => [row.target, row.nick, row.message]),
        [
          ['#room', 'bob', 'hello-' + nick],
          ['#room', nick, 'wave-' + nick],
        ],
      )
      assert.deepEqual(
        display.filter((row) => row.text.startsWith('caught-')).map((row) => row.text),
        ['caught-' + nick + '-hook'],
      )
      const lookups = display.filter((row) => row.lookup)
      const origin = nick === 'Alice' ? '#room' : 'carol'
      assert.deepEqual(
        lookups.map((row) => [row.target, row.text.trimEnd()]),
        [
          [origin, `*** Bob is user@example.org (For ${nick})`],
          [origin, '*** Bob End of WHOIS'],
        ],
      )
      assert.equal(lookups[0].lookup?.id, lookups[1].lookup?.id)
    }
    await alice.quit()
    erin.input('#room', '/sharedwave')
    await t.waitFor(() =>
      assert.equal(erin.wire.filter((line) => line === 'PRIVMSG #room :wave-Erin').length, 2),
    )
    const again = await network(t, 'Alice')
    assert.equal(await probe(again), first)
    again.input('#room', '/sharedwave')
    await again.sent('PRIVMSG #room :wave-Alice')
    await erin.quit()
    await again.quit()

    const fresh = await network(t, 'Alice')
    assert.notEqual(await probe(fresh), first)
    await fresh.quit()
  },
)

test(
  'all twelve network profiles can arrive together and autoload only once',
  { timeout: 15000 },
  async (t) => {
    const script = 'alias checkstartup {echo process $pid() $N}\necho loaded-once\n'
    const peers = await Promise.all(
      Array.from({ length: 12 }, (_, index) => network(t, 'User' + index, undefined, script)),
    )
    const ids = await Promise.all(
      peers.map(async (peer) => {
        peer.welcome()
        peer.input('*', '/checkstartup')
        return t.waitFor(
          () => {
            const report = peer.display.find((row) => row.text.startsWith('process '))
            assert.ok(report)
            const [, pid, nick] = report.text.split(' ')
            assert.match(pid, /^\d+$/)
            assert.equal(nick, peer.nick)
            return pid
          },
          { timeout: 5000 },
        )
      }),
    )
    assert.equal(new Set(ids).size, 1)
    assert.equal(
      peers.flatMap((peer) => peer.display).filter((row) => row.text === 'loaded-once').length,
      1,
    )
    await Promise.all(peers.map((peer) => peer.quit()))
  },
)
