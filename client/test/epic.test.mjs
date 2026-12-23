import assert from 'node:assert/strict'
import { test } from 'node:test'
import { signoffs } from '../../signoffs.ts'
import { commandChoices, completions, isClearCommand, suggestions } from '../src/composer.ts'
import { highlight } from '../src/epic-script.ts'
import { signupName } from '../src/stage/nickname.ts'

test('guest autocomplete suggests ordinary IRC commands without aliases or script loading', () => {
  const epic = { aliases: ['example'], commands: [] }
  const hosted = commandChoices(epic, true).map(({ name }) => name)
  for (const command of ['/nick', '/who', '/whois', '/names', '/list', '/notice', '/msg']) {
    assert.ok(hosted.includes(command))
  }
  for (const command of ['/example', '/alias', '/load']) assert.ok(!hosted.includes(command))
  assert.equal(suggestions('/ni', 3, false, epic, true)[0].text, '/nick ')
  assert.equal(completions('/na', 3, [], epic, [], true)[0].text, '/names ')
  assert.ok(commandChoices(epic).some(({ name }) => name === '/example'))
})

test('quit offers editable signoffs without overwriting a reason or shadowing aliases', () => {
  const epic = { aliases: ['quit'], commands: [] }
  const [quit] = suggestions('/Qui', 4, false)
  assert.equal(quit.args, '[message]')
  assert.equal(quit.text, '/quit ')
  assert.equal(completions('/qui', 4, [])[0].text, quit.text)
  const choices = suggestions(quit.text, undefined, false)
  assert.ok(choices.length)
  assert.deepEqual(
    choices.map(({ text }) => text),
    signoffs.map((text) => '/quit ' + text),
  )
  assert.ok(choices.every((item) => item.signoff && !item.emoji))
  assert.deepEqual(suggestions('/QUIT ', 6, false, epic, true), choices)
  assert.deepEqual(suggestions('/quit ', 6, true), [])
  assert.deepEqual(suggestions('/quit ', 6, false, epic), [])
  assert.equal(suggestions('/quit', 5, false, epic)[0].detail, 'EPIC5 alias')
  for (const text of ['//quit ', '/quit\n', '/quit my own reason', choices[0].text])
    assert.deepEqual(suggestions(text, text.length, false), [])
})

test('Stage suggests a chosen nickname only if it fits an account name', () => {
  assert.equal(signupName('River_1'), 'River_1')
  for (const nick of [
    undefined,
    'Ghost01a4fe29',
    'gHoStABCD1234',
    'A',
    '[Guest]',
    'x'.repeat(25),
  ]) {
    assert.equal(signupName(nick), '')
  }
})

test('only bare /clear clears the screen locally, including after completion', () => {
  const epic = { aliases: ['clear'], commands: [{ name: 'clear', description: 'Custom alias' }] }
  const [choice] = suggestions('/Cl', 3, false, epic)
  assert.equal(choice.name, '/clear')
  assert.match(choice.detail, /keep scrollback/)
  assert.equal(isClearCommand(completions('/cl', 3, [], epic)[0].text), true)
  assert.equal(isClearCommand('/ClEaR'), true)
  assert.deepEqual(suggestions('/cl', 3, true, epic), [])
  for (const text of ['//clear', '/clear -all', '/cleared', ' /clear', '/clear\n', '/clear\nline'])
    assert.equal(isClearCommand(text), false)
})

test('live EPIC5 aliases augment command search and tab completion only for their interpreter', () => {
  const epic = {
    aliases: ['song_id.2', 'next-song', 'echo'],
    commands: [{ name: 'song_id.2', description: 'Track details' }],
    loads: [],
    panels: [],
  }
  assert.equal(commandChoices(epic).filter(({ name }) => name === '/echo').length, 1)
  const [choice] = suggestions('/SoNg_i', 7, false, epic)
  assert.equal(choice.text, '/song_id.2 ')
  assert.equal(choice.detail, 'Track details')
  assert.deepEqual(completions('/next-', 6, [], epic), [{ text: '/next-song ', cursor: 11 }])
  assert.deepEqual(suggestions('/song_i', 7, true, epic), [])
  assert.deepEqual(completions('/next-', 6, []), [])
  assert.deepEqual(suggestions('/song_i', 7, false), [])
})

test('script highlighting preserves literal text, comments and line numbering', () => {
  const lines = [
    '# heading',
    'alias test {echo $N; echo "<tag>"}',
    '/* comment',
    'echo ignored',
    '*/',
    'echo C:\\Folder',
    '',
  ]
  const rows = highlight(lines, 0, lines.length)
  assert.deepEqual(
    rows.map((row) => row.tokens.map((token) => token.text).join('')),
    lines,
  )
  assert.equal(rows[0].tokens[0].kind, 'comment')
  const byKind = (kind) =>
    rows[1].tokens.filter((token) => token.kind === kind).map((token) => token.text)
  assert.deepEqual(byKind('command'), ['alias', 'echo', 'echo'])
  assert.deepEqual(byKind('variable'), ['$N'])
  assert.deepEqual(byKind('string'), ['"<tag>"'])
  assert.deepEqual(highlight(lines, 3, 1), [
    { number: 4, tokens: [{ text: 'echo ignored', kind: 'comment' }] },
  ])
})

test('the editor renders bounded spans for maximum length lines and long files', () => {
  const line = '{}'.repeat(65536)
  const [row] = highlight([line], 0, 22)
  assert.ok(row.tokens.length < 4100)
  assert.equal(row.tokens.map((token) => token.text).join(''), line)
  assert.equal(highlight(Array(131072).fill(''), 131070, 20).length, 2)
})
