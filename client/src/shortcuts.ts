import { switchActions } from './quick-switch.ts'

export const shortcutTargets = [
  ['switch', 'Switch chats'],
  ['previous', 'Previous chat'],
  ['next', 'Next chat'],
  ['previousUnread', 'Previous unread chat'],
  ['nextUnread', 'Next unread chat'],
  ...switchActions,
] as const

export type ShortcutTarget = (typeof shortcutTargets)[number][0]
export type Shortcuts = Partial<Record<ShortcutTarget, string>>
export const shortcutDefaults: Readonly<Shortcuts> = {
  switch: 'Mod+K',
  previous: 'Alt+ArrowUp',
  next: 'Alt+ArrowDown',
  previousUnread: 'Alt+Shift+ArrowUp',
  nextUnread: 'Alt+Shift+ArrowDown',
  catchup: 'Alt+Shift+U',
  search: 'Mod+Shift+F',
  themes: 'Alt+Shift+T',
}

// Keep editor commands, browser keys, AltGr and EPIC5's numbered actions
// outside the configurable set. Mod retains both existing Ctrl and ⌘ bindings.
export const shortcutChoices = [
  'Mod+K',
  'Mod+Shift+F',
  'Alt+ArrowUp',
  'Alt+ArrowDown',
  'Alt+Shift+ArrowUp',
  'Alt+Shift+ArrowDown',
  ...Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ', (letter) => 'Alt+Shift+' + letter),
]

export function shortcutLabel(chord?: string) {
  return (
    chord
      ?.replace('Mod', '⌘/Ctrl')
      .replace('ArrowUp', '↑')
      .replace('ArrowDown', '↓')
      .replaceAll('+', ' ') || ''
  )
}

export function shortcutHint(title: string, chord?: string) {
  return {
    title: chord ? title + ' (' + shortcutLabel(chord) + ')' : title,
    'aria-keyshortcuts': chord?.startsWith('Mod+')
      ? chord.replace('Mod', 'Control') + ' ' + chord.replace('Mod', 'Meta')
      : chord || undefined,
  }
}

export function validShortcuts(value: unknown): Shortcuts | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return
  const shortcuts: Shortcuts = {}
  const used = new Set<string>()
  for (const [name] of shortcutTargets) {
    const chord: unknown = Object.hasOwn(value, name)
      ? Reflect.get(value, name)
      : shortcutDefaults[name]
    if (chord === undefined || chord === '') continue
    if (typeof chord !== 'string' || !shortcutChoices.includes(chord) || used.has(chord)) return
    shortcuts[name] = chord
    used.add(chord)
  }
  return shortcuts
}

// Store overrides only, with an empty string to opt out of a default.
export function shortcutChanges(shortcuts: Shortcuts) {
  const changed: Shortcuts = {}
  for (const [name] of shortcutTargets) {
    if (shortcuts[name] !== shortcutDefaults[name]) changed[name] = shortcuts[name] ?? ''
  }
  return changed
}

export function shortcutFor(event: KeyboardEvent, shortcuts: Shortcuts) {
  if (
    event.defaultPrevented ||
    event.isComposing ||
    event.keyCode === 229 ||
    event.key === 'Process'
  )
    return
  if (Number(event.altKey) + Number(event.ctrlKey) + Number(event.metaKey) !== 1) return
  let chord = ''
  if (event.altKey) {
    if (/^Digit/.test(event.code)) return
    const key = event.code.match(/^Key([A-Z])$/)?.[1] ?? event.key
    chord = (event.shiftKey ? 'Alt+Shift+' : 'Alt+') + key
  } else if (event.shiftKey && event.code === 'KeyF') chord = 'Mod+Shift+F'
  else if (!event.shiftKey && event.key.toLowerCase() === 'k') chord = 'Mod+K'
  if (!chord) return
  return shortcutTargets.find(([name]) => shortcuts[name] === chord)?.[0]
}
