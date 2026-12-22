import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import { EpicMetadata } from '../server/epic-runtime.ts'

test('EPIC5 reports match the content actually loaded across concurrent saves', () => {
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

test('EPIC5 shortcuts are bounded, unique, and only attached to live alias names', () => {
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

test('inspection is bounded, case normalized and includes no hook patterns or values', () => {
  const runtime = new EpicMetadata({ saslPassword: 'PrivateKey', serverPassword: 'AccessCode' })
  assert.equal(runtime.snapshot().hooks, undefined)
  const hooks = {
    web: 'hooks',
    hooks: [
      { name: 'NOTICE', count: 2, pattern: 'private-pattern', body: 'private-body' },
      { name: '001', count: 1 },
      { name: 'ACCESSCODE', count: 1 },
      { name: 'INPUT', count: 0 },
      { name: 'PUBLIC', count: 1.1 },
      { name: 'bad name', count: 1 },
    ],
  }
  assert.ok(runtime.receive(hooks))
  assert.equal(runtime.receive(hooks), false)
  assert.deepEqual(runtime.snapshot().hooks, [
    { name: 'NOTICE', count: 2 },
    { name: '001', count: 1 },
  ])
  for (const web of ['settings', 'variables'] as const) {
    const row = {
      web,
      names: [
        'Foo',
        'FOO',
        'hidden.privatekey',
        'ACCESSCODE',
        'NOT VALID',
        { name: 'private', value: 'private-content' },
      ],
    }
    assert.ok(runtime.receive(row))
    assert.equal(runtime.receive(row), false)
    assert.equal(runtime.receive({ web, names: Array(257).fill('field') }), false)
    assert.deepEqual(runtime.snapshot()[web], ['FOO'])
  }
  assert.ok(!JSON.stringify(runtime.snapshot()).toLowerCase().includes('private'))
  const original = runtime.snapshot()
  runtime.receive({ web: 'hooks', hooks: [] })
  runtime.receive({ web: 'variables', names: [] })
  assert.equal(original.hooks?.length, 2)
  assert.deepEqual(original.variables, ['FOO'])
  assert.deepEqual(runtime.snapshot().hooks, [])
  assert.deepEqual(runtime.snapshot().variables, [])
})

test('button, context and form declarations are inert until their alias exists and expire on removal', () => {
  const runtime = new EpicMetadata({})
  const action = { web: 'action', name: 'pick', location: 'context', label: 'Choose track' }
  const form = {
    web: 'form',
    name: 'pick',
    type: 'choice',
    choices: 'vinyl|digital',
    label: 'Pick format',
  }
  runtime.receive(action)
  runtime.receive({ ...action, location: 'inline' })
  runtime.receive(form)
  assert.deepEqual(runtime.snapshot().actions, [])
  assert.deepEqual(runtime.snapshot().forms, [])
  runtime.receive({ web: 'aliases', names: ['PICK'] })
  runtime.receive({ web: 'status', tone: 'warn', text: 'Paused' })
  runtime.receive({ web: 'badge', text: 'NEW' })
  const snapshot = runtime.snapshot()
  assert.deepEqual(snapshot.status, { tone: 'warn', text: 'Paused' })
  assert.equal(snapshot.badge, 'NEW')
  assert.deepEqual(snapshot.actions, [
    { name: 'pick', location: 'context', label: 'Choose track' },
    { name: 'pick', location: 'inline', label: 'Choose track' },
  ])
  assert.deepEqual(snapshot.forms, [
    { name: 'pick', label: 'Pick format', type: 'choice', choices: ['vinyl', 'digital'] },
  ])
  snapshot.forms![0].choices!.push('extra')
  assert.equal(runtime.snapshot().forms![0].choices?.length, 2)
  runtime.receive({ web: 'aliases', names: [] })
  runtime.receive({ web: 'aliases', names: ['pick'] })
  assert.deepEqual(runtime.snapshot().forms, [])
  assert.deepEqual(runtime.snapshot().actions, [])
  runtime.receive({ web: 'form', type: 'number', label: 'Track', name: 'pick' })
  runtime.receive(action)
  runtime.receive({ web: 'clear' })
  const cleared = runtime.snapshot()
  assert.equal(cleared.status, undefined)
  assert.equal(cleared.badge, undefined)
  assert.deepEqual(cleared.actions, [])
  assert.deepEqual(cleared.forms, [])
  assert.deepEqual(cleared.aliases, ['pick'])
})

test('runtime extensions reject secrets, controls, scriptable names, invalid choices and oversized declarations', () => {
  const runtime = new EpicMetadata({ serverPassword: 'secret-code' })
  const action = { web: 'action', name: 'pick', location: 'inline', label: 'Pick' }
  const form = { web: 'form', name: 'pick', type: 'choice', label: 'Pick' }
  for (const label of ['', '\x01', '\r', '\u202e', 'SECRET-CODE', 'PASS private', '𐀀'.repeat(17)]) {
    assert.equal(runtime.receive({ ...action, label }), false)
    assert.equal(runtime.receive({ web: 'status', tone: 'ok', text: label }), false)
    assert.equal(runtime.receive({ ...form, type: 'text', label }), false)
  }
  for (const name of ['QUERY', '/quit', 'a;b', 'a b', 'x\n', 'SECRET-code']) {
    assert.equal(runtime.receive({ ...action, name }), false)
    assert.equal(runtime.receive({ ...form, name, type: 'number' }), false)
  }
  for (const choices of [
    'one',
    'a||b',
    'a|a',
    'a|/quit',
    'a|b;c',
    'a|$name',
    'secret-Code|b',
    'a|' + 'x'.repeat(33),
    'a|b|c|d|e|f|g|h|i',
  ]) {
    assert.equal(runtime.receive({ ...form, choices }), false)
  }
  assert.equal(runtime.receive({ ...form, type: 'text', choices: 'a|b' }), false)
  assert.equal(runtime.receive({ ...action, location: 'auto' }), false)
  assert.equal(runtime.receive({ web: 'status', tone: 'url', text: 'test' }), false)
  assert.equal(runtime.receive({ web: 'badge', text: 'a b' }), false)
  assert.equal(runtime.receive({ web: 'badge', text: 'x'.repeat(17) }), false)
  const names = Array.from({ length: 20 }, (_, i) => 'action' + i)
  runtime.receive({ web: 'aliases', names })
  for (const name of names) {
    runtime.receive({ ...action, name })
    runtime.receive({ ...form, name, type: 'text' })
  }
  assert.equal(runtime.snapshot().actions?.length, 16)
  assert.equal(runtime.snapshot().forms?.length, 8)
})
