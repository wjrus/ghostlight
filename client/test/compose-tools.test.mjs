import assert from 'node:assert/strict'
import { test } from 'node:test'
import parseStyle from '../src/lounge/parseStyle.ts'
import {
  canDecorate,
  decorate,
  expandTemplate,
  readTemplates,
  saveTemplates,
  stripFormatting,
  templateIssue,
} from '../src/compose-tools.ts'

const selection = { text: 'hello there', start: 6, end: 11 }
const example = { name: 'reply', text: 'Hello {selection}, {cursor}from {nick} in {chat}' }

test('IRC emphasis toggles preserve selected text, including blank lines and whole messages', () => {
  for (const style of ['bold', 'italic', 'underline']) {
    const changed = decorate(selection, style)
    assert.equal(changed.text.slice(changed.start, changed.end), 'there')
    assert.equal(parseStyle(changed.text)[1].classes, 'irc-' + style)
    assert.deepEqual(decorate(changed, style), selection)
    assert.deepEqual(decorate(changed, 'clear'), selection)
    const multi = { text: 'hi\n\nthere\nfriend', start: 1, end: 12 }
    const lines = decorate(multi, style)
    assert.equal(stripFormatting(lines.text), multi.text)
    assert.deepEqual(decorate(lines, style), multi)
    const all = decorate({ ...selection, start: 11 }, style)
    assert.equal(parseStyle(all.text)[0].classes, 'irc-' + style)
    assert.equal(decorate({ ...all, start: 0, end: all.text.length }, style).text, selection.text)
  }
})

test('color and reset delimiters preserve adjacent numerals and support replacement', () => {
  const input = { text: 'Hi ,42999', start: 3, end: 6 }
  const colored = decorate(input, 4)
  assert.deepEqual(
    parseStyle(colored.text).map((p) => [p.classes, p.text]),
    [
      ['', 'Hi '],
      ['irc-fg4', ',42'],
      ['', '999'],
    ],
  )
  const other = decorate(colored, 13)
  assert.equal(parseStyle(other.text)[1].classes, 'irc-fg13')
  assert.deepEqual(decorate(other, 'clear'), input)
  assert.deepEqual(decorate(other, 13), input)
})

test('selections and nicknames expand literally and only into ordinary messages', () => {
  const expanded = expandTemplate(selection, example, 'Alice', '#studio')
  assert.equal(expanded.text, 'hello Hello there, from Alice in #studio')
  assert.equal(expanded.start, expanded.text.indexOf('from'))
  assert.equal(expanded.start, expanded.end)
  assert.equal(
    expandTemplate({ ...selection, text: 'hello {nick}', end: 12 }, example, 'Alice', '#studio')
      .text,
    'hello Hello {nick}, from Alice in #studio',
  )
  assert.equal(expandTemplate(selection, example, 'Alice', 'NickServ'), undefined)
  assert.equal(
    expandTemplate(
      { text: '', start: 0, end: 0 },
      { name: 'example', text: '{cursor}/list' },
      'Alice',
      '#example',
    ),
    undefined,
  )
  for (const text of ['\x02/quit', 'hello\n /join #foo', 'identify example'])
    assert.equal(canDecorate(text, '#studio'), false)
  for (const text of [
    '/me waves',
    '/join #foo',
    'hi\n/quit',
    'identify example',
    'password=example',
    '/uploads/',
    '/shared/',
    '\x02color',
    'a\u202eb',
  ]) {
    assert.ok(templateIssue({ ...example, text }))
  }
})

test('only explicit edits update browser templates, stale writes and malformed values are rejected', (t) => {
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  let stored = ''
  Object.defineProperty(globalThis, 'localStorage', {
    value: {
      getItem: () => stored,
      setItem: (_, input) => {
        stored = input
      },
      removeItem: () => {
        stored = ''
      },
    },
    configurable: true,
  })
  t.after(() => {
    if (prior) Object.defineProperty(globalThis, 'localStorage', prior)
    else delete globalThis.localStorage
  })
  assert.equal(saveTemplates([], [example]), '')
  assert.deepEqual(readTemplates(), [example])
  assert.match(saveTemplates([], []), /another tab/)
  assert.equal(saveTemplates([example], []), '')
  assert.equal(stored, '')
  stored = JSON.stringify([
    undefined,
    'malformed',
    { ...example, text: '/list' },
    { ...example, other: 1 },
  ])
  assert.deepEqual(readTemplates(), [example])
  stored = 'invalid'
  assert.match(saveTemplates([], [example]), /Could not save/)
})
