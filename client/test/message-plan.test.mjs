import { test } from 'node:test'
import assert from 'node:assert/strict'
import { containsSecret, messagePlan } from '../src/message-plan.ts'
import { bytesLeft, completions } from '../src/composer.ts'

test('review splits by actual UTF-8 limit and keeps graphemes together', () => {
  const first = 'a'.repeat(491)
  const tail = '👩‍💻'.repeat(85) + 'π'
  const plan = messagePlan('#chat', first + tail + '\r\n\nlast')
  assert.equal(plan.issue, '')
  assert.equal(plan.parts[0], first)
  assert.equal(plan.parts.join(''), first + tail + 'last')
  assert.ok(
    plan.parts.every(
      (line) =>
        bytesLeft('#chat', line) >= 0 &&
        line.isWellFormed() &&
        !line.startsWith('\u200d') &&
        !line.endsWith('\u200d'),
    ),
  )
})
test('multi-send rejects a slash command hidden at any boundary, excessive lines and CTCP', () => {
  for (const text of [
    'one\n /quit',
    '/echo ok',
    'A'.repeat(495) + '/quit',
    'hi\n'.repeat(13),
    'hi\x01',
    'hi\0',
    '\ud800',
  ]) {
    assert.deepEqual(messagePlan('#chat', text).parts, [])
  }
})
test('credential warnings are local and do not misclassify normal links', () => {
  for (const text of [
    'password = example',
    '/msg NickServ IDENTIFY example',
    'Bearer example',
    'API_KEY: fixture',
    'TOKEN=sample',
    '-----BEGIN ' + 'PRIVATE KEY-----',
  ])
    assert.ok(containsSecret(text))
  for (const text of ['this is my api design', 'https://example.org/', 'hello world'])
    assert.ok(!containsSecret(text))
})
test('nickname completion prefers recent participants without adding absent members', () => {
  const members = ['Alice', 'Alex', 'alexis'].map((nick) => ({ nick }))
  assert.deepEqual(
    completions('al', 2, members, undefined, ['ALEX', 'ali']).map((x) => x.text),
    ['Alex: ', 'Alice: ', 'alexis: '],
  )
})
