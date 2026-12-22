import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  channelList,
  chatKey,
  fold,
  httpLink,
  mergedMessages,
  parseCommand,
  plainText,
  textRuns,
} from '../src/chat.ts'
import { bytesLeft, completions, suggestions } from '../src/composer.ts'
import { colorClass, extractInputHistory, safeToRecall } from '../src/lounge/helpers.ts'
import parseStyle from '../src/lounge/parseStyle.ts'
import { stripFormatting } from '../src/compose-tools.ts'

test('rows use stable nickname colors without merging distinct ASCII recipients', () => {
  assert.equal(colorClass('Alice'), colorClass('aLICE'))
  assert.match(colorClass('alice'), /^color-([1-9]|[1-2][0-9]|3[0-2])$/)
  assert.equal(fold('A[BC]'), 'a[bc]')
  assert.notEqual(fold('[nick]'), fold('{nick}'))
  assert.notEqual(fold('#ångstrom'), fold('#Ångstrom'))
  assert.notEqual(
    chatKey({ networkId: 'one', target: '#chat' }),
    chatKey({ networkId: 'two', target: '#chat' }),
  )
})

test('IRC decoration is stripped for topic and link matching and rendered as styled fragments', () => {
  const styled = '\x02bold\x02 \x1ditalic\x1d \x1funderlined\x0f \x11code'
  assert.equal(plainText(styled), 'bold italic underlined code')
  const parts = parseStyle(styled)
  assert.deepEqual(
    parts.filter((part) => part.classes).map((part) => part.classes),
    ['irc-bold', 'irc-italic', 'irc-underline', 'irc-monospace'],
  )
  for (const part of parts) assert.equal(plainText(styled).slice(part.start, part.end), part.text)
  assert.equal(parseStyle('\x0304,00red\x16reverse')[1].classes, 'irc-fg0 irc-bg4')
  assert.deepEqual(
    parseStyle('x\x02\x02y').map((part) => part.text),
    ['xy'],
  )
  assert.equal(plainText('a\x01b\x00c'), 'a b c')
  assert.equal(parseStyle('\x04ffee11,abCD00yes')[0].backgroundColor, '#abCD00')
  assert.equal(parseStyle('\x04url(unsafe)')[0].color, undefined)
})

test('EPIC5 RGB colors keep punctuation, offsets and resets separate from text', () => {
  const text = '\x18{#ff0000,}A\x18{#ff8700,010203}é\x18{#,ffffff}🌈\x18{#,},abcdef'
  assert.equal(plainText(text), 'Aé🌈,abcdef')
  assert.equal(stripFormatting(text), plainText(text))
  assert.deepEqual(
    parseStyle(text).map(({ text, color, backgroundColor, start }) => [
      text,
      color,
      backgroundColor,
      start,
    ]),
    [
      ['A', '#ff0000', undefined, 0],
      ['é', '#ff8700', '#010203', 1],
      ['🌈', undefined, '#ffffff', 2],
      [',abcdef', undefined, undefined, 4],
    ],
  )
  assert.equal(parseStyle('\x18{#url(unsafe),}text')[0].color, undefined)
})

test('decorated links and channels preserve all visible text and do not create arbitrary links', () => {
  const message = 'See (https://exa\x02mple.org\x0f/a(b)) and #chat. <img src=x> javascript:1'
  const runs = textRuns(message)
  assert.deepEqual(
    runs.filter((part) => part.link).map((part) => part.link),
    ['https://example.org/a(b)'],
  )
  assert.equal(runs.find((part) => part.link).fragments[1].classes, 'irc-bold')
  assert.deepEqual(
    runs.filter((part) => part.channel).map((part) => part.channel),
    ['#chat'],
  )
  assert.equal(
    runs.flatMap((run) => run.fragments.map((piece) => piece.text)).join(''),
    plainText(message),
  )
  for (const unsafe of [
    'javascript:alert(1)',
    'data:text/html,hello',
    '//example.org',
    'https://a@example.org',
    'https://example.org/a\\b',
    'http://example.org/\u202eurl',
    'http://',
  ]) {
    assert.equal(httpLink(unsafe), undefined)
  }
  assert.equal(httpLink('https://example.org'), 'https://example.org/')
})

test('history merges live messages received during a request exactly once', () => {
  assert.deepEqual(
    mergedMessages([{ id: 2 }, { id: 5 }], [{ id: 5 }, { id: 8 }]).map(({ id }) => id),
    [2, 5, 8],
  )
  assert.deepEqual(mergedMessages([], [{ id: 3 }]), [{ id: 3 }])
})

test('sensitive arguments and service conversations never enter input recall', () => {
  for (const value of [
    '/msg NickServ identify example',
    '/oper test example',
    '/PASS example',
    '/IDENTIFY example',
    '/join #chat example',
    '/quote AUTHENTICATE example',
    '/alias login { echo example }',
    '//msg ChanServ example',
    '/raw PASS example',
    '  /msg ns example',
    'identify example',
  ])
    assert.equal(safeToRecall(value, '#chat'), false)
  assert.equal(safeToRecall('hello', 'NickServ'), false)
  assert.equal(safeToRecall('/join #chat', '*'), true)
  assert.equal(safeToRecall('/me waves', '#chat'), true)
  const message = { kind: 'message', self: true, target: '#chat', text: 'hello' }
  assert.deepEqual(
    extractInputHistory(
      [
        message,
        { ...message, self: false },
        { ...message, target: 'ChanServ' },
        { ...message, text: '/quit' },
        { ...message, text: 'again' },
      ],
      2,
    ),
    ['again', 'hello'],
  )
})

test('nick and slash completion respects cursor position, prefixes and suffixes', () => {
  const members = [{ nick: 'Alice' }, { nick: 'Alvin' }, { nick: 'Bob' }]
  assert.deepEqual(
    completions('aL', 2, members).map((entry) => entry.text),
    ['Alice: ', 'Alvin: '],
  )
  assert.deepEqual(completions('hi b there', 4, members), [{ text: 'hi Bob there', cursor: 6 }])
  assert.equal(completions('@a', 2, members)[0].text, '@Alice ')
  assert.equal(completions('/qu', 3, members)[0].text, '/query ')
  assert.deepEqual(completions('', 0, members), [])
})

test('emoji search prefers exact aliases, then prefixes, and accepts abbreviations', () => {
  const matches = (text) => suggestions(text, text.length, false)
  assert.equal(matches(':SMILE:')[0].emoji, '😄')
  assert.equal(matches(':hear')[0].name, ':heart:')
  assert.equal(matches(':hrey')[0].name, ':heart_eyes:')
  assert.equal(matches('thanks :+1:')[0].emoji, '👍')
  assert.equal(matches(':-1')[0].emoji, '👎')
  assert.equal(matches(':v:')[0].emoji, '✌️')
  assert.equal(matches(':sm').length, 10)
  for (const text of [
    ':',
    ':s',
    ':)',
    ':-P',
    ':D:',
    '12:30',
    'bob:hi',
    'https://example.org/:sm',
    ':unknown_xyz:',
  ])
    assert.deepEqual(matches(text), [])
})

test('completing one emoji preserves the rest of a line and its UTF-16 caret position', () => {
  const start = '/me waves 🖐️ '
  const token = ':heart_on_fire:'
  const text = start + token + ' at bob'
  const [item] = suggestions(text, start.length + token.length, false)
  assert.equal(item.text, start + '❤️‍🔥 at bob')
  assert.equal(item.cursor, (start + '❤️‍🔥').length)
  assert.equal(suggestions(text, start.length + token.length - 1, false)[0].text, item.text)
  assert.equal(suggestions('photo :wave', 11, true)[0].text, 'photo 👋')
  assert.deepEqual(suggestions(':wave', undefined, false), [])
  assert.deepEqual(suggestions('/jo', 3, true), [])
  assert.equal(suggestions('/jo', 3, false)[0].text, '/join ')
})

test('IRC input reports the byte budget and routes only slash-prefixed commands', () => {
  assert.equal(bytesLeft('#a', '🙂'), 494)
  assert.equal(bytesLeft('#a', '/me 🙂'), 485)
  assert.equal(bytesLeft('#a', '/echo A'), 3993)
  assert.equal(bytesLeft('#a', '🙂'.repeat(125)), -2)
  assert.deepEqual(parseCommand('/QuErY alice'), { command: 'query', args: 'alice' })
  assert.deepEqual(parseCommand(' /query alice'), { command: '', args: '' })
  assert.deepEqual(channelList('#lobby, room  &local'), ['#lobby', '#room', '&local'])
  assert.deepEqual(channelList(''), [])
})
