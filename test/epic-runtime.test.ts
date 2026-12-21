import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import { EpicMetadata } from '../server/epic-runtime.ts'

test('EPIC reports match the content actually loaded across concurrent saves', () => {
  const runtime = new EpicMetadata({})
  const script = {
    name: 'sample.epic',
    content: 'alias broken {echo private',
    autoload: false,
    updatedAt: 400,
  }
  runtime.put(script)
  runtime.put({ ...script, content: 'alias ok {echo corrected}', updatedAt: 401 })
  const event = {
    web: 'load',
    name: script.name,
    errors: 1,
    line: 1,
    digest: createHash('sha256').update(script.content).digest('hex'),
    path: '/tmp/private/sample.epic',
    error: 'private detail',
  }
  assert.equal(runtime.receive({ ...event, line: -1 }), false)
  assert.equal(runtime.receive({ ...event, line: 1000000 }), false)
  assert.equal(runtime.receive({ ...event, errors: NaN }), false)
  assert.equal(runtime.receive({ ...event, digest: 'unknown' }), false)
  assert.equal(runtime.receive({ ...event, issue: 'private diagnostic' }), true)
  const [load] = runtime.snapshot().loads
  assert.ok(load.reportedAt > 0)
  assert.deepEqual(load, {
    name: script.name,
    updatedAt: 400,
    reportedAt: load.reportedAt,
    errors: 1,
    line: 1,
  })
  assert.ok(!JSON.stringify(runtime.snapshot()).includes('private'))
  assert.equal(runtime.remove(script.name), true)
  assert.equal(runtime.receive(event), false)
  assert.deepEqual(runtime.snapshot().loads, [])
})

test('EPIC shortcuts are bounded, unique, and only attached to live alias names', () => {
  const runtime = new EpicMetadata({})
  const command = { web: 'command', name: 'Start', key: '1', description: 'Begin' }
  runtime.receive(command)
  assert.deepEqual(runtime.snapshot().commands, [])
  runtime.receive({
    web: 'aliases',
    names: ['START', 'start', 'Stop', 'a-b.c_1', 'not a command', '/quit', '1x', 'x'.repeat(65)],
  })
  const original = runtime.snapshot()
  assert.deepEqual(original.aliases, ['start', 'stop', 'a-b.c_1'])
  assert.deepEqual(original.commands, [
    { name: 'start', description: 'Begin', shortcut: 'Alt+Shift+1' },
  ])
  runtime.receive({ ...command, name: 'Stop', description: 'End' })
  assert.equal(original.commands[0].shortcut, 'Alt+Shift+1')
  assert.deepEqual(runtime.snapshot().commands, [
    { name: 'start', description: 'Begin' },
    { name: 'stop', description: 'End', shortcut: 'Alt+Shift+1' },
  ])
  runtime.receive({ web: 'aliases', names: ['stop'] })
  runtime.receive({ web: 'aliases', names: ['start', 'stop'] })
  assert.deepEqual(
    runtime.snapshot().commands.map((item) => item.name),
    ['stop'],
  )
  runtime.receive({ web: 'aliases', names: ['stop'] })
  runtime.receive({ ...command, name: 'stop', key: '-', description: 'End' })
  assert.deepEqual(runtime.snapshot().commands, [{ name: 'stop', description: 'End' }])
  runtime.receive({ web: 'clear' })
  assert.deepEqual(runtime.snapshot().commands, [])
  assert.deepEqual(runtime.snapshot().aliases, ['stop'])
})

test('untrusted metadata only exposes bounded plain text without control or service credentials', () => {
  const runtime = new EpicMetadata({ serverPassword: 'test-pass', saslPassword: 'test-auth' })
  const command = { web: 'command', name: 'a', key: '1', description: 'OK' }
  const panel = { web: 'panel', title: 'Status', value: 'All good' }
  for (const value of [
    'test-pass',
    'secret test-auth here',
    'PASS secret',
    '/msg NickServ identify secret',
    'x\nline',
    'x\u202e',
    '\x02bold',
    'x'.repeat(257),
  ]) {
    assert.equal(runtime.receive({ ...command, description: value }), false, value)
    assert.equal(runtime.receive({ ...panel, value }), false, value)
  }
  for (const key of ['Alt+Shift+9', 'Ctrl+Q', '0', '', undefined])
    assert.equal(runtime.receive({ ...command, key }), false)
  assert.equal(runtime.receive({ web: 'aliases', names: Array(513).fill('a') }), false)
  assert.equal(runtime.receive({ web: 'html', value: 'not supported' }), false)
  assert.equal(runtime.receive({ ...panel, title: 'PASS' }), false)
  for (let index = 0; index < 13; index++) runtime.receive({ ...panel, title: String(index) })
  assert.equal(runtime.snapshot().panels.length, 12)
  runtime.receive({ ...panel, title: '0', value: 'Updated', script: 'private' })
  assert.deepEqual(runtime.snapshot().panels[0], { title: '0', value: 'Updated' })
  runtime.receive({ web: 'clear' })
  assert.deepEqual(runtime.snapshot().panels, [])
})
