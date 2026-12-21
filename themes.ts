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

const layout: Layout = {
  uiFont: 'sans',
  chatFont: 'sans',
  messageLayout: 'columns',
  fontSize: 15,
  lineHeight: 156,
  rowPadding: 3,
  listPadding: 6,
  nickWidth: 124,
  sidebarWidth: 248,
  membersWidth: 216,
  radius: 8,
  nickWeight: 550,
  timeSize: 12,
  showTime: true,
  striped: false,
  ownColor: false,
  ircColors: true,
}

const midnight = {
  chat: '#151921',
  sidebar: '#10131a',
  members: '#12161e',
  header: '#151921',
  panel: '#1a202a',
  field: '#121720',
  composer: '#202732',
  raised: '#202732',
  hover: '#252e3b',
  line: '#2b3341',
  edge: '#3a4659',
  selection: '#1c3937',
  selectedText: '#62edc8',
  text: '#dce0e9',
  heading: '#f6f8fd',
  subtle: '#abb4c6',
  muted: '#919db1',
  link: '#88c8ff',
  accent: '#62edc8',
  onAccent: '#0b3029',
  online: '#54dcb6',
  offline: '#68758c',
  warning: '#ffce89',
  danger: '#ff8e91',
  badge: '#354151',
  onBadge: '#f6f8fd',
  mention: '#1b3333',
  mentionEdge: '#62edc8',
  timestamp: '#919db1',
  action: '#abb4c6',
  notice: '#abb4c6',
  event: '#abb4c6',
  output: '#abb4c6',
  own: '#62edc8',
}
export type ThemeColors = typeof midnight
export type ColorKey = keyof ThemeColors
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

const darkNicks =
  '#80c9ff #ffc080 #b7e184 #ff9ac2 #ff9688 #a7adff #8edeaa #78dcf0 #f2a4ea #6be1be #f6d585 #c5a1ff #8caffb #faa0a9 #fcaa7f #8edfd9'
const lightNicks =
  '#124a99 #974e0d #326715 #ab1f61 #ae2b24 #5439a5 #076131 #00647c #922487 #006044 #714d00 #692498 #2f509e #a61f4a #9f3310 #005a5b'
const ircColors =
  '#ffffff #000000 #001f3f #2ecc40 #ff4136 #85144b #b10dc9 #ff851b #ffdc00 #01ff70 #39cccc #7fdbff #0074d9 #f012be #aaaaaa #dddddd'

type Palette = Pick<
  ThemeColors,
  | 'chat'
  | 'sidebar'
  | 'panel'
  | 'raised'
  | 'hover'
  | 'line'
  | 'edge'
  | 'selection'
  | 'text'
  | 'heading'
  | 'subtle'
  | 'muted'
  | 'link'
  | 'accent'
  | 'onAccent'
  | 'online'
  | 'warning'
  | 'danger'
> &
  Partial<ThemeColors>

function preset(
  name: string,
  scheme: Theme['scheme'],
  palette: Palette,
  options: Partial<Layout> = {},
  nicks = scheme === 'dark' ? darkNicks : lightNicks,
): Theme {
  const colors: ThemeColors = {
    members: palette.sidebar,
    header: palette.chat,
    field: palette.chat,
    composer: palette.raised,
    selectedText: palette.accent,
    offline: palette.muted,
    badge: palette.edge,
    onBadge: palette.heading,
    mention: palette.selection,
    mentionEdge: palette.accent,
    timestamp: palette.muted,
    action: palette.subtle,
    notice: palette.subtle,
    event: palette.subtle,
    output: palette.subtle,
    own: palette.accent,
    ...palette,
  }
  return {
    id: name.toLowerCase(),
    name,
    scheme,
    colors,
    layout: { ...layout, ...options },
    nicks: nicks.split(' '),
    irc: ircColors.split(' '),
  }
}

const terminal = {
  chatFont: 'mono',
  fontSize: 14,
  rowPadding: 1,
  listPadding: 4,
  lineHeight: 145,
  radius: 0,
  messageLayout: 'inline',
  ownColor: true,
} as const
export const presets: Theme[] = [
  preset('Midnight', 'dark', midnight),
  preset('Daylight', 'light', {
    chat: '#ffffff',
    sidebar: '#edf2fa',
    members: '#f6f8fc',
    panel: '#f4f7fc',
    raised: '#e9eff8',
    hover: '#dfe9f7',
    line: '#d4dfef',
    edge: '#9baeca',
    selection: '#d6e6ff',
    text: '#23314a',
    heading: '#101d35',
    subtle: '#435672',
    muted: '#536581',
    link: '#004faf',
    accent: '#094eb6',
    onAccent: '#ffffff',
    online: '#097950',
    warning: '#965100',
    danger: '#ba1e47',
    badge: '#cedaee',
  }),
  preset(
    'Phosphor',
    'dark',
    {
      chat: '#050f0a',
      sidebar: '#020805',
      panel: '#0b1a11',
      raised: '#0e2116',
      hover: '#142e1d',
      line: '#1a3826',
      edge: '#30513a',
      selection: '#153923',
      text: '#a5f6b1',
      heading: '#dcffe3',
      subtle: '#81c493',
      muted: '#71b081',
      link: '#62f4e1',
      accent: '#66ff87',
      onAccent: '#042a11',
      online: '#86ff4a',
      warning: '#f1e776',
      danger: '#ff9384',
    },
    { ...terminal, uiFont: 'code' },
    '#81fa96 #c0f688 #87feaf #b2eb85 #87f0b7 #acffe8 #78efb8 #84ffe2 #adf688 #64f7af #b0ff9b #80ffb6 #8bfcce #d2ff96 #93f8ab #6efbcb',
  ),
  preset(
    'Amber',
    'dark',
    {
      chat: '#191108',
      sidebar: '#100a04',
      panel: '#22180e',
      raised: '#2d2011',
      hover: '#352715',
      line: '#42321b',
      edge: '#634726',
      selection: '#493016',
      text: '#ffdb95',
      heading: '#fff1d4',
      subtle: '#e0b478',
      muted: '#c79760',
      link: '#ffe8ad',
      accent: '#ffb64a',
      onAccent: '#301600',
      online: '#d3ec74',
      warning: '#ffd269',
      danger: '#ff8f78',
    },
    { ...terminal, messageLayout: 'columns', striped: true },
    '#f8c98c #ffb582 #fee6a6 #f09570 #f8d89f #fff8cc #ffcf7b #ffc2a1 #fbaa82 #ffe990 #ffc869 #f4e2ab #efb25d #ffb193 #ffdb8a #ffe5bf',
  ),
  preset(
    'Nebula',
    'dark',
    {
      chat: '#201c32',
      sidebar: '#141226',
      members: '#1b172d',
      panel: '#28223c',
      raised: '#302945',
      hover: '#3a3253',
      line: '#413757',
      edge: '#584a72',
      selection: '#403052',
      text: '#ece4f8',
      heading: '#fff5ff',
      subtle: '#c7b9de',
      muted: '#afa1c9',
      link: '#9bd4ff',
      accent: '#eba0ff',
      onAccent: '#2f0e39',
      online: '#71f6c6',
      warning: '#ffcb90',
      danger: '#ff95ae',
      own: '#fcb7db',
    },
    { radius: 14, rowPadding: 5, chatFont: 'system', messageLayout: 'stacked' },
  ),
  preset(
    'Paper',
    'light',
    {
      chat: '#fffbef',
      sidebar: '#ede7d8',
      members: '#f6f0e1',
      panel: '#f9f3e4',
      raised: '#f1ead9',
      hover: '#e7dfca',
      line: '#d9cfb7',
      edge: '#ab9f82',
      selection: '#efdfc5',
      text: '#392e26',
      heading: '#231c12',
      subtle: '#5d5342',
      muted: '#6f624f',
      link: '#105972',
      accent: '#853920',
      onAccent: '#fff8ed',
      online: '#246743',
      warning: '#8a4c0e',
      danger: '#ac2031',
      badge: '#d7c9af',
    },
    { chatFont: 'serif', fontSize: 17, lineHeight: 160, radius: 4, rowPadding: 4 },
  ),
  preset(
    'Tidal',
    'dark',
    {
      chat: '#0a2231',
      sidebar: '#061a27',
      panel: '#0e2a3b',
      raised: '#103447',
      hover: '#154155',
      line: '#1c4152',
      edge: '#28536a',
      selection: '#123e4e',
      text: '#d8f0fa',
      heading: '#edfcff',
      subtle: '#aacadd',
      muted: '#89abbf',
      link: '#aacaff',
      accent: '#61e7fb',
      onAccent: '#012d39',
      online: '#5be4ac',
      warning: '#ffda85',
      danger: '#ff9a9a',
    },
    { uiFont: 'system', chatFont: 'system', radius: 12, fontSize: 16 },
  ),
  preset(
    'Contrast',
    'dark',
    {
      chat: '#000000',
      sidebar: '#000000',
      panel: '#0c0c0c',
      raised: '#141414',
      hover: '#232323',
      line: '#787878',
      edge: '#a7a7a7',
      selection: '#272727',
      text: '#ffffff',
      heading: '#ffffff',
      subtle: '#eeeeee',
      muted: '#d7d7d7',
      link: '#81efff',
      accent: '#ffef4c',
      onAccent: '#000000',
      online: '#84ff88',
      warning: '#ffcb72',
      danger: '#ff9191',
      badge: '#ffffff',
      onBadge: '#000000',
    },
    { fontSize: 18, timeSize: 14, nickWeight: 700, rowPadding: 5, radius: 2, ircColors: false },
  ),
]
export const defaultLibrary: ThemeLibrary = { revision: 0, selected: 'midnight', themes: [] }

function requireValid(valid: unknown, message: string): asserts valid {
  if (!valid) throw new Error(message)
}

function fields(value: unknown, keys: string[]): Record<string, unknown> {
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
  const input = fields(value, Object.keys(layout))
  const result = { ...layout }
  for (const key of Object.keys(ranges) as Metric[]) {
    const [min, max] = ranges[key]
    const number = input[key]
    requireValid(
      typeof number === 'number' && Number.isInteger(number) && number >= min && number <= max,
      `Invalid ${key} setting.`,
    )
    result[key] = number
  }
  for (const key of ['showTime', 'striped', 'ownColor', 'ircColors'] as const) {
    const flag = input[key]
    requireValid(typeof flag === 'boolean', `Invalid ${key} setting.`)
    result[key] = flag
  }
  for (const key of ['chatFont', 'uiFont', 'messageLayout'] as const) {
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

const presetIds = new Set(presets.map(({ id }) => id))
const presetNames = ['System', ...presets.map(({ name }) => name)]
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
  const keys = Object.keys(midnight) as ColorKey[]
  const raw = fields(colors, keys)
  const parsed = { ...midnight }
  for (const key of keys) parsed[key] = color(raw[key])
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
  const names = new Set(presetNames.map(nameKey))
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
  return { format: 'epic-web-theme', version: 1, theme: parseTheme(theme, true) }
}

export function parseThemeDocument(input: unknown): Theme {
  const { format, version, theme } = fields(input, ['format', 'version', 'theme'])
  requireValid(
    format === 'epic-web-theme' && version === 1,
    'This is not a supported EPIC theme file.',
  )
  return parseTheme(theme, true)
}
