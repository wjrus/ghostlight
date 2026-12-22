import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  shortcutChanges,
  shortcutChoices,
  shortcutDefaults,
  shortcutFor,
  shortcutHint,
  shortcutTargets,
  validShortcuts,
} from '../src/shortcuts.ts'
import { canRunAction, switchActions } from '../src/quick-switch.ts'

const key = (code, options = {}) => ({
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  metaKey: false,
  key: code.replace(/^Key/, '').toLowerCase(),
  code,
  ...options,
})
const alt = { altKey: true, shiftKey: true }

test('every palette action can be assigned while the default workspace commands stay the same', () => {
  const names = new Set(shortcutTargets.map(([name]) => name))
  assert.equal(names.size, shortcutTargets.length)
  for (const [name] of switchActions) assert.ok(names.has(name))
  const defaults = validShortcuts({})
  assert.deepEqual(defaults, shortcutDefaults)
  for (const modifier of [{ ctrlKey: true }, { metaKey: true }]) {
    assert.equal(shortcutFor(key('KeyK', modifier), defaults), 'switch')
    assert.equal(shortcutFor(key('KeyF', { ...modifier, shiftKey: true }), defaults), 'search')
  }
  for (const [code, name, shiftKey] of [
    ['KeyT', 'themes', true],
    ['KeyU', 'catchup', true],
    ['ArrowUp', 'previous', false],
    ['ArrowDown', 'next', false],
    ['ArrowUp', 'previousUnread', true],
    ['ArrowDown', 'nextUnread', true],
  ])
    assert.equal(shortcutFor(key(code, { altKey: true, shiftKey, key: code }), defaults), name)
  assert.equal(canRunAction('focus', false, true), false)
  assert.equal(canRunAction('room', false, false), false)
  assert.equal(canRunAction('split', true, false), false)
  assert.equal(canRunAction('layouts', false, false), true)
})

test('disable, swap and reassign remain unambiguous after storing only local overrides', () => {
  const changes = {
    themes: '',
    switch: 'Alt+Shift+U',
    catchup: 'Mod+K',
    drafts: 'Alt+Shift+T',
    focus: 'Alt+Shift+J',
  }
  const custom = validShortcuts({ ...changes, unknown: 'private draft text' })
  assert.deepEqual(shortcutChanges(custom), changes)
  assert.deepEqual(validShortcuts(shortcutChanges(custom)), custom)
  assert.equal(shortcutFor(key('KeyJ', alt), custom), 'focus')
  assert.equal(shortcutFor(key('KeyT', alt), custom), 'drafts')
  assert.equal(shortcutFor(key('KeyU', alt), custom), 'switch')
  assert.equal(shortcutFor(key('KeyK', { ctrlKey: true }), custom), 'catchup')
  assert.equal(shortcutFor(key('KeyU', alt), validShortcuts({ catchup: '' })), undefined)
  assert.equal(validShortcuts({ switch: 'Alt+Shift+U' }), undefined)
  assert.equal(validShortcuts({ scripts: 'Alt+Shift+L', layouts: 'Alt+Shift+L' }), undefined)
  assert.deepEqual(shortcutChanges(shortcutDefaults), {})
})

test('invalid storage, editing keys, unmodified keys and EPIC5 commands stay unavailable', () => {
  for (const value of [null, false, 1, 'Alt+Shift+Q', [], { scripts: ['Alt+Shift+Q'] }])
    assert.equal(validShortcuts(value), undefined)
  for (const chord of [
    'Alt+Shift+1',
    'Alt+Shift+9',
    'Alt+U',
    'Shift+X',
    'Q',
    'Escape',
    'Tab',
    'Control+B',
    'Mod+U',
    'Mod+S',
    'Mod+R',
    'Mod+V',
    'Alt+ArrowLeft',
    'Ctrl+Alt+W',
    'Meta+Shift+Q',
  ]) {
    assert.ok(!shortcutChoices.includes(chord))
    assert.equal(validShortcuts({ drafts: chord }), undefined)
  }
  for (const options of [
    {},
    { altKey: true },
    { shiftKey: true },
    { ...alt, ctrlKey: true },
    { ...alt, metaKey: true },
    { ...alt, keyCode: 229 },
    { ...alt, defaultPrevented: true },
    { ...alt, isComposing: true },
    { ...alt, key: 'Process' },
  ]) {
    assert.equal(shortcutFor(key('KeyU', options), shortcutDefaults), undefined)
  }
  assert.equal(shortcutFor(key('Digit2', alt), shortcutDefaults), undefined)
  assert.equal(
    shortcutFor(key('KeyK', { ctrlKey: true, metaKey: true }), shortcutDefaults),
    undefined,
  )
  assert.equal(
    shortcutFor(key('KeyK', { ctrlKey: true, shiftKey: true }), shortcutDefaults),
    undefined,
  )
})

test('tooltips and accessible shortcuts reflect the assigned modifier or absence of a binding', () => {
  assert.deepEqual(shortcutHint('Switch chats', 'Mod+K'), {
    title: 'Switch chats (⌘/Ctrl K)',
    'aria-keyshortcuts': 'Control+K Meta+K',
  })
  assert.equal(
    shortcutHint('Search', 'Mod+Shift+F')['aria-keyshortcuts'],
    'Control+Shift+F Meta+Shift+F',
  )
  assert.equal(shortcutHint('Previous', 'Alt+ArrowUp').title, 'Previous (Alt ↑)')
  assert.deepEqual(shortcutHint('Themes'), { title: 'Themes', 'aria-keyshortcuts': undefined })
})
