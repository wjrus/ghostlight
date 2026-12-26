import assert from 'node:assert/strict'
import test from 'node:test'
import { fold, IrcState, isEpicDisplay, parseIrcLine, type EpicDisplay } from '../server/irc.ts'

function online() {
  const state = new IrcState('Alice')
  state.receive(':irc.example.org 001 Alice :Welcome')
  state.receive(':Alice!u@host JOIN :#Room')
  return state
}

function chat(overrides: Partial<EpicDisplay> = {}): EpicDisplay {
  return {
    level: 'PUBLICS',
    target: '#room',
    text: '<bob:#room> hi Alice!',
    kind: 'message',
    nick: 'bob',
    message: 'hi Alice!',
    self: false,
    ...overrides,
  }
}

test('wire parser accepts IRCv3 tags, server prefixes, empty trailing arguments and embedded colons', () => {
  assert.deepEqual(
    parseIrcLine(
      '@tag=one\\stwo;vendor.example/key=x :alice!u@example.org  pRiVmSg  #a  :  hi :there  \r\n',
    ),
    {
      prefix: 'alice!u@example.org',
      command: 'PRIVMSG',
      params: ['#a', '  hi :there  '],
    },
  )
  assert.deepEqual(parseIrcLine('TOPIC #a :')?.params, ['#a', ''])
  assert.deepEqual(parseIrcLine('CAP * LS :sasl=PLAIN multi-prefix')?.params, [
    '*',
    'LS',
    'sasl=PLAIN multi-prefix',
  ])
  assert.deepEqual(parseIrcLine('PING abc:def')?.params, ['abc:def'])
  assert.deepEqual(parseIrcLine('QUIT'), { prefix: '', command: 'QUIT', params: [] })
  for (const bad of [
    '',
    ':prefix',
    '@foo',
    '1234',
    'JOIN\0#x',
    'JOIN #x\r\nQUIT',
    'A'.repeat(16385),
  ])
    assert.equal(parseIrcLine(bad), null)
})

test('the server confirms joins and post-registration nick changes, including collision recovery', () => {
  const state = new IrcState('Alice')
  state.receive(':irc.example.org 433 * Alice :Nickname in use')
  state.sent('NICK Alice_')
  assert.equal(state.nick, 'Alice_')
  assert.equal(state.receive(':irc.example.org 001 ALICE_ :Welcome').welcome, true)
  assert.equal(state.receive(':irc.example.org 001 ALICE_ :Welcome').welcome, undefined)
  state.sent('NICK NoReply')
  state.sent('JOIN #Denied')
  state.receive(':irc.example.org 473 ALICE_ #Denied :Invite only')
  assert.equal(state.nick, 'ALICE_')
  assert.equal(state.channels.size, 0)
  assert.equal(state.receive(':alice_!u@host JOIN #Room account :Display Name').joined, '#Room')
  assert.equal(state.receive(':Alice_ NICK :Ally').self, true)
  assert.equal(state.nick, 'Ally')
  assert.equal(state.members('#room')[0].nick, 'Ally')
  assert.equal(state.sent('QUIT :Good night').quit, 'Ally')
  state.reset('Alice')
  assert.equal(state.channels.size, 0)
  assert.equal(state.nick, 'Alice')
  assert.equal(state.receive(':irc.example.org 001 Alice :Welcome').welcome, true)
})

test('only a matching self NICK after registration confirms the next login nickname', () => {
  const state = new IrcState('Alice')
  state.sent('NICK Alice')
  state.receive(':s 433 * Alice :Nickname in use')
  state.sent('NICK Alice_')
  assert.equal(state.receive(':s 001 Alice_ :Welcome').confirmedNick, undefined)
  assert.equal(state.receive(':Alice_ NICK :Guest').confirmedNick, undefined)
  assert.equal(state.nick, 'Guest')
  assert.equal(state.sent('NICK :[Ally]').changed, false)
  assert.equal(state.nick, 'Guest')
  assert.equal(state.receive(':Bob!u@host NICK :[Ally]').confirmedNick, undefined)
  assert.equal(state.receive('@time=1 :gUeSt!u@host NICK :{Ally}').confirmedNick, '{Ally}')
  state.sent('NICK {ALLY}')
  assert.equal(state.receive(':{Ally} NICK :{ALLY}').confirmedNick, '{ALLY}')
  assert.equal(state.receive(':{ALLY} NICK :Guest').confirmedNick, undefined)
  assert.equal(state.receive(':Guest NICK :{ALLY}').confirmedNick, undefined)
})

test('queued nick changes keep earlier successes and forget rejections and disconnected requests', () => {
  const state = online()
  state.sent('NICK First')
  state.sent('NICK Taken')
  assert.equal(state.receive(':Alice NICK :First').confirmedNick, 'First')
  state.receive(':s 433 First Taken :Nickname in use')
  assert.equal(state.nick, 'First')
  assert.equal(state.receive(':First NICK :Taken').confirmedNick, undefined)
  state.sent('NICK Next')
  state.reset('First')
  state.receive(':s 001 First :Welcome')
  assert.equal(state.receive(':First NICK :Next').confirmedNick, undefined)
})

test('stale and refused requests cannot turn a forced rename into a saved preference', (t) => {
  const state = online()
  let now = 0
  t.mock.method(Date, 'now', () => now)
  state.sent('NICK Lost')
  now += 60_000
  assert.equal(state.receive(':Alice NICK :Lost').confirmedNick, undefined)
  state.sent('NICK Denied')
  state.sent('NICK Allowed')
  state.receive(':s FAIL NICK FORBIDDEN :Denied')
  state.receive(':s 437 Lost #room :Unavailable')
  assert.equal(state.receive(':Lost NICK :Denied').confirmedNick, undefined)
  assert.equal(state.receive(':Denied NICK :Allowed').confirmedNick, 'Allowed')
})

test('RFC1459, strict and ASCII case maps match both members and chats, including late ISUPPORT', () => {
  assert.equal(fold('Foo[BAR]\\~Å'), 'foo{bar}|^Å')
  assert.equal(fold('Foo[BAR]\\~Å', 'ascii'), 'foo[bar]\\~Å')
  assert.notEqual(fold('[Name]', 'ascii'), fold('{Name}', 'ascii'))
  const state = new IrcState('[Me]')
  state.receive(':{me} JOIN #Test[1]')
  state.receive(':[Other]!u@host JOIN #test{1}')
  assert.equal(state.members('#test{1}').length, 2)
  state.receive(':s 005 [Me] CASEMAPPING=strict-rfc1459 :are supported')
  assert.notEqual(state.fold('~'), state.fold('^'))
  assert.equal(state.fold('[HELLO]'), '{hello}')
  state.receive(':s 005 [Me] CASEMAPPING=ascii :are supported')
  assert.equal(state.members('#test{1}').length, 0)
  assert.equal(state.members('#test[1]').length, 2)
  state.receive(':{Other} PART #test[1]')
  assert.equal(state.members('#test[1]').length, 2)
  state.receive(':[other] PART #test[1]')
  assert.equal(state.members('#test[1]').length, 1)
  state.reset()
  assert.equal(state.fold('~[HELLO]'), '^{hello}')
})

test('multi-prefix NAMES, userhost-in-names and parameterized MODE changes respect server ranking', () => {
  const state = online()
  state.receive(':s 005 Alice CHANMODES=beI,kf,lj,imnt PREFIX=(qaohv)~&@%+ :are supported')
  state.receive(':s 353 Alice = #room :Alice!u@host @+bob!b@host ~dev &emma')
  state.receive(':s 353 Alice = #room :+fan %cake')
  assert.equal(state.receive(':s 366 Alice #room :End of names').changed, true)
  const list = () => state.members('#room').map((u) => u.prefix + u.nick)
  assert.deepEqual(list(), ['~dev', '&emma', '@bob', '%cake', '+fan', 'Alice'])
  state.receive(':op!u@host MODE #Room +bf-l+o-o *!*@example.org #Else Alice bob')
  assert.deepEqual(list(), ['~dev', '&emma', '@Alice', '%cake', '+bob', '+fan'])
  state.receive(':op MODE #Room +jo-v 4:6 bob fan')
  assert.deepEqual(list(), ['~dev', '&emma', '@Alice', '@bob', '%cake', 'fan'])
  assert.equal(state.channels.get('#room')?.modes, 'fj')
  state.receive(':s 353 Alice = #other :@nobody')
  assert.deepEqual(state.members('#other'), [])
})

test('channel modes follow snapshots and live edits without storing arguments or changing the roster', () => {
  const state = online()
  const modes = () => state.channels.get('#room')?.modes
  const members = state.members('#room')
  assert.equal(state.receive(':s 324 Alice #other +nt').changed, false)
  assert.equal(state.receive(':s 324 Alice #ROOM +ntklz sample-key 12').changed, true)
  assert.equal(modes(), 'ntklz')
  assert.equal(state.receive(':op MODE #Room +nb *!*@example.org').changed, false)
  assert.equal(state.receive(':op MODE #Room -kl+tM sample-key').changed, true)
  assert.equal(modes(), 'ntzM')
  assert.equal(state.members('#room'), members)
  state.receive(':s 005 Alice CHANMODES=beIz,k,l,imnt PREFIX=(Mov)!@+ :supported')
  assert.equal(modes(), 'nt')
  assert.equal(state.receive(':s 324 Alice #Room +k! malformed').changed, false)
  assert.equal(modes(), 'nt')
  const refreshed = state.members('#room')
  assert.equal(state.receive(':s 324 Alice #room +sbo *!*@example.org Alice').changed, true)
  assert.equal(modes(), 's')
  assert.equal(state.members('#room'), refreshed)
  assert.equal(state.receive(':s 324 Alice #room +').changed, true)
  assert.equal(modes(), '')
  state.receive(':op MODE #room +nt')
  state.receive(':Alice PART #room')
  state.receive(':Alice JOIN #room')
  assert.equal(modes(), '')
})

test('a NAMES refresh drops stale users without undoing interleaved joins, renames and departures', () => {
  const state = online()
  state.receive(':stale JOIN #room')
  state.receive(':member JOIN #room')
  state.receive(':s 353 Alice = #room :Alice @Bob oldNick')
  state.receive(':op MODE #room +v member')
  state.receive(':Bob PART #room :later')
  state.receive(':oldNick NICK :newNick')
  state.receive(':Carol JOIN #room')
  state.receive(':earlyExit QUIT :bye')
  state.receive(':s 353 Alice = #room :Bob Daniel oldNick member earlyExit')
  state.receive(':s 366 Alice #room :End')
  assert.deepEqual(
    state.members('#room').map((u) => u.prefix + u.nick),
    ['+member', 'Alice', 'Carol', 'Daniel', 'newNick'],
  )
})

test('withdrawn server features restore defaults without losing live users', () => {
  const state = online()
  state.receive(
    ':s 005 Alice PREFIX=(ov)!+ CHANTYPES=# CHANMODES=b,kf,l,it CASEMAPPING=ascii :supported',
  )
  state.receive(':s 353 Alice = #Room :!Alice Bob')
  state.receive(':s 366 Alice #Room :End')
  assert.equal(state.members('#room')[0].prefix, '!')
  assert.equal(state.isChannel('&local'), false)
  state.receive(':s 005 Alice -PREFIX -CHANTYPES -CHANMODES -CASEMAPPING :updated')
  assert.equal(state.members('#room')[0].prefix, '@')
  assert.ok(state.isChannel('&local'))
  assert.equal(state.fold('[]'), '{}')
})

test('away, nick and quit changes apply across channels, kick and part are local', () => {
  const state = online()
  state.receive(':Alice JOIN &local')
  for (const target of ['#room', '&local']) state.receive(':Bob!u@host JOIN ' + target)
  state.receive(':s 352 Alice #Room u host s Bob G@ :0 Bob')
  assert.equal(state.members('&local').find((u) => u.nick === 'Bob')?.away, true)
  state.receive(':Bob AWAY')
  assert.equal(state.members('#Room').find((u) => u.nick === 'Bob')?.away, false)
  state.receive(':s 306 Alice :You are away')
  assert.equal(state.members('#Room').find((u) => u.nick === 'Alice')?.away, true)
  state.receive(':s 305 Alice :You are back')
  assert.equal(state.members('&local').find((u) => u.nick === 'Alice')?.away, false)
  assert.deepEqual(state.receive(':Bob NICK :Bee').renamed, { from: 'Bob', to: 'Bee' })
  state.receive(':op KICK #Room Bee :bye')
  assert.equal(state.members('#Room').length, 1)
  assert.equal(state.members('&local').length, 2)
  assert.equal(state.receive(':Bee QUIT :later').quit, 'Bee')
  assert.equal(state.members('&local').length, 1)
  assert.equal(state.receive(':op KICK #room ALICE :bye').kicked, '#Room')
  assert.equal(state.receive(':Alice PART &LOCAL').parted, '&local')
  assert.equal(state.channels.size, 0)
})

test('topic handling accepts clear messages and drops terminal escapes while retaining IRC style', () => {
  const state = online()
  const room = state.channels.get('#room')
  state.receive(':s 332 Alice #room :\x1b[31mRed\x1b[0m \x02bold\x02')
  assert.equal(room?.topic, 'Red \x02bold\x02')
  state.receive(':op TOPIC #Room :a new topic')
  assert.equal(room?.topic, 'a new topic')
  state.receive(':op TOPIC #Room :')
  assert.equal(room?.topic, '')
  state.receive(':op TOPIC #Room :updated')
  state.receive(':s 331 Alice #Room :No topic')
  assert.equal(room?.topic, '')
})

test('partial and unrelated IRC commands cannot create or corrupt channels', () => {
  const state = online()
  for (const line of [
    ':op MODE Alice +i',
    ':op MODE #Room +o',
    ':Bob!u@host JOIN #elsewhere',
    ':Alice JOIN',
    ':Alice NICK',
    ':op KICK #Room',
    ':op TOPIC #Room',
    ':s 366 Alice #Room :End of unknown list',
  ])
    assert.equal(state.receive(line).changed, false)
  assert.deepEqual(state.members('#Room'), [{ nick: 'Alice', prefix: '', away: false }])
  state.receive(':other JOIN #Room')
  state.receive(':s 301 Alice other :Away')
  assert.equal(state.members('#Room').find((u) => u.nick === 'other')?.away, true)
  assert.equal(state.receive(':Alice QUIT :Logging out').self, true)
  assert.equal(state.channels.size, 0)
})

test('only EPIC5 output supplies chat, preserving script formatting, suppression and target selection', () => {
  const state = online()
  assert.deepEqual(state.receive(':bob!u@host PRIVMSG Alice :suppressed'), { changed: false })
  assert.deepEqual(state.display(chat()), {
    target: '#Room',
    kind: 'message',
    nick: 'bob',
    text: 'hi Alice!',
    self: false,
    highlight: true,
  })
  assert.equal(state.display(chat({ target: '@#room', kind: 'notice' }))?.target, '#Room')
  assert.equal(state.display(chat({ target: 'Alice', level: 'MSGS' }))?.target, 'bob')
  assert.equal(
    state.display(chat({ target: 'Bob', level: 'MSGS', message: 'hello' }))?.highlight,
    true,
  )
  assert.equal(state.display(chat({ self: true, nick: 'Alice', kind: 'action' }))?.highlight, false)
  const custom = state.display({
    level: 'PUBLICS',
    target: '#ROOM',
    text: '\x02Custom\x02 Alice says hi',
  })
  assert.equal(custom?.kind, 'output')
  assert.equal(custom?.text, '\x02Custom\x02 Alice says hi')
  assert.equal(custom?.highlight, true)
  assert.equal(
    state.display({ level: 'JOINS', target: '#room', text: '*** bob has joined' })?.kind,
    'event',
  )
  assert.equal(state.display({ level: 'SNOTES', target: 'Alice', text: 'Welcome' })?.target, '*')
  assert.equal(state.display({ level: 'SYSERR', target: '*', text: 'Disconnected' })?.kind, 'error')
  assert.equal(state.display({ level: 'OTHER', target: '/invalid', text: 'echo' })?.target, '*')
  assert.equal(state.display({ level: 'OTHER', target: '#room', text: '\x02 \x03' }), null)
})

test('EPIC5 and ANSI colors share a palette and leave visible words intact', () => {
  const state = online()
  const message = '\x18C4\x1b[38;5;196mAl\x18D0ice\x18-1,abcdef'
  const result = state.display(chat({ message }))
  assert.equal(result?.text, '\x18{#ff0000,}Al\x18{#ff8700,}ice\x18{#,},abcdef')
  assert.equal(result?.highlight, true)
  assert.equal(
    state.display(chat({ message: '\x18{#112233,abcdef}X\x18,FFY\x0fZ' }))?.text,
    '\x18{#112233,abcdef}X\x18{#112233,eeeeee}Y\x0fZ',
  )
  assert.equal(
    state.display(chat({ self: true, target: 'NickServ', message: 'ID\x1b[32mENTIFY example' })),
    null,
  )
})

test('ANSI MOTD colors reset independently and never forward terminal commands', () => {
  const state = online()
  const motd = (text: string) => state.display({ target: '*', level: 'OTHER', text })?.text
  assert.equal(
    motd('\x1b[1;31;48;2;1;2;3mRed\x1b[49m!\x1b[m Plain'),
    '\x18{#ff0000,010203}Red\x18{#ff0000,}!\x18{#,} Plain',
  )
  assert.equal(
    motd('\x1b[94;40mA\x1b[39mB\x1b[38;5;232mC'),
    '\x18{#5c5cff,000000}A\x18{#,000000}B\x18{#080808,000000}C',
  )
  assert.equal(motd('\x1b[2J\x1b[H\x1b[31M\x1b]0;title\x07Hello\x1b[?25l'), 'Hello')
  assert.equal(motd('\x1b[38;5;256mA\x1b[48;2;0;1;256mB\x18!'), 'AB!')
  assert.equal(motd('\x1b[31m\x1b[0m'), undefined)
  assert.equal(motd('\x18C4a\x18D0b'.repeat(2000)), 'ab'.repeat(2000))
})

test('multi-recipient sends preserve the native recipient list without creating a bogus DM', () => {
  const state = online()
  const grouped = chat({
    level: 'MSGS',
    target: 'bob,other',
    self: true,
    nick: 'Alice',
    text: '*bob,other*> grouped',
    message: 'grouped',
  })
  assert.deepEqual(state.display(grouped), {
    target: '*',
    kind: 'output',
    nick: '',
    text: '*bob,other*> grouped',
    self: true,
    highlight: false,
  })
  assert.equal(
    state.display({ ...grouped, target: 'bob,NickServ', message: 'identify example' }),
    null,
  )
})

test('mentions follow case mapping, ignore color codes and respect full nickname boundaries', () => {
  const state = online()
  for (const message of ['aLiCe: hi', '\x0304ALICE\x0f', 'Hi, \x04abcdef,abcdefAlice!'])
    assert.equal(state.display(chat({ message }))?.highlight, true)
  for (const message of ['Alice_', 'xAlice', 'Alice-2', 'Alice2', 'ÎAlice'])
    assert.equal(state.display(chat({ message }))?.highlight, false)
  state.receive(':Alice NICK :[test]')
  assert.equal(state.display(chat({ message: '{TEST}: hi' }))?.highlight, true)
  state.receive(':s 005 [test] CASEMAPPING=ascii :are supported')
  assert.equal(state.display(chat({ message: '{TEST}: hi' }))?.highlight, false)
})

test('service credentials, raw authorization, keyed joins and mode keys are excluded from scrollback', () => {
  const state = online()
  for (const text of [
    '*** Mode change "+ntk example" on channel #Room by op',
    '*** Mode for channel #Room is "+kt example"',
    '>>> PASS example',
    '/quote AUTHENTICATE example',
    'OPER alice example',
    '/join #room example',
    '/msg NickServ identify example',
    '*NickServ*> register example',
    '>>> PRIVMSG NickServ :GHOST user example',
  ])
    assert.equal(state.display({ target: '*', level: 'OTHER', text }), null)
  for (const message of [
    'IDENTIFY example',
    'id example',
    'group user example',
    'SET PASSWORD example',
  ]) {
    assert.equal(state.display(chat({ self: true, target: 'NickServ', message })), null)
  }
  assert.equal(
    state.display(chat({ message: 'pass me the keyboard' }))?.text,
    'pass me the keyboard',
  )
  const guidance = 'Please identify before joining.'
  assert.equal(state.display({ level: 'SNOTES', target: '*', text: guidance })?.text, guidance)
  const scripted = 'Bob says pass me the keyboard'
  assert.equal(state.display({ level: 'PUBLICS', target: '#Room', text: scripted })?.text, scripted)
})

test('the EPIC5 event boundary rejects partial chat fields, wrong types and oversized data', () => {
  assert.ok(isEpicDisplay(chat()))
  assert.ok(isEpicDisplay({ level: 'OTHER', target: '*', text: 'ok' }))
  for (const bad of [
    null,
    {},
    [],
    { level: 'OTHER', target: '*', text: 'x', self: true },
    { ...chat(), nick: 0 },
    { ...chat(), kind: 'unsafe' },
    chat({ message: 'x'.repeat(16385) }),
  ])
    assert.equal(isEpicDisplay(bad), false)
})

test('connection details retain only bounded ISUPPORT tokens until withdrawal or reset', () => {
  const state = online()
  state.receive(
    ':s 005 Alice PREFIX=(qaohv)~&@%+ CHANMODES=beI,k,l,imnpst MAXLIST=beI:25 NICKLEN=20 WHOX :are supported',
  )
  state.receive(
    ':s 005 Alice CHANLIMIT=#:10,&:20 NICKLEN=24 NETWORK=private URL=https://example.test HIDDEN :more',
  )
  assert.deepEqual(state.features(), [
    { name: 'PREFIX', value: '(qaohv)~&@%+' },
    { name: 'CHANMODES', value: 'beI,k,l,imnpst' },
    { name: 'MAXLIST', value: 'beI:25' },
    { name: 'NICKLEN', value: '24' },
    { name: 'WHOX' },
    { name: 'CHANLIMIT', value: '#:10,&:20' },
  ])
  state.receive(
    ':s 005 Alice -WHOX -PREFIX NICKLEN=20=hidden CHANNELLEN=1234567 PREFIX=(ov)@ TOPICLEN=bad SAFELIST=bad',
  )
  state.receive(
    ':s 005 Alice MAXLIST=' + 'b'.repeat(110) + ':10 CHANTYPES=#private CASEMAPPING=invalid',
  )
  assert.deepEqual(state.features(), [
    { name: 'CHANMODES', value: 'beI,k,l,imnpst' },
    { name: 'CHANLIMIT', value: '#:10,&:20' },
  ])
  state.reset()
  assert.deepEqual(state.features(), [])
})
