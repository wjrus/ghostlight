import assert from 'node:assert/strict'
import { test } from 'node:test'
import { legacyNamespace } from '../../compat.ts'

function storage(entries, full = false) {
  const data = new Map(entries)
  return {
    get length() {
      return data.size
    },
    key: (index) => [...data.keys()][index],
    getItem: (key) => data.get(key) ?? null,
    setItem(key, value) {
      if (full) throw new Error('Quota exceeded')
      data.set(key, value)
    },
    removeItem: (key) => data.delete(key),
  }
}

test('browser upgrades preserve scope, preview opt-outs and newer edits without touching other apps', async (t) => {
  const localStorage = storage([
    [legacyNamespace + '-images-only:test/#radio', '1'],
    [legacyNamespace + '-display', '{"imagePreviews":false}'],
    [legacyNamespace + '-swipe', 'all'],
    [legacyNamespace + '-unrelated', 'untouched'],
    ['ghostlight-swipe', 'off'],
  ])
  const sessionStorage = storage([[legacyNamespace + '-active-chat', 'test/#radio']])
  globalThis.window = { localStorage, sessionStorage }
  t.after(() => {
    delete globalThis.window
  })
  await import('../src/upgrade-storage.ts')
  assert.equal(localStorage.getItem(legacyNamespace + '-images-only:test/#radio'), '1')
  assert.equal(localStorage.getItem('ghostlight-display'), '{"imagePreviews":false}')
  assert.equal(localStorage.getItem('ghostlight-swipe'), 'off')
  assert.equal(localStorage.getItem(legacyNamespace + '-unrelated'), 'untouched')
  assert.equal(localStorage.length, 4)
  assert.equal(sessionStorage.getItem('ghostlight-active-chat'), 'test/#radio')
  assert.equal(sessionStorage.length, 1)
})

test('full or inaccessible storage does not block startup or discard existing settings', async (t) => {
  const key = legacyNamespace + '-shortcuts'
  const localStorage = storage([[key, '{}']], true)
  globalThis.window = {
    localStorage,
    get sessionStorage() {
      throw Error('Blocked')
    },
  }
  t.after(() => {
    delete globalThis.window
  })
  await import('../src/upgrade-storage.ts?blocked')
  assert.equal(localStorage.getItem(key), '{}')
})
