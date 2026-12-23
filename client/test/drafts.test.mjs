import assert from 'node:assert/strict'
import { test } from 'node:test'
import { completions, emptyDraft } from '../src/composer.ts'
import { discardContents, draftItems } from '../src/drafts.ts'
import { selectPicture } from '../src/gallery.ts'
import { recentSpeakers } from '../src/navigation.ts'

const targets = ['#Public', 'NickServ', '*']
const networks = ['North', 'South'].map((name) => ({
  id: name,
  name,
  chats: targets.map((target, i) => ({ target, kind: ['channel', 'query', 'server'][i] })),
}))
const draft = (text) => ({ ...emptyDraft(), text })

test('the drafts window only shows existing conversations with exact network and original chat casing', () => {
  const rows = draftItems(
    networks,
    new Map([
      ['North/#public', draft('hello 🌏\nsecond line')],
      ['North/removed', draft('removed')],
      ['South/#public', draft('other network')],
      ['South/nickserv', draft('service')],
      ['South/*', draft('console')],
    ]),
  )
  assert.deepEqual(
    rows.map((row) => [row.network, row.title, row.excerpt]),
    [
      ['North', '#Public', 'hello 🌏 second line'],
      ['South', '#Public', 'other network'],
      ['South', 'NickServ', 'Preview hidden'],
      ['South', 'Network console', 'Preview hidden'],
    ],
  )
  assert.deepEqual(rows[0].address, { networkId: 'North', target: '#Public' })
})

test('draft summaries conceal commands, links and credentials including unsent text and unselected captions', () => {
  const item = (d) => draftItems(networks, new Map([['North/#public', d]]))[0]
  for (const text of [
    '/me waves',
    'line\n/alias test',
    '\x02/whois bob',
    'token=example',
    'https://example.org/uploads/example.png',
    'https://example.org/shared/example.png',
    'pass\x02word=example',
  ]) {
    const row = item(draft(text))
    assert.equal(row.excerpt, 'Preview hidden')
    assert.equal(JSON.stringify(row).includes(text), false)
  }
  const d = { ...draft('cover'), unsent: '/join #other' }
  assert.equal(item(d).excerpt, 'Preview hidden')
  d.unsent = ''
  const image = { state: 'ready', blob: new Blob(['test']) }
  selectPicture(
    d,
    [
      { image, text: 'cover' },
      { image, text: 'token=example' },
    ],
    0,
  )
  assert.equal(item(d).images, 2)
  assert.equal(item(d).excerpt, 'Preview hidden')
  assert.ok(!JSON.stringify(item(d)).includes('token=example'))
})

test('discard protects sending and editing, clears every attachment and preserves sent history', () => {
  const d = { ...draft('unsent'), previous: ['already sent'], failure: 'failed', unsent: 'earlier' }
  const image = { state: 'ready', blob: new Blob(['test']) }
  selectPicture(
    d,
    [
      { image, text: 'caption', lifetime: 24 },
      { image, text: 'second' },
    ],
    0,
  )
  for (const field of ['busy', 'preparingImages', 'editingImage']) {
    d[field] = true
    assert.ok(draftItems(networks, new Map([['North/#public', d]]))[0].busy)
    assert.equal(discardContents(d), false)
    assert.equal(d.gallery.others.length, 1)
    d[field] = false
  }
  assert.equal(discardContents(d), true)
  assert.equal(draftItems(networks, new Map([['North/#public', d]])).length, 0)
  assert.deepEqual(d.previous, ['already sent'])
  assert.equal(d.failure, '')
  assert.equal(d.lifetime, undefined)
  assert.equal(d.gallery, undefined)
})

test('nick completion promotes active speakers and recently addressed members without inventing roster entries', () => {
  const msg = (nick, text, extra = {}) => ({ nick, text, kind: 'message', ...extra })
  const recent = recentSpeakers([
    msg('Bob', 'hello'),
    msg('bill', 'hey'),
    msg('Alice', 'BOB: thanks', { self: true }),
    msg('Buffy', 'quiet', { muted: true }),
    msg('Bonnie', 'joining', { kind: 'event' }),
    msg('Alice', 'hey @Bella!', { self: true }),
    msg('Ben', 'hello', { kind: 'action' }),
    msg('Alice', '/msg Buffy hello', { self: true }),
  ])
  assert.deepEqual(recent, ['Ben', 'Bella', 'BOB', 'bill'])
  const members = ['Buffy', 'Bill', 'Bob', 'Bonnie', 'bella'].map((nick) => ({ nick }))
  assert.deepEqual(
    completions('b', 1, members, undefined, recent).map((item) => item.text),
    ['bella: ', 'Bob: ', 'Bill: ', 'Buffy: ', 'Bonnie: '],
  )
  assert.equal(completions('@b', 2, members, undefined, recent)[0].text, '@bella ')
  assert.deepEqual(recentSpeakers([msg('Bill', 'latest')], recent), ['Bill', 'Ben', 'Bella', 'BOB'])
  assert.equal(
    recentSpeakers(Array.from({ length: 500 }, (_, i) => msg('user' + i, 'hi'))).length,
    32,
  )
})
