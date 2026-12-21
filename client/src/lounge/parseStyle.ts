// Adapted from The Lounge. See README.md and /the-lounge-license.txt.
const BOLD = '\x02'
const COLOR = '\x03'
const HEX_COLOR = '\x04'
const EPIC_COLOR = '\x18'
const RESET = '\x0f'
const REVERSE = '\x16'
const ITALIC = '\x1d'
const UNDERLINE = '\x1f'
const STRIKETHROUGH = '\x1e'
const MONOSPACE = '\x11'

const colorRx = /^(\d{1,2})(?:,(\d{1,2}))?/
const hexColorRx = /^([0-9a-f]{6})(?:,([0-9a-f]{6}))?/i
const epicColorRx = /^\{#([0-9a-f]{6})?,([0-9a-f]{6})?\}/i
const controlCodesRx = /[\u0000-\u0009\u000B-\u001F\u007F]/g
const toggles = new Map<string, string>([
  [BOLD, 'bold'],
  [ITALIC, 'italic'],
  [UNDERLINE, 'underline'],
  [STRIKETHROUGH, 'strikethrough'],
  [MONOSPACE, 'monospace'],
] as const)

export interface Fragment {
  classes: string
  text: string
  start: number
  end: number
  // Only strictly matched six-digit RGB values can reach these properties.
  color?: string
  backgroundColor?: string
}

type Color = number | string | undefined

function colorClass(prefix: string, color: Color): string {
  return typeof color === 'number' && color !== 99 ? 'irc-' + prefix + color : ''
}

// Emit contiguous runs of styled text with offsets into the unstyled message.
export default function parseStyle(text: string): Fragment[] {
  const result: Fragment[] = []
  const flags = new Set<string>()
  let fg: Color
  let bg: Color
  let start = 0
  let position = 0

  function emitFragment() {
    const part = text.slice(start, position).replace(controlCodesRx, ' ')
    start = position + 1
    if (!part.length) return
    const classes = [
      ...Array.from(flags)
        .sort()
        .map((value) => 'irc-' + value),
      colorClass('fg', fg),
      colorClass('bg', bg),
    ]
      .filter(Boolean)
      .join(' ')
    const color = typeof fg === 'string' ? fg : undefined
    const backgroundColor = typeof bg === 'string' ? bg : undefined
    const previous = result.at(-1)
    if (
      previous &&
      previous.classes === classes &&
      previous.color === color &&
      previous.backgroundColor === backgroundColor
    ) {
      previous.text += part
      previous.end += part.length
      return
    }
    const offset = previous?.end ?? 0
    result.push({
      text: part,
      classes,
      color,
      backgroundColor,
      start: offset,
      end: offset + part.length,
    })
  }

  for (; position < text.length; position++) {
    const char = text.charAt(position)
    const flag = toggles.get(char)
    if (flag) {
      emitFragment()
      if (!flags.delete(flag)) flags.add(flag)
    } else if (char === RESET) {
      emitFragment()
      flags.clear()
      fg = bg = undefined
    } else if (char === REVERSE) {
      emitFragment()
      ;[fg, bg] = [bg ?? 'var(--chat-bg)', fg ?? 'var(--text)']
    } else if (char === EPIC_COLOR) {
      const values = text.slice(position + 1, position + 17).match(epicColorRx)
      if (!values) continue
      emitFragment()
      fg = values[1] && '#' + values[1]
      bg = values[2] && '#' + values[2]
      position += values[0].length
      start = position + 1
    } else if (char === COLOR || char === HEX_COLOR) {
      emitFragment()
      const hex = char === HEX_COLOR
      const values = text.slice(position + 1, position + 14).match(hex ? hexColorRx : colorRx)
      if (!values?.[1]) {
        fg = bg = undefined
      } else {
        fg = hex ? '#' + values[1] : Number(values[1])
        if (values[2]) bg = hex ? '#' + values[2] : Number(values[2])
        position += values[0].length
        start = position + 1
      }
    }
  }
  emitFragment()
  return result
}
