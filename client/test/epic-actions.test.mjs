import assert from 'node:assert/strict'
import { test } from 'node:test'
import { formArgument } from '../src/epic-actions.ts'
test('script forms constrain arguments and reject expansion or command syntax', () => {
  const text = { type: 'text' }
  for (const raw of [
    'a;b',
    '/cmd',
    'x$y',
    '{test}',
    'hi\r\nhello',
    'x'.repeat(121),
    '\u202etheme',
    'a|b',
  ])
    assert.equal(formArgument(text, raw), undefined)
  assert.equal(formArgument(text, '  frère  '), 'frère')
  assert.equal(formArgument({ type: 'number' }, '-1.5'), '-1.5')
  assert.equal(formArgument({ type: 'number' }, '1 2'), undefined)
  const choice = { type: 'choice', choices: ['blue', 'green'] }
  assert.equal(formArgument(choice, 'blue'), 'blue')
  assert.equal(formArgument(choice, 'other'), undefined)
})
