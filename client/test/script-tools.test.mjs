import test from 'node:test'
import assert from 'node:assert/strict'
import {
  outline,
  runtimeNames,
  commandIssue,
  inlineHelp,
  loadState,
  scriptContext,
} from '../src/script-tools.ts'

test('literal navigation retains line numbers and file revision without bodies or patterns', () => {
  const code = [
    '# alias example {ignored}',
    '/*',
    'alias example {ignored}',
    '*/',
    'alias greet { echo sample }',
    'assign TEST sample',
    'ON #^PUBLIC + "*" { echo sample }',
    '/set INSERT_MODE ON',
    'alias foo',
    'alias -greet',
    'alias $dynamic { echo sample }',
  ].join('\r\n')
  const script = { name: 'tools.epic', updatedAt: 13 }
  const found = outline(code, script)
  assert.deepEqual(
    found.map((item) => [item.line, item.kind, item.name]),
    [
      [5, 'Alias', 'greet'],
      [6, 'Variable', 'TEST'],
      [7, 'Hook', 'PUBLIC'],
      [8, 'Setting', 'INSERT_MODE'],
    ],
  )
  assert.equal(found[0].file, script.name)
  assert.equal(found[0].updatedAt, 13)
  assert.ok(!JSON.stringify(found).includes('sample'))
  assert.equal(inlineHelp('   //Echo hello').usage, 'echo text')
  assert.equal(inlineHelp('  # comment'), undefined)
})
test('live inspector supports older interpreters and shows no variable values', () => {
  const epic = { aliases: ['greet'], commands: [{ name: 'greet', description: 'Hello' }] }
  assert.deepEqual(runtimeNames(epic), [{ kind: 'Alias', name: 'greet', detail: 'Hello' }])
  const full = {
    ...epic,
    hooks: [{ name: 'PUBLIC', count: 2 }],
    variables: ['TEST'],
    settings: ['BEEP'],
  }
  assert.deepEqual(runtimeNames(full).slice(1), [
    { kind: 'Hook', name: 'PUBLIC', detail: '2 handlers' },
    { kind: 'Variable', name: 'TEST' },
    { kind: 'Setting', name: 'BEEP' },
  ])
})
test('one global load uses the active IRC connection or a live shared fallback', () => {
  const first = { id: 'a', status: 'online' }
  const active = { id: 'b', status: 'online' }
  const offline = { id: 'c', status: 'offline' }
  const staged = { id: 'd', status: 'online', individualEngine: true }
  assert.equal(scriptContext([first, active], active.id), active)
  assert.equal(scriptContext([offline, first], offline.id), first)
  assert.equal(scriptContext([staged, first]), first)
  assert.equal(scriptContext([staged, first], staged.id), staged)
  assert.equal(scriptContext([offline]), undefined)
  assert.equal(scriptContext([]), undefined)
  assert.equal(loadState(undefined, {}).label, 'Offline')
})
test('a saved revision and a reported load are independent', () => {
  const script = { name: 'tools.epic', updatedAt: 77 }
  const network = { status: 'online', epic: { loads: [] } }
  assert.equal(loadState(network, script).label, 'No load report')
  network.epic.loads.push({ ...script, errors: 1 })
  assert.equal(loadState(network, script).current, true)
  assert.equal(loadState(network, { ...script, updatedAt: 80 }).current, false)
  assert.equal(loadState({ ...network, status: 'offline' }, script).label, 'Offline')
})
test('the live console requires a single command with visible text and no known credentials', () => {
  for (const command of [
    'plain text',
    '/echo hi\r\n/quit',
    '/echo a\u202eb',
    '/oper example',
    '/msg NickServ IDENTIFY example-only',
    '/echo token=example',
    '/echo ' + '🪿'.repeat(1000),
    '//echo test',
  ])
    assert.ok(commandIssue(command))
  assert.equal(commandIssue('/echo hello 👋'), '')
  assert.equal(commandIssue('/alias ask { echo $* }'), '')
})
