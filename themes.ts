import { legacyNamespace } from './compat.ts'

// Shared by the HTTP boundary and the editor. Theme files are data only.
// Every value that reaches a CSS property has a closed set or a finite range.
export const maxThemes = 24
export const maxThemeName = 40
export const maxThemeFile = 16 * 1024

export const fonts = {
  sans: 'IBM Plex Sans',
  mono: 'IBM Plex Mono',
  system: 'System sans',
  code: 'System mono',
  serif: 'Georgia / serif',
  classic: 'Verdana / sans',
  rounded: 'System rounded',
}
export const messageLayouts = { columns: 'Columns', stacked: 'Stacked', inline: 'Inline' }
export const ranges = {
  fontSize: [12, 24],
  lineHeight: [115, 220],
  rowPadding: [0, 12],
  listPadding: [2, 12],
  nickWidth: [72, 220],
  sidebarWidth: [200, 340],
  membersWidth: [170, 320],
  radius: [0, 18],
  nickWeight: [400, 700],
  timeSize: [10, 18],
} as const
export type Metric = keyof typeof ranges
export type Layout = Record<Metric, number> & {
  uiFont: keyof typeof fonts
  chatFont: keyof typeof fonts
  messageLayout: keyof typeof messageLayouts
  showTime: boolean
  striped: boolean
  ownColor: boolean
  ircColors: boolean
}

const colorKeys = [
  'chat',
  'sidebar',
  'members',
  'header',
  'panel',
  'field',
  'composer',
  'raised',
  'hover',
  'line',
  'edge',
  'selection',
  'selectedText',
  'text',
  'heading',
  'subtle',
  'muted',
  'link',
  'accent',
  'onAccent',
  'online',
  'offline',
  'warning',
  'danger',
  'badge',
  'onBadge',
  'mention',
  'mentionEdge',
  'timestamp',
  'action',
  'notice',
  'event',
  'output',
  'own',
] as const
export type ColorKey = (typeof colorKeys)[number]
export type ThemeColors = Record<ColorKey, string>
export interface Theme {
  id: string
  name: string
  scheme: 'light' | 'dark'
  colors: ThemeColors
  nicks: string[]
  irc: string[]
  layout: Layout
}
export interface ThemeLibrary {
  revision: number
  selected: string
  themes: Theme[]
}

export const defaultLibrary: ThemeLibrary = { revision: 0, selected: 'midnight', themes: [] }

function requireValid(valid: unknown, message: string): asserts valid {
  if (!valid) throw new Error(message)
}

function fields(value: unknown, keys: readonly string[]): Record<string, unknown> {
  requireValid(
    value &&
      typeof value === 'object' &&
      Object.getPrototypeOf(value) === Object.prototype &&
      Object.keys(value).length === keys.length &&
      keys.every((key) => Object.hasOwn(value, key)),
    'Unexpected or missing theme fields.',
  )
  return value as Record<string, unknown>
}

function color(value: unknown): string {
  requireValid(
    typeof value === 'string' && /^#[a-fA-F0-9]{6}$/.test(value),
    'Colors must use #RRGGBB.',
  )
  return value.toLowerCase()
}

function palette(value: unknown): string[] {
  requireValid(Array.isArray(value) && value.length === 16, 'Palettes need exactly 16 colors.')
  return Array.from(value, color)
}

function options(value: unknown): Layout {
  const flags = ['showTime', 'striped', 'ownColor', 'ircColors'] as const
  const choices = ['chatFont', 'uiFont', 'messageLayout'] as const
  const input = fields(value, [...Object.keys(ranges), ...flags, ...choices])
  const result = {} as Layout
  for (const key of Object.keys(ranges) as Metric[]) {
    const [min, max] = ranges[key]
    const number = input[key]
    requireValid(
      typeof number === 'number' && Number.isInteger(number) && number >= min && number <= max,
      `Invalid ${key} setting.`,
    )
    result[key] = number
  }
  for (const key of flags) {
    const flag = input[key]
    requireValid(typeof flag === 'boolean', `Invalid ${key} setting.`)
    result[key] = flag
  }
  for (const key of choices) {
    const choice = input[key]
    requireValid(
      typeof choice === 'string' &&
        Object.hasOwn(key === 'messageLayout' ? messageLayouts : fonts, choice),
      `Invalid ${key} setting.`,
    )
    if (key === 'messageLayout') result[key] = choice as Layout['messageLayout']
    else result[key] = choice as Layout['chatFont']
  }
  return result
}

// These names and IDs are part of persisted libraries. Keep the colors,
// fonts and layout of each preset in the frontend.
export const presetNames = [
  'Midnight',
  'Daylight',
  'Phosphor',
  'Amber',
  'Nebula',
  'Paper',
  'Tidal',
  'Contrast',
] as const
const presetIds = new Set(presetNames.map(nameKey))
export function nameKey(name: string): string {
  return name.trim().normalize('NFC').toLowerCase()
}

function parseTheme(value: unknown, allowPreset: boolean): Theme {
  const { id, name, scheme, colors, nicks, irc, layout } = fields(value, [
    'id',
    'name',
    'scheme',
    'colors',
    'nicks',
    'irc',
    'layout',
  ])
  requireValid(
    typeof id === 'string' &&
      (/^custom-[a-z0-9][a-z0-9-]{0,47}$/.test(id) || (allowPreset && presetIds.has(id))),
    'Invalid theme ID.',
  )
  requireValid(
    typeof name === 'string' &&
      name.length > 0 &&
      name.length <= maxThemeName &&
      name === name.trim() &&
      !/[<>\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(name) &&
      !name.includes('://'),
    'Use a short theme name without links, control characters or leading or trailing spaces.',
  )
  requireValid(scheme === 'dark' || scheme === 'light', 'Choose a light or dark color scheme.')
  const raw = fields(colors, colorKeys)
  const parsed = {} as ThemeColors
  for (const key of colorKeys) parsed[key] = color(raw[key])
  return {
    id,
    name,
    scheme,
    colors: parsed,
    layout: options(layout),
    nicks: palette(nicks),
    irc: palette(irc),
  }
}

export function parseLibrary(input: unknown): ThemeLibrary {
  const { revision, selected, themes } = fields(input, ['revision', 'selected', 'themes'])
  requireValid(
    typeof revision === 'number' &&
      Number.isSafeInteger(revision) &&
      revision >= 0 &&
      revision < Number.MAX_SAFE_INTEGER,
    'Invalid theme revision.',
  )
  requireValid(
    Array.isArray(themes) && themes.length <= maxThemes,
    `Keep up to ${maxThemes} custom themes.`,
  )
  const ids = new Set([...presetIds, 'system'])
  const names = new Set([...presetIds, 'system'])
  const parsed = Array.from(themes, (value: unknown) => {
    const theme = parseTheme(value, false)
    requireValid(!ids.has(theme.id), 'Duplicate theme ID.')
    requireValid(!names.has(nameKey(theme.name)), 'Give each theme a unique name.')
    ids.add(theme.id)
    names.add(nameKey(theme.name))
    return theme
  })
  requireValid(typeof selected === 'string' && ids.has(selected), 'Select a theme in this library.')
  return { revision, selected, themes: parsed }
}

export function themeDocument(theme: Theme) {
  return { format: 'ghostlight-theme', version: 1, theme: parseTheme(theme, true) }
}

export function parseThemeDocument(input: unknown): Theme {
  const { format, version, theme } = fields(input, ['format', 'version', 'theme'])
  requireValid(
    (format === 'ghostlight-theme' || format === legacyNamespace + '-web-theme') && version === 1,
    'This is not a supported Ghostlight theme file.',
  )
  return parseTheme(theme, true)
}
