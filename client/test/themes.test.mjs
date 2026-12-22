import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  defaultLibrary,
  fonts,
  maxThemeFile,
  maxThemeName,
  maxThemes,
  parseLibrary,
  parseThemeDocument,
  presetNames,
  ranges,
  themeDocument,
} from '../../themes.ts'
import { presets } from '../src/themePresets.ts'
import {
  contrast,
  contrastChecks,
  copyTheme,
  goldenEye,
  resolveTheme,
  themeStyle,
} from '../src/theme.ts'

const midnight = presets[0]
function library() {
  const theme = copyTheme(midnight, defaultLibrary)
  return { revision: 5, selected: theme.id, themes: [theme] }
}

test('preset themes round trip as standalone files and pass core text contrast checks', () => {
  assert.deepEqual(parseLibrary(defaultLibrary), { revision: 0, selected: 'midnight', themes: [] })
  assert.equal(resolveTheme(defaultLibrary, false).name, 'Midnight')
  const system = { ...defaultLibrary, selected: 'system' }
  assert.equal(resolveTheme(system, true).name, 'Midnight')
  assert.equal(resolveTheme(system, false).name, 'Daylight')
  assert.ok(presets.length >= 8)
  assert.deepEqual(
    presets.map((theme) => theme.name),
    presetNames,
  )
  for (const theme of presets) {
    const content = JSON.stringify(themeDocument(theme), null, 2)
    assert.ok(Buffer.byteLength(content) < maxThemeFile)
    const parsed = parseThemeDocument(JSON.parse(content))
    assert.deepEqual(parsed, theme)
    assert.notEqual(parsed.colors, theme.colors)
    assert.notEqual(parsed.nicks, theme.nicks)
    assert.deepEqual(parseLibrary({ ...defaultLibrary, selected: theme.id }).themes, [])
    for (const { label, ratio } of contrastChecks(theme)) {
      assert.ok(ratio >= 4.5, theme.name + ' ' + label + ' ' + ratio)
    }
  }
  assert.equal(contrast('#000000', '#ffffff'), 21)
  assert.equal(contrast('#cccccc', '#cccccc'), 1)
})

test('GoldenEye imports as an editable theme, preserving existing names and artwork on copies', () => {
  const file = JSON.stringify(themeDocument(goldenEye), null, 2)
  assert.ok(Buffer.byteLength(file) < maxThemeFile)
  for (const { label, ratio } of contrastChecks(goldenEye)) {
    assert.ok(ratio >= 4.5, label + ' ' + ratio)
  }

  const draft = library()
  const existing = draft.themes[0]
  existing.name = 'GoldenEye'
  const imported = copyTheme(parseThemeDocument(JSON.parse(file)), draft)
  assert.equal(imported.name, 'GoldenEye copy')
  assert.match(imported.id, /^custom-goldeneye-/)
  assert.doesNotMatch(copyTheme(existing, draft).id, /^custom-goldeneye-/)
  imported.name = 'Watch'
  draft.themes.push(imported)
  const duplicate = copyTheme(imported, draft)
  assert.notEqual(duplicate.id, imported.id)
  assert.match(duplicate.id, /^custom-goldeneye-/)
  draft.themes.push(duplicate)
  draft.selected = duplicate.id
  assert.deepEqual(resolveTheme(parseLibrary(draft), false), duplicate)
})

test('copying and importing build independent, valid, uniquely named themes', () => {
  const draft = library()
  const first = draft.themes[0]
  assert.equal(first.name, 'Midnight copy')
  assert.equal(copyTheme(midnight, draft).name, 'Midnight copy 2')
  first.name = '🪐'.repeat(maxThemeName / 2)
  const second = copyTheme(first, draft)
  draft.themes.push(second)
  second.colors.chat = '#002233'
  second.nicks[7] = '#ffeebb'
  second.irc[9] = '#445566'
  second.layout.uiFont = 'serif'
  second.layout.rowPadding = 11
  draft.selected = second.id
  assert.deepEqual(parseLibrary(draft), draft)
  assert.equal(resolveTheme(draft, false), second)
  assert.notEqual(first.colors.chat, second.colors.chat)
  assert.notEqual(first.nicks[7], second.nicks[7])
  assert.notEqual(first.irc[9], second.irc[9])
  assert.notEqual(first.layout.uiFont, second.layout.uiFont)
  assert.notEqual(first.id, second.id)
  const style = themeStyle(second)
  assert.equal(style['--chat-bg'], '#002233')
  assert.equal(style['--nick-8'], '#ffeebb')
  assert.equal(style['--irc-9'], '#445566')
  assert.equal(style['--row-padding'], '11px')
  assert.match(style['--ui-font'], /Georgia/)
  assert.ok(!Object.values(style).includes(first.name))
  assert.ok(!Object.values(style).includes(second.name))
  for (const font of Object.keys(fonts)) {
    second.layout.chatFont = font
    assert.ok(themeStyle(second)['--chat-font'])
  }
})

test('reject unsupported documents, unknown keys, malformed IDs, colors, schemes and palettes', () => {
  const doc = themeDocument(midnight)
  for (const invalid of [
    null,
    [],
    false,
    2,
    {},
    JSON.stringify(doc),
    { ...doc, format: 'other' },
    { ...doc, version: 2 },
    { ...doc, styles: 'body{}' },
    { ...doc, theme: null },
  ]) {
    assert.throws(() => parseThemeDocument(invalid))
  }
  for (const change of [
    (theme) => {
      theme.id = 'custom-../midnight'
    },
    (theme) => {
      theme.id = 'custom-' + 'b'.repeat(49)
    },
    (theme) => {
      theme.scheme = 'system'
    },
    (theme) => {
      theme.css = 'body{}'
    },
    (theme) => {
      theme.colors['--arbitrary'] = '#aabbcc'
    },
    (theme) => {
      delete theme.colors.panel
    },
    (theme) => {
      theme.layout.uiFont = 'inherit'
    },
    (theme) => {
      theme.layout.chatFont = 'constructor'
    },
    (theme) => {
      theme.layout.messageLayout = '__proto__'
    },
    (theme) => {
      theme.layout.ircColors = 0
    },
    (theme) => {
      theme.layout.showTime = 'true'
    },
    (theme) => {
      theme.layout.radius = '5px'
    },
    (theme) => {
      theme.layout.constructor = 'x'
    },
    (theme) => {
      theme.nicks.pop()
    },
    (theme) => {
      theme.irc.push('#ffffff')
    },
    (theme) => {
      delete theme.irc[1]
    },
    (theme) => {
      theme.nicks[0] = 'red'
    },
    (theme) => {
      theme.irc[15] = 'url(https://example.org)'
    },
  ]) {
    const state = library()
    change(state.themes[0])
    assert.throws(() => parseLibrary(state))
    assert.throws(() => parseThemeDocument({ ...doc, theme: state.themes[0] }))
  }
  const unsafe = JSON.parse('{"__proto__":{"extra":"test"}}')
  assert.throws(() => parseLibrary({ ...library(), ...unsafe }))
  for (const value of [
    '#fff',
    '#ffffff00',
    '#11223z',
    'url(https://example.org)',
    '#fff; color:red',
    'var(--ink)',
    'transparent',
    null,
    {},
    [],
  ]) {
    const state = library()
    state.themes[0].colors.chat = value
    assert.throws(() => parseLibrary(state))
  }
})

test('reject malformed libraries and enforce all geometry limits', () => {
  for (const value of [NaN, -1, 0.5, Infinity, Number.MAX_SAFE_INTEGER, '1', {}, null])
    assert.throws(() => parseLibrary({ ...library(), revision: value }))
  assert.throws(() => parseLibrary({ ...library(), selected: 'custom-missing' }))
  assert.throws(() => parseLibrary({ ...defaultLibrary, themes: [midnight] }))
  const duplicate = library()
  const first = duplicate.themes[0]
  assert.throws(() => parseLibrary({ ...duplicate, themes: [first, { ...first, name: 'Other' }] }))
  assert.throws(() =>
    parseLibrary({
      ...duplicate,
      themes: [first, { ...first, id: 'custom-another', name: 'MIDNIGHT COPY' }],
    }),
  )
  for (const name of [
    '',
    ' ',
    ' Midnight',
    'System',
    'DAYLIGHT',
    'x'.repeat(maxThemeName + 1),
    'x\n',
    'x\u202e',
    '<b>',
    'https://example.org',
    1,
  ]) {
    const state = library()
    state.themes[0].name = name
    assert.throws(() => parseLibrary(state))
  }
  const full = library()
  for (let index = 1; index < maxThemes; index++) full.themes.push(copyTheme(midnight, full))
  assert.equal(parseLibrary(full).themes.length, maxThemes)
  full.themes.push(copyTheme(midnight, full))
  assert.throws(() => parseLibrary(full))
  for (const [key, [min, max]] of Object.entries(ranges)) {
    for (const value of [min - 1, max + 1, min + 0.5, NaN, '1']) {
      const state = library()
      state.themes[0].layout[key] = value
      assert.throws(() => parseLibrary(state))
    }
    for (const value of [min, max]) {
      const state = library()
      state.themes[0].layout[key] = value
      assert.deepEqual(parseLibrary(state), state)
    }
  }
})
