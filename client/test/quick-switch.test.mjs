import assert from 'node:assert/strict'
import { test } from 'node:test'
import { moveSelection, pageSize, switchChoices, switchMatches } from '../src/quick-switch.ts'
import { canUse } from '../src/useStage.ts'

function chat(target, unread = 0, mentions = 0) {
  return {
    kind: target === '*' ? 'server' : target.startsWith('#') ? 'channel' : 'query',
    target,
    unread,
    mentions,
    get members() {
      throw new Error('The switcher should not read channel rosters.')
    },
  }
}

const options = {
  alerts: new Map([
    ['two/#coffee', 1],
    ['two/tess', 2],
  ]),
  networks: [
    {
      id: 'one',
      name: 'Radio Club',
      chats: [
        chat('*'),
        chat('#Now'),
        chat('#coffee-house', 3),
        chat('#coffee'),
        chat('Li'),
        chat('#club-coffee'),
      ],
    },
    {
      id: 'two',
      name: 'Other',
      chats: [chat('*'), chat('#coffee', 1, 1), chat('#main'), chat('Tess', 2)],
    },
  ],
  active: { networkId: 'one', target: '#now' },
  recent: ['one/#now', 'two/#main', 'one/li'],
  canSplit: false,
  epic: {
    aliases: ['station', 'station_id', 'my.custom-tool'],
    commands: [{ name: 'station', description: 'Studio playlist', shortcut: 'Alt+Shift+1' }],
  },
}

function search(text, unread = false, props = options) {
  return switchMatches(switchChoices(props).choices, text, unread)
}

test('switcher promotes the previous chat, then unread mentions while preserving chat identity', () => {
  const { choices, unread } = switchChoices(options)
  assert.equal(unread, 3)
  assert.equal(switchMatches(choices, '', false), choices)
  assert.deepEqual(
    choices.slice(0, 3).map((row) => row.key),
    ['two/#main', 'one/li', 'two/#coffee'],
  )
  assert.deepEqual(search('li')[0].address, { networkId: 'one', target: 'Li' })
  assert.equal(search('#NOW')[0].key, 'one/#now')
  assert.equal(search('radio club')[0].key, 'one/*')
  assert.equal(search('COFFEE   radio')[0].key, 'one/#coffee')
  assert.equal(search('other #COFFEE')[0].key, 'two/#coffee')
})

test('exact and prefix labels outrank substrings, descriptions and abbreviations', () => {
  assert.deepEqual(
    search('coffee')
      .slice(0, 4)
      .map((row) => row.display),
    ['#coffee', '#coffee', '#coffee-house', '#club-coffee'],
  )
  assert.equal(search('rdo #cfe')[0].key, 'one/#coffee')
  assert.equal(search(' /STTN ')[0].display, '/station')
  assert.equal(search('playlist')[0].display, '/station')
  assert.equal(search('/my.custom-tool')[0].display, '/my.custom-tool')
  assert.deepEqual(search('['), [])
  assert.deepEqual(search('missing '.repeat(100)), [])
})

test('filters expose tools and commands only where they can be used', () => {
  const tools = search('>')
  assert.ok(tools.length > 1 && tools.every((row) => row.kind === 'action'))
  assert.ok(!tools.some((row) => row.action === 'split'))
  assert.equal(search('>scripts')[0].action, 'scripts')
  assert.equal(search('>aliases')[0].action, 'scripts')
  assert.equal(search('>bookmarks')[0].action, 'catchup')
  assert.equal(search('>split', false, { ...options, canSplit: true })[0].action, 'split')
  assert.ok(search('/').every((row) => row.kind === 'command'))
  assert.equal(search('/')[0].display, '/station')
  assert.equal(search('/station')[0].detail, 'Studio playlist')
  assert.deepEqual(search('/', false, { ...options, active: undefined }), [])
  assert.deepEqual(search('/station', false, { ...options, epic: undefined }), [])
})

test('hosted scripts require a member account and a capable gateway', () => {
  const member = { account: 'alice', scripts: true }
  const choices = (hosted) =>
    new Set(switchChoices({ ...options, hosted }).choices.map((row) => row.key))
  for (const stage of [
    {},
    { scripts: true },
    { account: 'alice' },
    { ...member, scripts: false },
  ]) {
    const restricted = choices(stage)
    assert.ok(restricted.has('cmd:/whois'))
    for (const key of ['action:scripts', 'cmd:/alias', 'cmd:/load', 'cmd:/station'])
      assert.ok(!restricted.has(key), key)
  }
  const enabled = choices(member)
  for (const key of ['action:scripts', 'cmd:/alias', 'cmd:/load', 'cmd:/station'])
    assert.ok(enabled.has(key), key)
  for (const key of ['action:health', 'action:uploads', 'action:pastes']) {
    assert.ok(!enabled.has(key), key)
    assert.ok(choices().has(key), key)
  }
})

test('unread and split selection exclude commands and keep network boundaries', () => {
  assert.deepEqual(
    search('', true).map((row) => row.key),
    ['two/#coffee', 'two/tess', 'one/#coffee-house'],
  )
  const dismissed = search('other #coffee', false, { ...options, alerts: new Map() })[0]
  assert.equal(dismissed.alerts, 0)
  assert.equal(dismissed.unread, 1)
  assert.deepEqual(
    search('tess', true).map((row) => row.display),
    ['Tess'],
  )
  assert.deepEqual(search('now', true), [])
  const split = { ...options, split: true, active: { networkId: 'two', target: '#Coffee' } }
  const { choices, unread } = switchChoices(split)
  assert.equal(unread, 2)
  assert.ok(choices.every((row) => row.kind === 'chat'))
  assert.ok(!choices.some((row) => row.key === 'two/#coffee'))
  assert.equal(search('#coffee', false, split)[0].key, 'one/#coffee')
})

test('member tools require a signed-in account and each separate capability', () => {
  const features = { uploads: true, pastes: true, previews: true, push: true }
  const member = { account: 'alice', features, shareId: 'a'.repeat(32) }
  for (const feature of Object.keys(features)) {
    assert.ok(canUse(undefined, feature))
    assert.ok(canUse(member, feature))
    assert.ok(!canUse({ ...member, account: undefined }, feature))
    assert.ok(!canUse({ ...member, features: undefined }, feature))
    const hosted = { ...member, features: { ...features, [feature]: false } }
    assert.ok(!canUse(hosted, feature))
    const actions = switchChoices({ ...options, hosted }).choices.map((row) => row.action)
    assert.equal(actions.includes('uploads'), feature !== 'uploads')
    assert.equal(actions.includes('pastes'), feature !== 'pastes')
    assert.ok(!actions.includes('health'))
  }
  for (const shareId of [undefined, '', '../', 'B'.repeat(32), 'a'.repeat(31)]) {
    const hosted = { ...member, shareId }
    assert.ok(!canUse(hosted, 'uploads'))
    assert.ok(!canUse(hosted, 'pastes'))
    assert.ok(canUse(hosted, 'previews'))
    assert.ok(canUse(hosted, 'push'))
  }
})

test('a large list stays searchable across pages and keyboard navigation wraps at the ends', () => {
  const large = {
    ...options,
    networks: Array.from({ length: 12 }, (_, n) => ({
      id: 'net' + n,
      name: 'Studio ' + n,
      chats: Array.from({ length: 256 }, (_, i) => chat('#channel' + i)),
    })),
  }
  const rows = search('', false, large)
  assert.ok(rows.length > 3000)
  assert.ok(pageSize <= 50)
  assert.equal(search('Studio 11 #channel255', false, large)[0].key, 'net11/#channel255')
  assert.equal(moveSelection('ArrowUp', 0, rows.length), rows.length - 1)
  assert.equal(moveSelection('ArrowDown', rows.length - 1, rows.length), 0)
  assert.equal(moveSelection('PageDown', 3, rows.length), pageSize + 3)
  assert.equal(moveSelection('PageDown', rows.length - 3, rows.length), rows.length - 1)
  assert.equal(moveSelection('PageUp', 3, rows.length), 0)
  assert.equal(moveSelection('Home', 50, rows.length), 0)
  assert.equal(moveSelection('End', 0, rows.length), rows.length - 1)
  assert.equal(moveSelection('ArrowUp', 0, 0), 0)
})
