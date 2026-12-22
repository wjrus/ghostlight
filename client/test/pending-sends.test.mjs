import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pendingSends } from '../src/pendingSends.ts'

function echo(id, text, kind = 'message') {
  return { id, text, kind, self: true }
}

test('an early self echo replaces the pending line even with a slow HTTP response', async () => {
  const { start, lines, reconcile } = pendingSends('#coffee')
  const request = Promise.withResolvers()
  assert.ok(start('Hello!', 7, request.promise))
  assert.equal(lines.value[0].text, 'Hello!')
  reconcile([
    echo(7, 'Hello!'),
    { ...echo(8, 'Hello!'), self: false },
    echo(9, 'Hello!', 'action'),
    echo(10, 'Other message'),
  ])
  assert.equal(lines.value.length, 1)
  reconcile([echo(11, 'Hello!')])
  assert.equal(lines.value.length, 0)
  request.resolve()
  await request.promise
  assert.equal(lines.value.length, 0)
})

test('each repeated send consumes one new echo across batches and history refreshes', async () => {
  const { start, lines, reconcile } = pendingSends('Alice')
  start('Again', 1, Promise.resolve())
  await Promise.resolve()
  // A live event for the first send is queued when the second begins.
  start('Again', 2, Promise.resolve())
  const second = lines.value[1]
  assert.equal(lines.value.length, 2)
  reconcile([echo(2, 'Again')])
  assert.deepEqual(lines.value, [second])
  reconcile([echo(2, 'Again')])
  assert.deepEqual(lines.value, [second])
  reconcile([echo(2, 'Again'), echo(3, 'Again')])
  assert.equal(lines.value.length, 0)
})

test('only confirmed rows survive rejection, clear or a suppressed display hook', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { start, lines, clear, reconcile } = pendingSends('#coffee')
  const request = Promise.withResolvers()
  start('Wait', 0, request.promise)
  start('Rejected', 0, Promise.reject(new Error('Not connected')))
  await Promise.resolve()
  assert.deepEqual(
    lines.value.map((line) => line.text),
    ['Wait'],
  )
  t.mock.timers.tick(6000)
  assert.equal(lines.value.length, 1)
  request.resolve()
  await request.promise
  t.mock.timers.tick(6000)
  assert.equal(lines.value.length, 0)
  start('/me waves', 0, Promise.resolve())
  assert.equal(lines.value[0].kind, 'action')
  assert.equal(lines.value[0].text, 'waves')
  reconcile([echo(1, 'waves', 'action')])
  assert.equal(lines.value.length, 0)
  start('Leave this chat', 1, Promise.resolve())
  clear()
  await Promise.resolve()
  assert.equal(lines.value.length, 0)
})

test('command lines, service exchanges and likely secrets never appear optimistically', () => {
  for (const [target, input] of [
    ['*', 'hello'],
    ['NickServ', 'hello'],
    ['#coffee', '/join #elsewhere'],
    ['#coffee', '//me waves'],
    ['#coffee', '/msg Alice hello'],
    ['#coffee', '/me'],
    ['Alice', 'password=example'],
    ['Alice', 'hello\u202eworld'],
  ]) {
    const { start, lines } = pendingSends(target)
    assert.equal(start(input, 0, Promise.resolve()), false)
    assert.equal(lines.value.length, 0)
  }
})
