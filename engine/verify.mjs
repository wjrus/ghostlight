// Run against the installed binary inside a networkless Linux container.
import assert from 'node:assert/strict'
import { isUtf8 } from 'node:buffer'
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { createInterface } from 'node:readline'
import { test } from 'node:test'

const prefix = process.env.EPIC_PREFIX ?? '/opt/epic'
const epic = prefix + '/bin/epic5'
const stock = prefix + '/share/epic5/script'

function capture(stream, parse = (line) => line) {
  const lines = createInterface({ input: stream, crlfDelay: Infinity })[Symbol.asyncIterator]()
  const seen = []
  async function until(match) {
    for (;;) {
      const { done, value } = await lines.next()
      assert.ok(!done, 'Stream ended before expected output')
      const row = parse(value)
      if (!row) continue
      seen.push(row)
      if (match(row)) return row
    }
  }
  return { seen, until }
}

test('headless mode requires the separate display descriptor', () => {
  const result = spawnSync(epic, ['-d', '-q', '-s', '-n', 'alice', '127.0.0.1:6667'], {
    env: { LANG: 'C.UTF-8', IRCUSER: 'alice' },
    encoding: 'utf8',
    timeout: 2000,
  })
  assert.ifError(result.error)
  assert.equal(result.status, 1)
  assert.match(result.stderr, /display pipe on fd 3/)
})

async function fixture(t, build = {}) {
  const home = mkdtempSync('/tmp/ghostlight-test-')
  const server = createServer()
  t.after(() => {
    server.close()
    rmSync(home, { recursive: true, force: true })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const connected = once(server, 'connection')

  writeFileSync(
    home + '/startup',
    [
      'load ' + stock + '/builtins',
      '^on send_public -"*"',
      'on -connect "*" { echo Connected $0 $1 $2 on $J }',
      '',
    ].join('\n'),
  )
  const child = spawn(
    epic,
    ['-d', '-l', home + '/startup', '-n', 'alice', 'irc.example.org:6697'],
    {
      cwd: home,
      detached: true,
      stdio: ['pipe', 'ignore', 'pipe', 'pipe'],
      env: {
        LANG: 'C.UTF-8',
        HOME: home,
        MAIL: '/dev/null',
        PATH: '/usr/bin:/bin',
        IRCPATH: home + ':' + stock,
        IRCUSER: 'sample',
        IRCNAME: 'Alice Example',
        ...build,
        GHOSTLIGHT_SCRIPT_DIR: realpathSync(home),
        GHOSTLIGHT_RELAY_PORT: String(server.address().port),
      },
    },
  )
  t.after(() => child.kill('SIGKILL'))
  const exited = once(child, 'exit')
  const runtime = []
  const display = capture(child.stdio[3], (line) => {
    const row = JSON.parse(line)
    if (!row.web) return row
    runtime.push(row)
  })
  const [socket] = await connected
  t.after(() => socket.destroy())
  const chunks = []
  socket.on('data', (chunk) => chunks.push(chunk))
  const done = once(socket, 'end')
  const wire = capture(socket)
  const input = (target, text) => child.stdin.write(target + '\t' + text + '\n')
  const receive = (...lines) => socket.write(lines.join('\r\n') + '\r\n')

  await wire.until((line) => line === 'NICK alice')
  assert.deepEqual(wire.seen, ['USER sample 0 sample :Alice Example', 'NICK alice'])
  receive(
    ':irc.example.org 001 alice :Welcome',
    ':irc.example.org 005 alice CHANTYPES=#& :are supported',
    ':irc.example.org 376 alice :End of MOTD',
  )
  await display.until(
    (row) => row.text === 'Connected irc.example.org 6697 irc.example.org on EPIC5-3.0.3',
  )
  assert.ok(!display.seen.some((row) => row.text.includes('127.0.0.1')))

  async function quit(command, expected) {
    input('*', command)
    assert.deepEqual(await exited, [0, null])
    await done
    const data = Buffer.concat(chunks)
    assert.ok(isUtf8(data), 'IRC wire output should be well formed UTF-8')
    assert.ok(data.toString().endsWith(expected + '\r\n'))
    const quits = data
      .toString()
      .split('\r\n')
      .filter((line) => line.startsWith('QUIT'))
    assert.deepEqual(quits, [expected])
  }
  return { home, child, wire, display, input, receive, quit, runtime }
}

test(
  'live aliases, declarative UI and script diagnostics stay out of display text',
  { timeout: 5000 },
  async (t) => {
    const { home, display, input, quit, runtime } = await fixture(t)
    const files = {
      'tools.epic': [
        'alias playtrack {echo private-alias-body}',
        'webui command playtrack 2 Play a track',
        'webui panel Current Music on air',
      ].join('\n'),
      'broken.epic': '# first\nalias broken {echo private-broken-body',
      'unknown.epic': '# comment\nNO_SUCH_COMMAND private-args\necho next',
      'nested.epic': 'load broken.epic',
      'missing.epic': 'load private-missing-file.epic',
      'comment.epic': '/* private-unterminated',
      'alias.epic': 'alias invalid (params',
      'empty.epic': '',
    }
    for (const [name, content] of Object.entries(files)) {
      writeFileSync(home + '/' + name, content)
      input('*', '/load ' + name)
    }
    input('*', '/echo files-drained')
    await display.until((row) => row.text === 'files-drained')
    input('*', '/echo aliases-drained')
    await display.until((row) => row.text === 'aliases-drained')
    const load = (name, line, issue) => ({
      web: 'load',
      name,
      digest: createHash('sha256').update(files[name]).digest('hex'),
      errors: line ? 1 : 0,
      ...(line ? { line, issue } : {}),
    })
    assert.deepEqual(
      runtime.filter((row) => row.web === 'load' && row.name !== 'startup'),
      [
        load('tools.epic'),
        load('broken.epic', 2, 'brace'),
        load('unknown.epic', 2, 'command'),
        load('broken.epic', 2, 'brace'),
        load('nested.epic', 1, 'nested'),
        load('missing.epic', 1, 'file'),
        load('comment.epic', 1, 'comment'),
        load('alias.epic', 1, 'alias'),
        load('empty.epic'),
      ],
    )
    assert.deepEqual(
      runtime.filter((row) => row.web === 'command' || row.web === 'panel'),
      [
        { web: 'command', name: 'playtrack', key: '2', description: 'Play a track' },
        { web: 'panel', title: 'Current', value: 'Music on air' },
      ],
    )
    const aliases = () => runtime.findLast((row) => row.web === 'aliases')?.names ?? []
    assert.ok(aliases().includes('PLAYTRACK'))
    assert.ok(!JSON.stringify([...runtime, ...display.seen]).includes('private-'))
    assert.ok(!JSON.stringify(runtime).includes(home))
    input('*', '/alias -playtrack')
    input('*', '/webui clear')
    input('*', '/echo {"web":"panel","title":"not-metadata"}')
    await display.until((row) => row.text.includes('not-metadata'))
    input('*', '/echo deleted')
    await display.until((row) => row.text === 'deleted')
    assert.ok(!aliases().includes('PLAYTRACK'))
    assert.ok(runtime.some((row) => row.web === 'clear'))
    assert.ok(!runtime.some((row) => row.title === 'not-metadata'))
    await quit('/quit Done', 'QUIT :Done')
  },
)

test(
  'live inspection exposes names and counts without executing alias tools',
  { timeout: 5000 },
  async (t) => {
    const { home, display, input, runtime, quit } = await fixture(t)
    async function drain(label) {
      for (const marker of [label, label + '-drained']) {
        input('*', '/echo ' + marker)
        await display.until((row) => row.text === marker)
      }
    }
    const current = (web) => runtime.findLast((row) => row.web === web)
    const count = () => current('hooks')?.hooks.find((row) => row.name === 'NOTICE')?.count ?? 0
    await drain('baseline')
    const starting = count()
    writeFileSync(
      home + '/tools.epic',
      [
        'alias inspect_track {echo private-alias-body}',
        '^assign track_title private-song',
        'on ^notice "private-pattern *" {echo private-hook-body}',
        'webui status ok On air',
        'webui badge LIVE',
        'webui context inspect_track Show track',
        'webui button inspect_track Inspect',
        'webui form inspect_track text Song name',
        'webui form inspect_track number Track number',
        'webui form inspect_track choice vinyl|digital Pick format',
      ].join('\n'),
    )
    input('*', '/load tools.epic')
    await drain('loaded')
    assert.ok(current('aliases').names.includes('INSPECT_TRACK'))
    assert.ok(current('variables').names.includes('TRACK_TITLE'))
    assert.ok(current('settings').names.includes('DISPLAY'))
    assert.equal(count(), starting + 1)
    assert.ok(!JSON.stringify(runtime).includes('private-'))
    assert.ok(!display.seen.some((row) => row.text.includes('private-alias-body')))
    assert.deepEqual(current('status'), { web: 'status', tone: 'ok', text: 'On air' })
    assert.deepEqual(current('badge'), { web: 'badge', text: 'LIVE' })
    assert.deepEqual(
      runtime.filter((row) => row.web === 'action'),
      [
        { web: 'action', name: 'inspect_track', location: 'context', label: 'Show track' },
        { web: 'action', name: 'inspect_track', location: 'inline', label: 'Inspect' },
      ],
    )
    assert.deepEqual(
      runtime.filter((row) => row.web === 'form'),
      [
        { web: 'form', name: 'inspect_track', type: 'text', label: 'Song name' },
        { web: 'form', name: 'inspect_track', type: 'number', label: 'Track number' },
        {
          web: 'form',
          name: 'inspect_track',
          type: 'choice',
          label: 'Pick format',
          choices: 'vinyl|digital',
        },
      ],
    )
    input('*', '/assign -track_title')
    input('*', '/on notice -"private-pattern *"')
    input('*', '/webui status -')
    input('*', '/webui badge -')
    await drain('removed')
    assert.ok(!current('variables').names.includes('TRACK_TITLE'))
    assert.equal(count(), starting)
    assert.deepEqual(current('status'), { web: 'status', clear: true })
    assert.deepEqual(current('badge'), { web: 'badge', clear: true })
    await quit('/quit Done', 'QUIT :Done')
  },
)

const customScript = readFileSync(new URL('../epic/custom.epic', import.meta.url))

test(
  'sv sends the client versions only to the selected channel or query',
  { timeout: 5000 },
  async (t) => {
    const { home, wire, display, input, receive, quit } = await fixture(t, {
      GHOSTLIGHT_VERSION: '0.2.0-beta.3',
      GHOSTLIGHT_COMMIT: '0123456789abcdef0123456789abcdef01234567',
    })
    writeFileSync(home + '/custom.epic', customScript)
    receive(':alice!user@example.org JOIN :#one', ':alice!user@example.org JOIN :#gone')
    await display.until((row) => row.level === 'JOINS' && row.target === '#gone')
    receive(':alice!user@example.org PART #gone')
    await display.until((row) => row.level === 'PARTS')

    input('*', '/load custom.epic')
    input('#one', '/sv')
    input('#gone', '/sv')
    input('bob', '/sv')
    input('*', '/sv')
    input('*', '/setenv -GHOSTLIGHT_COMMIT')
    input('bob', '/sv')
    input('*', '/setenv -GHOSTLIGHT_VERSION')
    input('bob', '/sv')
    input('*', '/quote PING :done')
    await wire.until((line) => line === 'PING :done')
    const base = 'ircII EPIC5-3.0.3 (20250227) [2157] Ghostlight'
    const message = base + '/0.2.0-beta.3 [0123456789ab]'
    assert.deepEqual(
      wire.seen.filter((line) => /^(PRIVMSG|NOTICE) /.test(line)),
      [
        `PRIVMSG #one :${message}`,
        `PRIVMSG bob :${message}`,
        `PRIVMSG bob :${base}/0.2.0-beta.3`,
        `PRIVMSG bob :${base}`,
      ],
    )
    await quit('/quit Done', 'QUIT :Done')
  },
)

test(
  'shrug sends a single literal message to the selected joined channel',
  { timeout: 5000 },
  async (t) => {
    const { home, wire, display, input, receive, quit } = await fixture(t)
    writeFileSync(home + '/custom.epic', customScript)
    for (const channel of ['#one', '#two']) {
      receive(':alice!user@example.org JOIN :' + channel)
      await display.until((row) => row.level === 'JOINS' && row.target === channel)
    }

    input('*', '/load custom.epic')
    input('#one', "/shrug i don't know")
    input('#two', '/shrug')
    input('*', '/load custom.epic')
    input('#one', '/shrug 0')
    const literal = '$N "☀️" ; /quit \\'
    input('#two', '/shrug ' + literal)
    for (const target of ['*', 'bob', '#missing']) input(target, '/shrug wrong destination')
    input('*', '/quote PING :done')
    await wire.until((line) => line === 'PING :done')
    assert.deepEqual(
      wire.seen.filter((line) => /^(PRIVMSG|NOTICE) /.test(line)),
      [
        "PRIVMSG #one :¯\\_(ツ)_/¯ i don't know",
        'PRIVMSG #two :¯\\_(ツ)_/¯',
        'PRIVMSG #one :¯\\_(ツ)_/¯ 0',
        'PRIVMSG #two :¯\\_(ツ)_/¯ ' + literal,
      ],
    )
    await quit('/quit Done', 'QUIT :Done')
  },
)

test(
  'rainbow sends matching EPIC5 and ANSI colors only to the selected channel or query',
  { timeout: 5000 },
  async (t) => {
    const { home, wire, display, input, receive, quit } = await fixture(t)
    writeFileSync(home + '/custom.epic', customScript)
    receive(':alice!user@example.org JOIN :#one', ':alice!user@example.org JOIN :#gone')
    await display.until((row) => row.level === 'JOINS' && row.target === '#gone')
    receive(':alice!user@example.org PART #gone')
    await display.until((row) => row.level === 'PARTS')

    input('*', '/load custom.epic')
    input('#one', '/rainbow $N;  /quit')
    input('bob', '/rainbow é🌈')
    input('#one', '/rainbow 0')
    input('#one', '/rainbow')
    input('bob', '/rainbow    ')
    input('#one', '/rainbow ' + 'x'.repeat(40))
    input('*', '/rainbow no target')
    input('#gone', '/rainbow left')
    input('*', '/quote PING :done')
    await wire.until((line) => line === 'PING :done')

    const [red, orange, yellow, green, blue, indigo, violet] = [196, 208, 226, 46, 33, 63, 129].map(
      (index) => `\x18${index.toString(16).toUpperCase()}\x1b[38;5;${index}m`,
    )
    const reset = '\x1b[0m\x0f'
    assert.deepEqual(
      wire.seen.filter((line) => /^(PRIVMSG|NOTICE) /.test(line)),
      [
        `PRIVMSG #one :${red}$${orange}N${yellow};  ${green}/${blue}q${indigo}u${violet}i${red}t${reset}`,
        `PRIVMSG bob :${red}é${orange}🌈${reset}`,
        `PRIVMSG #one :${red}0${reset}`,
      ],
    )
    await quit('/quit Done', 'QUIT :Done')
  },
)

test('webinfo stays local on load, use and reload', { timeout: 5000 }, async (t) => {
  const { home, wire, display, input, receive, quit } = await fixture(t)
  writeFileSync(home + '/custom.epic', customScript)

  input('*', '/quote PING :before')
  await wire.until((line) => line === 'PING :before')
  const start = wire.seen.length
  input('*', '/load custom.epic')
  input('*', '/webinfo')
  await display.until((row) => row.target === '*' && row.text === 'EPIC5-3.0.3 as alice')

  receive(':alice!user@example.org NICK :alex')
  await display.until((row) => row.text.includes('alex'))
  input('bob', '/webinfo')
  await display.until((row) => row.target === 'bob' && row.text === 'EPIC5-3.0.3 as alex')
  input('*', '/load custom.epic')
  input('*', '/webinfo')
  await display.until((row) => row.target === '*' && row.text === 'EPIC5-3.0.3 as alex')

  // Wait for the relay to drain before checking for any unexpected IRC commands.
  input('*', '/quote PING :after')
  await wire.until((line) => line === 'PING :after')
  assert.deepEqual(wire.seen.slice(start), ['PING :after'])
  await quit('/quit Done', 'QUIT :Done')
})

test(
  'WHOIS replies follow the requesting chat across interleaved lookups',
  { timeout: 5000 },
  async (t) => {
    const { wire, display, input, receive, quit } = await fixture(t)
    receive(':alice!user@example.org JOIN :#one')
    await display.until((row) => row.level === 'JOINS' && row.target === '#one')
    input('#one', '/whois bob')
    input('carol', '/WHOIS dan')
    input('carol', '/whois missing')
    input('*', '/echo moved')
    await wire.until((line) => line === 'WHOIS missing')
    await display.until((row) => row.text === 'moved')
    const start = display.seen.length

    // Neither the stock channels line nor the server line includes the nick.
    // A different numeric for the same nick must keep its regular destination.
    receive(
      ':irc.example.org 311 alice Bob user example.org * :Bob Example',
      ':irc.example.org 311 alice Dan test example.org * :Dan Example',
      ':irc.example.org 319 alice Bob :@#first +#second',
      ':irc.example.org 312 alice Dan irc.example.org :Example IRC',
      ':irc.example.org 317 alice Dan 42 :seconds idle',
      ':irc.example.org 301 alice Bob :At lunch',
      ':irc.example.org 391 alice Bob :Unrelated server time',
      ':irc.example.org 401 alice missing :No such nick/channel',
      ':irc.example.org 318 alice missing :End of WHOIS',
      ':irc.example.org 330 alice Bob account :is logged in as',
      ':irc.example.org 350 alice Dan * * :is connected via the ghostlight WebIRC gateway',
      ':irc.example.org 318 alice Dan :End of WHOIS',
      ':irc.example.org 671 alice Bob :is using a secure connection',
      ':irc.example.org 318 alice Bob :End of WHOIS',
      ':irc.example.org 301 alice Bob :Later away reply',
      ':irc.example.org 311 alice missing test example.org * :Unsolicited',
      ':test!user@example.org PRIVMSG #one :done',
    )
    await display.until((row) => row.message === 'done')
    assert.deepEqual(
      display.seen.slice(start).map((row) => row.lookup?.id ?? '-'),
      ['1', '2', '1', '2', '2', '1', '-', '3', '3', '1', '2', '2', '1', '1', '-', '-', '-'],
    )
    assert.deepEqual(
      display.seen.slice(start, -1).map((row) => [row.target, row.text.trimEnd()]),
      [
        ['#one', '*** Bob is user@example.org (Bob Example)'],
        ['carol', '*** Dan is test@example.org (Dan Example)'],
        ['#one', '*** on channels: @#first +#second'],
        ['carol', '*** on irc via server irc.example.org (Example IRC)'],
        ['carol', '*** Dan has been idle 42 seconds'],
        ['#one', '*** Bob is away: At lunch'],
        ['*', '*** Bob Unrelated server time'],
        ['carol', '*** missing: No such nick/channel'],
        ['carol', '*** missing End of WHOIS'],
        ['#one', '*** Bob is logged in as account'],
        ['carol', '*** Dan * * is connected via the ghostlight WebIRC gateway'],
        ['carol', '*** Dan End of WHOIS'],
        ['#one', '*** Bob is using a secure connection'],
        ['#one', '*** Bob End of WHOIS'],
        ['*', '*** Bob is away: Later away reply'],
        ['*', '*** missing is test@example.org (Unsolicited)'],
      ],
    )
    input('*', '/quote PING :done')
    await wire.until((line) => line === 'PING :done')
    assert.deepEqual(
      wire.seen.filter((line) => /^(WHOIS|PRIVMSG|NOTICE) /.test(line)),
      ['WHOIS bob', 'WHOIS dan', 'WHOIS missing'],
    )
    await quit('/quit Done', 'QUIT :Done')
  },
)

test('WHOWAS and LINKS replies carry separate request IDs', { timeout: 5000 }, async (t) => {
  const { display, input, receive, wire, quit } = await fixture(t)
  input('sam', '/whowas bob')
  input('*', '/links')
  input('*', '/echo sent')
  await wire.until((line) => line.startsWith('LINKS'))
  await display.until((row) => row.text === 'sent')
  const start = display.seen.length
  receive(
    ':irc.example.org 314 alice bob user example.org * :Bob Example',
    ':irc.example.org 364 alice irc.example.org irc.example.org :0 Example IRC',
    ':irc.example.org 312 alice bob irc.example.org :Example IRC',
    ':irc.example.org 365 alice * :End of LINKS',
    ':irc.example.org 369 alice bob :End of WHOWAS',
    ':irc.example.org 312 alice bob irc.example.org :Unsolicited',
    ':test!user@example.org PRIVMSG alice :done',
  )
  await display.until((row) => row.message === 'done')
  assert.deepEqual(
    display.seen.slice(start, -1).map(({ target, lookup }) => [target, lookup?.type, lookup?.id]),
    [
      ['sam', 'whowas', '1'],
      ['*', 'links', '2'],
      ['sam', 'whowas', '1'],
      ['*', 'links', '2'],
      ['sam', 'whowas', '1'],
      ['*', undefined, undefined],
    ],
  )
  await quit('/quit Done', 'QUIT :Done')
})

test(
  'EPIC5 routes live IRC, aliases and hooks through the selected conversation',
  {
    timeout: 15_000,
  },
  async (t) => {
    const { home, child, wire, display, input, receive, quit } = await fixture(t)
    writeFileSync(
      home + '/example.epic',
      [
        'alias inspect {echo c=$C q=$Q t=$T n=$N s=$S}',
        'alias wave {me waves to $*}',
        'alias webhello {echo Hello from $J!}',
        'on ^public "custom *" {echo Custom $0/$1/$2-}',
        'on ^input "intercept this" {echo Caught by input hook}',
        'on ^window "% hide-me" { }',
        'echo Loaded /webhello',
        '',
      ].join('\n'),
    )

    input('*', '/load example.epic')
    await display.until((row) => row.text === 'Loaded /webhello')
    for (const channel of ['#one', '#two']) {
      input('*', '/join ' + channel)
      await wire.until((line) => line === 'JOIN ' + channel)
      receive(
        ':alice!user@example.org JOIN :' + channel,
        ':irc.example.org 353 alice = ' + channel + ' :@alice bob custom muted',
        ':irc.example.org 366 alice ' + channel + ' :End of NAMES',
      )
      await display.until((row) => row.level === 'JOINS' && row.target === channel)
    }

    for (const [target, context] of [
      ['#one', 'c=#one q= t=#one'],
      ['#two', 'c=#two q= t=#two'],
      ['bob', 'c=0 q=bob t=bob'],
      ['*', 'c=0 q= t='],
    ]) {
      input(target, '/inspect')
      const row = await display.until((row) => row.text.startsWith('c='))
      assert.deepEqual(row, {
        level: 'OTHER',
        target,
        text: context + ' n=alice s=irc.example.org',
      })
    }

    const literal = '  $C "☀️" ; /quit \t \\'
    input('#one', literal)
    input('#two', '/wave friends')
    input('bob', 'private')
    input('bob', '/me nods')
    input('*', '/notice bob heads up')
    input('*', '/msg bob hello')
    input('#two', '/webhello')
    await display.until((row) => row.text === 'Hello from EPIC5-3.0.3!')
    assert.deepEqual(
      display.seen
        .filter((row) => row.self)
        .map((row) => [row.target, row.kind, row.nick, row.message]),
      [
        ['#one', 'message', 'alice', literal],
        ['#two', 'action', 'alice', 'waves to friends'],
        ['bob', 'message', 'alice', 'private'],
        ['bob', 'action', 'alice', 'nods'],
        ['bob', 'notice', 'alice', 'heads up'],
        ['bob', 'message', 'alice', 'hello'],
      ],
    )

    // A split write is still one input line. Use a separate round trip as a
    // barrier, so a partial read cannot accidentally parse stale stack data.
    child.stdin.write('#one\t/echo frag')
    receive('PING :split')
    await wire.until((line) => line.includes('PONG') && line.includes('split'))
    child.stdin.write('mented\n')
    await display.until((row) => row.text === 'fragmented' && row.target === '#one')

    input('#one', 'intercept this')
    input('*', 'server input')
    input('*', '/me no target')
    input('#missing', 'not joined')
    input('#missing', '/me not joined')
    input('#one,#two', 'multi target')
    input('#one', 'x'.repeat(497))
    input('#one', 'bad\rframe')
    input('#one', 'bad\0frame')
    input('#one', '/echo hide-me')
    input('#one', '/ignore muted PUBLICS')
    input('*', '/quote PING :barrier')
    await wire.until((line) => line === 'PING :barrier')
    assert.deepEqual(
      wire.seen.filter((line) => /^(PRIVMSG|NOTICE) /.test(line)),
      [
        'PRIVMSG #one :' + literal,
        'PRIVMSG #two :\x01ACTION waves to friends\x01',
        'PRIVMSG bob :private',
        'PRIVMSG bob :\x01ACTION nods\x01',
        'NOTICE bob :heads up',
        'PRIVMSG bob :hello',
      ],
    )

    input('#one', '/echo ready')
    await display.until((row) => row.text === 'ready')
    assert.ok(display.seen.some((row) => row.text === 'Caught by input hook'))
    assert.ok(!display.seen.some((row) => row.text === 'hide-me'))
    receive(
      ':bob!user@example.org PRIVMSG #one :Hello "world" 🙂',
      ':bob!user@example.org PRIVMSG #two :Hello again',
      ':bob!user@example.org PRIVMSG alice :Hello alice',
      ':bob!user@example.org NOTICE alice :Hey',
      ':bob!user@example.org PRIVMSG #one :\x01ACTION waves\x01',
      ':muted!user@example.org PRIVMSG #one :ignored message',
      ':custom!user@example.org PRIVMSG #one :hooked',
    )
    const custom = await display.until((row) => row.text === 'Custom custom/#one/hooked')
    assert.deepEqual(custom, {
      level: 'PUBLICS',
      target: '#one',
      text: 'Custom custom/#one/hooked',
    })
    assert.deepEqual(
      display.seen
        .filter((row) => row.self === false)
        .map((row) => [row.target, row.kind, row.nick, row.message]),
      [
        ['#one', 'message', 'bob', 'Hello "world" 🙂'],
        ['#two', 'message', 'bob', 'Hello again'],
        ['bob', 'message', 'bob', 'Hello alice'],
        ['bob', 'notice', 'bob', 'Hey'],
        ['#one', 'action', 'bob', 'waves'],
      ],
    )
    assert.ok(!display.seen.some((row) => row.text.includes('ignored message')))

    // A detached runner can tear down a whole network by process group.
    // An individual /exec -kill must still leave the IRC connection alive.
    input('*', '/exec -name fixture -end {echo exec-finished} echo fixture-pid-$$ && exec sleep 30')
    const job = await display.until((row) => /^fixture-pid-\d+$/.test(row.text))
    const pid = Number(job.text.slice('fixture-pid-'.length))
    const stat = readFileSync('/proc/' + pid + '/stat', 'utf8')
    const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ')
    assert.equal(Number(fields[2]), child.pid, '/exec joined the supervised process group')
    input('*', '/exec -kill %fixture')
    await display.until((row) => row.text === 'exec-finished')

    await quit('/quit Test complete', 'QUIT :Test complete')
  },
)

test(
  'UTF-8 survives long scripts, a slow display pipe and the IRC wire boundary',
  { timeout: 15_000 },
  async (t) => {
    const { home, child, wire, display, input, receive, quit } = await fixture(t)
    // Both loaders must consume an unterminated final line without carrying
    // bytes over from the previous line or dropping part of a code point.
    const big = '🍎'.repeat(3000) + 'ok'
    const tooLong = 'x' + '🍋'.repeat(32_000)
    writeFileSync(
      home + '/standard.epic',
      ['alias big {echo ' + big + '}', '#' + 'a'.repeat(1024), 'echo standard-🍃'].join('\n'),
    )
    writeFileSync(home + '/oversized.epic', 'alias oversized {echo ' + tooLong + '}')
    writeFileSync(home + '/formatted.epic', 'alias pf {echo PF};\necho formatted-🍉')
    const inline = 'λ'.repeat(1850) + '🌍'
    input('*', '/load standard.epic')
    input('*', '/load oversized.epic')
    input('*', '/load -pf formatted.epic')
    input('*', '/alias inline {echo ' + inline + '}')
    input('*', '/inline')
    input('*', '/oversized')
    input('*', '/echo scripts-complete')
    await display.until((row) => row.text === 'scripts-complete')
    assert.ok(display.seen.some((row) => row.text === 'standard-🍃'))
    assert.ok(display.seen.some((row) => row.text === 'formatted-🍉'))
    assert.ok(display.seen.some((row) => row.text === inline))
    const marker = ' [truncated]'
    const keep = Math.floor((16384 - Buffer.byteLength(marker) - 1) / Buffer.byteLength('🍋'))
    assert.ok(display.seen.some((row) => row.text === 'x' + '🍋'.repeat(keep) + marker))

    child.stdio[3].pause()
    const buffered = once(child.stdio[3], 'readable')
    for (let i = 0; i < 64; i++) input('*', '/big')
    input('*', '/echo output-drained')
    await buffered
    child.stdio[3].resume()
    await display.until((row) => row.text === 'output-drained')
    assert.equal(display.seen.filter((row) => row.text === big).length, 64)

    receive(':alice!user@example.org JOIN :#one')
    await display.until((row) => row.level === 'JOINS')
    const normal = 'x'.repeat(492) + '🍊'
    const action = 'x'.repeat(483) + '🍊'
    const shortAction = action.slice(1)
    input('#one', normal)
    input('#one', '/me ' + action)
    input('#one', '/me ' + shortAction)
    // Expanded aliases can exceed the limit after the web input checks.
    input('#one', '/alias huge {me x$*}')
    input('#one', '/huge ' + action)
    input('#one', '/describe #one x' + action)
    input('#one', '/msg #one x' + normal)
    input('*', '/quote PING :wire-drained')
    await wire.until((line) => line === 'PING :wire-drained')
    assert.deepEqual(
      wire.seen.filter((line) => line.startsWith('PRIVMSG')),
      [
        'PRIVMSG #one :' + normal,
        'PRIVMSG #one :\x01ACTION ' + action + '\x01',
        'PRIVMSG #one :\x01ACTION ' + shortAction + '\x01',
      ],
    )
    const reason = 'x'.repeat(502)
    await quit('/quit ' + reason + '🍊', 'QUIT :' + reason)
  },
)

test('bare /quit uses the EPIC5 default reason and one CRLF', { timeout: 15_000 }, async (t) => {
  const { quit } = await fixture(t)
  await quit('/quit', 'QUIT :ircII EPIC5-3.0.3 -- Are we there yet?')
})
