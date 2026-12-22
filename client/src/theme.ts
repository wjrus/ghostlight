import {
  maxThemeName,
  nameKey,
  parseThemeDocument,
  type ColorKey,
  type Layout,
  type Theme,
  type ThemeLibrary,
} from '../../themes.ts'
import { presets } from './themePresets.ts'
import goldenEyeDocument from './themes/goldeneye.ghostlight.json' with { type: 'json' }

// Templates travel as ordinary custom themes, including on older servers.
export const goldenEye = parseThemeDocument(goldenEyeDocument)

const fontStacks: Record<Layout['chatFont'], string> = {
  sans: "'Plex Sans', system-ui, sans-serif",
  mono: 'var(--mono)',
  system: 'system-ui, sans-serif',
  code: 'ui-monospace, SFMono-Regular, Consolas, monospace',
  serif: 'Georgia, Times, serif',
  classic: 'Verdana, Arial, sans-serif',
  rounded: 'ui-rounded, system-ui, sans-serif',
}

const colorProperties: Record<ColorKey, string> = {
  chat: '--chat-bg',
  sidebar: '--side-bg',
  members: '--members-bg',
  header: '--header-bg',
  panel: '--panel',
  field: '--input',
  composer: '--composer',
  raised: '--raised',
  hover: '--hover',
  line: '--line',
  edge: '--edge',
  selection: '--highlight',
  selectedText: '--selected-text',
  text: '--text',
  heading: '--ink',
  subtle: '--subtle',
  muted: '--muted',
  link: '--blue',
  accent: '--mint',
  onAccent: '--mint-dark',
  online: '--green',
  offline: '--dim',
  warning: '--gold',
  danger: '--red',
  badge: '--badge',
  onBadge: '--on-badge',
  mention: '--mention',
  mentionEdge: '--mention-edge',
  timestamp: '--timestamp',
  action: '--action',
  notice: '--notice',
  event: '--event',
  output: '--output',
  own: '--own',
}

export function resolveTheme(library: ThemeLibrary, dark: boolean): Theme {
  const id = library.selected === 'system' ? (dark ? 'midnight' : 'daylight') : library.selected
  return (
    library.themes.find((theme) => theme.id === id) ??
    presets.find((theme) => theme.id === id) ??
    presets[0]!
  )
}

// Only a parsed library or an editor draft built from one can reach this function.
// Numeric CSS values have units supplied here. A theme never selects property names.
export function themeStyle(theme: Theme) {
  const layout = theme.layout
  const style: Record<string, string> = {
    colorScheme: theme.scheme,
    '--shortcut':
      contrast(theme.colors.sidebar, theme.colors.subtle) >= 4.5
        ? theme.colors.subtle
        : contrast(theme.colors.sidebar, '#ffffff') >= 4.5
          ? '#ffffff'
          : '#000000',
    '--ui-font': fontStacks[layout.uiFont],
    '--chat-font': fontStacks[layout.chatFont],
    '--font-size': layout.fontSize + 'px',
    '--line-height': String(layout.lineHeight / 100),
    '--row-padding': layout.rowPadding + 'px',
    '--list-padding': layout.listPadding + 'px',
    '--nick-width': layout.nickWidth + 'px',
    '--sidebar-width': layout.sidebarWidth + 'px',
    '--members-width': layout.membersWidth + 'px',
    '--round': layout.radius + 'px',
    '--nick-weight': String(layout.nickWeight),
    '--time-size': layout.timeSize + 'px',
  }
  for (const key of Object.keys(colorProperties) as ColorKey[])
    style[colorProperties[key]] = theme.colors[key]
  for (let i = 0; i < 16; i++) {
    style['--nick-' + (i + 1)] = theme.nicks[i]!
    style['--irc-' + i] = theme.irc[i]!
  }
  return style
}

export function copyTheme(source: Theme, library: ThemeLibrary): Theme {
  const taken = new Set(
    ['system', ...presets, ...library.themes].map((item) =>
      typeof item === 'string' ? item : nameKey(item.name),
    ),
  )
  let index = 0
  let name = source.name
  while (taken.has(nameKey(name))) {
    const suffix = ++index === 1 ? ' copy' : ' copy ' + index
    // Avoid cutting a non-BMP character in half at the length limit.
    name =
      source.name
        .slice(0, maxThemeName - suffix.length)
        .replace(/[\uD800-\uDBFF]$/, '')
        .trimEnd() + suffix
  }
  // Keep the built-in watch artwork on rename, duplicate and re-import.
  const watch = source.id === goldenEye.id || source.id.startsWith(goldenEye.id + '-')
  return {
    ...source,
    id: (watch ? goldenEye.id : 'custom') + '-' + crypto.randomUUID(),
    name,
    colors: { ...source.colors },
    layout: { ...source.layout },
    nicks: source.nicks.slice(),
    irc: source.irc.slice(),
  }
}

function luminance(hex: string) {
  function linear(offset: number) {
    const value = parseInt(hex.slice(offset, offset + 2), 16) / 255
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * linear(1) + 0.7152 * linear(3) + 0.0722 * linear(5)
}

export function contrast(first: string, second: string) {
  const a = luminance(first)
  const b = luminance(second)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

export function contrastChecks({ colors: c, nicks, layout }: Theme) {
  const checks = [
    { label: 'Chat text', ratio: contrast(c.text, c.chat) },
    { label: 'Links', ratio: contrast(c.link, c.chat) },
    { label: 'Mentions', ratio: contrast(c.text, c.mention) },
    { label: 'Channel list', ratio: contrast(c.subtle, c.sidebar) },
    { label: 'Selected chat', ratio: contrast(c.selectedText, c.selection) },
    { label: 'Buttons', ratio: contrast(c.onAccent, c.accent) },
    { label: 'Message input', ratio: contrast(c.heading, c.composer) },
    { label: 'Unread counts', ratio: contrast(c.onBadge, c.badge) },
    { label: 'Events', ratio: contrast(c.event, c.chat) },
    { label: 'Actions', ratio: contrast(c.action, c.chat) },
    { label: 'Notices', ratio: contrast(c.notice, c.chat) },
    { label: 'EPIC5 output', ratio: contrast(c.output, c.chat) },
    {
      label: 'Nicknames',
      ratio: Math.min(
        ...nicks.flatMap((nick) => [
          contrast(nick, c.chat),
          contrast(nick, c.members),
          contrast(nick, c.mention),
        ]),
      ),
    },
  ]
  if (layout.showTime)
    checks.push({
      label: 'Timestamps',
      ratio: Math.min(contrast(c.timestamp, c.chat), contrast(c.timestamp, c.mention)),
    })
  if (layout.ownColor) checks.push({ label: 'Your nickname', ratio: contrast(c.own, c.chat) })
  return checks
}
