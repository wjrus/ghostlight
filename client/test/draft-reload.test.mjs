import assert from 'node:assert/strict'
import { test } from 'node:test'
import { legacyNamespace } from '../../compat.ts'
import { chatKey } from '../src/chat.ts'
import { emptyDraft } from '../src/composer.ts'
import {
  clearReloadDrafts,
  prepareReloadDrafts,
  restoreReloadDrafts,
  saveReloadDrafts,
} from '../src/draftReload.ts'

const storageKey = 'ghostlight-reload-drafts-v1'
const rooms = new Map(
  ['a', 'b'].map((networkId) => [
    chatKey({ networkId, target: '#RADIO' }),
    { target: '#Radio', kind: 'channel' },
  ]),
)

function tab(t) {
  const values = new Map([['ghostlight-active-chat', 'a/#radio']])
  const sessionStorage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  }
  const history = {
    state: { other: true },
    replaceState(next) {
      this.state = next
    },
  }
  for (const [name, value] of Object.entries({ sessionStorage, history })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { value, configurable: true })
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, name, previous)
      else delete globalThis[name]
    })
  }
  return values
}

test('reload consumes drafts once, only for the same open chat on the same network', (t) => {
  const values = tab(t)
  const before = new Map([
    [
      'a/#radio',
      {
        ...emptyDraft(),
        text: '☕',
        unsent: 'first attempt',
        failure: 'diagnostic',
        previous: ['older'],
      },
    ],
    ['b/#radio', { ...emptyDraft(), text: '/me waves' }],
    ['a/#closed', { ...emptyDraft(), text: 'gone' }],
    ['c/#radio', { ...emptyDraft(), text: 'removed network' }],
  ])
  const { data, complete } = prepareReloadDrafts(before)
  assert.ok(complete)
  assert.doesNotMatch(data, /older|diagnostic/)
  assert.equal(values.has(storageKey), false, 'Canceling leaves no text or keys behind')
  saveReloadDrafts(data)
  const after = new Map()
  restoreReloadDrafts(rooms, after)
  assert.equal(after.size, 2)
  const first = after.get('a/#radio')
  assert.equal(first.text, '☕')
  assert.equal(first.unsent, 'first attempt')
  assert.match(first.failure, /wasn’t sent/)
  assert.deepEqual(first.previous, [])
  assert.deepEqual(after.get('b/#radio'), { ...emptyDraft(), text: '/me waves' })
  assert.equal(values.has(storageKey), false)
  assert.equal(values.get('ghostlight-active-chat'), 'a/#radio')
  after.clear()
  restoreReloadDrafts(rooms, after)
  assert.equal(after.size, 0)
})

test('commands, service conversations, uploaded links and in-flight images require a warning', (t) => {
  tab(t)
  for (const [key, text, image] of [
    ['a/nickserv', 'private'],
    ['a/chanserv', 'private'],
    ['a/#radio', '/msg NickServ identify private'],
    ['a/#radio', '  /custom private'],
    ['a/#radio', 'IDENTIFY private'],
    ['a/#radio', 'https://example.org/uploads/private'],
    ['a/#radio', 'https://example.org/shared/private'],
    ['a/#radio', 'private', { state: 'preparing' }],
    ['a/#radio', 'x'.repeat(65537)],
  ]) {
    const draft = { ...emptyDraft(), text, image }
    const { complete, data } = prepareReloadDrafts(new Map([[key, draft]]))
    assert.equal(complete, false)
    assert.equal(data, '')
    assert.equal(draft.text, text)
  }
  const draft = { ...emptyDraft(), text: 'next line', busy: true }
  const { complete, data } = prepareReloadDrafts(new Map([['a/#radio', draft]]))
  assert.equal(complete, false)
  saveReloadDrafts(data)
  const after = new Map()
  restoreReloadDrafts(rooms, after)
  assert.deepEqual(after.get('a/#radio'), { ...emptyDraft(), text: 'next line' })
})

test('stale, malformed and unsafe records cannot replace drafts', (t) => {
  const values = tab(t)
  const record = { key: 'a/#radio', text: 'hello', unsent: '' }
  for (const data of [
    '{',
    'null',
    JSON.stringify({ time: Date.now() - 301000, records: [record] }),
    JSON.stringify({ time: Date.now() + 60000, records: [record] }),
    JSON.stringify({ time: { toString: 0 }, records: [record] }),
    JSON.stringify({
      time: Date.now(),
      records: [
        null,
        { ...record, text: 42 },
        { ...record, unsent: '/pass example' },
        { ...record, text: 'one\ntwo' },
      ],
    }),
  ]) {
    values.set(storageKey, data)
    const drafts = new Map()
    restoreReloadDrafts(rooms, drafts)
    assert.equal(drafts.size, 0)
    assert.equal(values.has(storageKey), false)
  }
  values.set(storageKey, JSON.stringify({ time: Date.now(), records: [record] }))
  const drafts = new Map([[record.key, emptyDraft()]])
  restoreReloadDrafts(rooms, drafts)
  assert.equal(drafts.get(record.key).text, '')
})

test('a missing image cannot silently turn its caption into a message', async (t) => {
  const values = tab(t)
  const record = {
    key: 'a/#radio',
    text: 'caption',
    unsent: '',
    image: { index: 0, key: 'corrupt' },
  }
  values.set(storageKey, JSON.stringify({ time: Date.now(), records: [record] }))
  const drafts = new Map()
  restoreReloadDrafts(rooms, drafts)
  const draft = drafts.get(record.key)
  assert.equal(draft.image.state, 'preparing')
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(draft.image, undefined)
  assert.equal(draft.unsent, 'caption')
  assert.equal(draft.text, '')
  assert.match(draft.failure, /restore this image/)
})

test('a storage failure keeps the original draft and cleanup preserves unrelated history', (t) => {
  const values = tab(t)
  const draft = { ...emptyDraft(), text: 'keep me' }
  history.state[storageKey] = [new Blob()]
  values.set(storageKey, 'old')
  clearReloadDrafts()
  assert.deepEqual(history.state, { other: true })
  assert.equal(values.has(storageKey), false)
  sessionStorage.setItem = () => {
    throw new Error('quota')
  }
  const result = prepareReloadDrafts(new Map([['a/#radio', draft]]))
  assert.deepEqual(result, { complete: false, data: '' })
  assert.equal(draft.text, 'keep me')
})

test('safe multiline drafts round-trip only when every line is eligible', (t) => {
  tab(t)
  for (const text of ['hello\nworld', 'first\n\nthird']) {
    const draft = { ...emptyDraft(), text }
    const result = prepareReloadDrafts(new Map([['a/#radio', draft]]))
    assert.ok(result.complete)
    saveReloadDrafts(result.data)
    const restored = new Map()
    restoreReloadDrafts(rooms, restored)
    assert.equal(restored.get('a/#radio').text, text)
  }
  for (const line of [
    '/quote raw',
    ' /identify sample',
    'credentials password=example',
    'https://chat.example.org/uploads/' + 'x'.repeat(32) + '.txt',
    'https://chat.example.org/shared/' + 'a'.repeat(32) + '/p/' + 'x'.repeat(32),
    '/me waves',
  ]) {
    const draft = { ...emptyDraft(), text: 'hello\n' + line }
    assert.deepEqual(prepareReloadDrafts(new Map([['a/#radio', draft]])), {
      complete: false,
      data: '',
    })
  }
})

test('malformed image groups cannot detach or duplicate captions', (t) => {
  const values = tab(t)
  const image = { index: 0, key: 'example' }
  for (const other of [
    { image, text: 'duplicate' },
    { image: { ...image, index: 9 }, text: 'too many' },
    { image: { ...image, index: 1 }, text: '/quit' },
  ]) {
    values.set(
      storageKey,
      JSON.stringify({
        time: Date.now(),
        records: [
          {
            key: 'a/#radio',
            text: 'safe',
            unsent: '',
            image,
            gallery: { index: 1, others: [other] },
          },
        ],
      }),
    )
    const drafts = new Map()
    restoreReloadDrafts(rooms, drafts)
    assert.equal(drafts.size, 0)
  }
})

test('sensitive drafts and attached images cannot cross a reload or be restored from an older snapshot', (t) => {
  const values = tab(t)
  const before = new Map([
    [
      'a/#radio',
      { ...emptyDraft(), private: true, text: 'Never recover this', image: { state: 'ready' } },
    ],
    ['b/#radio', { ...emptyDraft(), text: 'Ordinary draft' }],
  ])
  const prepared = prepareReloadDrafts(before)
  assert.equal(prepared.complete, false)
  saveReloadDrafts(prepared.data)
  assert.ok(values.get(storageKey).includes('Ordinary draft'))
  assert.ok(!values.get(storageKey).includes('Never recover this'))
  const current = new Map(rooms)
  current.set('b/#radio', { ...rooms.get('b/#radio'), history: { sensitive: true } })
  const restored = new Map()
  restoreReloadDrafts(current, restored)
  assert.equal(restored.size, 0)
  assert.equal(values.has(storageKey), false)
})

test('a reload across the rename consumes the older draft snapshot exactly once', (t) => {
  const values = tab(t)
  const key = legacyNamespace + '-reload-drafts-v1'
  const before = new Map([['a/#radio', { ...emptyDraft(), text: 'sound check' }]])
  values.set(key, prepareReloadDrafts(before).data)
  history.state[key] = []
  const after = new Map()
  restoreReloadDrafts(rooms, after)
  assert.equal(after.get('a/#radio').text, 'sound check')
  assert.equal(values.has(key), false)
  assert.deepEqual(history.state, { other: true })
})
