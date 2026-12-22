import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { legacyNamespace } from '../compat.ts'
import { defaultLibrary, maxThemes, parseThemeDocument, themeDocument } from '../themes.ts'
import { presets } from '../client/src/themePresets.ts'
import { Store } from '../server/store.ts'
import { fixture, network } from './fixture.ts'

const custom = { ...presets[0], id: 'custom-field', name: 'Field test' }
const library = { revision: 0, selected: custom.id, themes: [custom] }

test('theme exports use Ghostlight names and accept earlier documents', () => {
  const current = themeDocument(custom)
  assert.equal(current.format, 'ghostlight-theme')
  const previous = { ...current, format: legacyNamespace + '-web-theme' }
  assert.deepEqual(parseThemeDocument(previous), custom)
  assert.throws(() => parseThemeDocument({ ...previous, version: 2 }))
})

test('theme changes survive a restart, share a revision and leave old data untouched', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ghostlight-themes-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'test.sqlite')
  const key = randomBytes(32)
  const store = new Store(file, key)
  store.saveNetwork('local', network)
  assert.deepEqual(store.themes(), defaultLibrary)
  assert.equal(store.sql.get`SELECT 1 FROM sqlite_schema WHERE name='theme_library'`, undefined)
  const second = new Store(file, key)
  const saved = store.saveThemes(library)
  assert.deepEqual(saved, { ...library, revision: 1 })
  assert.deepEqual(second.themes(), saved)
  assert.throws(() => second.saveThemes(defaultLibrary), /changed elsewhere/)
  second.close()
  store.close()
  assert.ok(!readFileSync(file).includes(custom.name))
  const reopened = new Store(file, key)
  t.after(() => reopened.close())
  assert.deepEqual(reopened.themes(), saved)
  assert.deepEqual(reopened.networks(), [{ id: 'local', config: network }])
  assert.equal(reopened.sql.get`PRAGMA user_version`?.user_version, 1)
  const reset = reopened.saveThemes({ ...defaultLibrary, revision: 1 })
  assert.deepEqual(reset, { ...defaultLibrary, revision: 2 })
  assert.equal(reopened.sql.get`PRAGMA quick_check`?.quick_check, 'ok')
})

test('theme routes validate the whole library and never overwrite newer edits', async (t) => {
  const app = await fixture()
  t.after(app.stop)
  const cookie = await app.login()
  const api = (input?: object) => app.http('themes', input, cookie)
  assert.deepEqual((await api()).json, defaultLibrary)
  for (const payload of [
    { ...library, selected: 'unknown' },
    { ...library, themes: [custom, custom] },
    { ...library, themes: [{ ...custom, name: '<span>Bad</span>' }] },
    {
      ...library,
      themes: [{ ...custom, colors: { ...custom.colors, chat: 'url(https://example.org)' } }],
    },
    { ...library, themes: [{ ...custom, layout: { ...custom.layout, fontSize: 1000 } }] },
    { ...library, themes: [{ ...custom, layout: { ...custom.layout, uiFont: 'constructor' } }] },
    { ...library, themes: [{ ...custom, nicks: ['#bad'] }] },
    { ...library, themes: [{ ...custom, irc: Array(16).fill('var(--bad)') }] },
    { ...library, revision: -1 },
    { ...library, css: '*{display:none}' },
  ])
    assert.equal((await api(payload)).status, 400)
  assert.equal((await api({ ...library, huge: 'x'.repeat(98_305) })).status, 413)
  const [first, second] = await Promise.all([api(library), api(library)])
  assert.deepEqual([first.status, second.status].sort(), [200, 409])
  assert.deepEqual((await api()).json, { ...library, revision: 1 })
  const snapshot = await app.http('state', undefined, cookie)
  assert.ok(!snapshot.raw.includes(custom.name))
  assert.match(snapshot.raw, /"themeRevision":1/)
  const full = {
    revision: 1,
    selected: 'system',
    themes: Array.from({ length: maxThemes }, (_, i) => ({
      ...custom,
      id: 'custom-' + i,
      name: 'My theme ' + i,
    })),
  }
  assert.equal((await api(full)).status, 200)
  assert.deepEqual((await api()).json, { ...full, revision: 2 })
})
