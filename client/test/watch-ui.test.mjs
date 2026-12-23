import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  watchTitle,
  watchAddress,
  watchIssue,
  searchIssue,
  savedParams,
  watchId,
} from '../src/watch-ui.ts'

const search = { id: 8, name: 'Radio', query: 'from:bob on air', networkId: 'test' }
test('saved searches keep the network, filters and cursor separate', () => {
  assert.deepEqual(savedParams(search, 65), {
    mode: 'all',
    networkId: 'test',
    q: 'from:bob on air',
    before: '65',
  })
  assert.deepEqual(savedParams({ ...search, networkId: undefined }), {
    mode: 'all',
    q: 'from:bob on air',
  })
  assert.match(searchIssue({ ...search, name: ' RADIO ' }, [search]), /another name/)
  assert.equal(searchIssue(search, []), '')
})

test('avoid persisting private links and credentials in phrases, queries and labels', () => {
  for (const value of [
    'token=example-only',
    '/identify example',
    'https://example.org/uploads/example.txt',
    'https://example.org/shared/example.txt',
  ]) {
    assert.match(watchIssue({ kind: 'phrase', value }), /credentials/)
    for (const key of ['name', 'query'])
      assert.match(searchIssue({ ...search, [key]: value }, []), /credentials/)
  }
})

test('channel events require a network and channel, message watches can be global', () => {
  for (const kind of ['join', 'op', 'topic']) {
    const watch = { kind, networkId: 'test', target: '#radio', value: kind === 'join' ? 'bob' : '' }
    assert.equal(watchIssue(watch), '')
    assert.match(watchIssue({ ...watch, networkId: undefined }), /channel/)
    assert.match(watchIssue({ ...watch, target: 'bob' }), /channel/)
  }
  assert.equal(watchIssue({ kind: 'speaker', value: 'bob' }), '')
  assert.match(watchIssue({ kind: 'speaker', value: 'bad nick' }), /nickname/)
  assert.equal(watchIssue({ kind: 'phrase', value: 'studio cue' }), '')
  assert.equal(watchTitle({ kind: 'join', value: 'bob' }), 'bob appears')
  assert.equal(watchTitle({ kind: 'phrase', value: 'studio cue' }), '“studio cue”')
})

test('notification links accept positive integer IDs, never reopen a hidden conversation', () => {
  for (const id of ['1', 0, -1, Number.MAX_SAFE_INTEGER + 1, Infinity, null, 1.2])
    assert.equal(watchId(id), undefined)
  assert.equal(watchId(7), 7)
  const alert = { networkId: 'test', target: '#RADIO' }
  const owner = { id: 'test', chats: [{ target: '#radio' }] }
  assert.deepEqual(watchAddress([owner], alert), { networkId: 'test', target: '#radio' })
  assert.equal(watchAddress([owner], { ...alert, networkId: 'TEST' }), undefined)
  assert.equal(watchAddress([{ id: 'test', chats: [] }], alert), undefined)
})
