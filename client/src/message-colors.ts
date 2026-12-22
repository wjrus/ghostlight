import type { Theme } from '../../themes.ts'
import { extendedColors } from './lounge/extendedColors.ts'
import type { Fragment } from './lounge/parseStyle.ts'
import { contrast } from './theme.ts'

function resolve(theme: Theme, color: Fragment['color']) {
  if (typeof color === 'number') return theme.irc[color] ?? extendedColors[color - 16]
  if (color === 'var(--chat-bg)') return theme.colors.chat
  if (color === 'var(--text)') return theme.colors.text
  return color
}

// Keep the sender's hue when possible. Changing only the foreground also
// preserves runs with a shared background, including reverse video.
function readable(color: string, backgrounds: string[]) {
  const passes = (candidate: string) => backgrounds.every((bg) => contrast(candidate, bg) >= 4.5)
  if (passes(color)) return color
  const lighter = passes('#ffffff')
  const channels = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16))
  for (let step = 1; step < 10; step++) {
    const adjusted =
      '#' +
      channels
        .map((value) =>
          Math.round(value + (((lighter ? 255 : 0) - value) * step) / 10)
            .toString(16)
            .padStart(2, '0'),
        )
        .join('')
    if (passes(adjusted)) return adjusted
  }
  return lighter ? '#ffffff' : '#000000'
}

export function messageColors(theme: Theme, part: Fragment) {
  if (part.color === undefined && part.backgroundColor === undefined) return
  const color = resolve(theme, part.color)
  const backgroundColor = resolve(theme, part.backgroundColor)
  if (theme.id.startsWith('custom-') && !theme.id.startsWith('custom-goldeneye'))
    return { color, backgroundColor }

  const { chat, hover, panel, mention, text } = theme.colors
  // A fragment can move between a normal, striped, hovered or highlighted
  // row without rerendering. Also cover the topic dialog and format preview.
  const backgrounds = backgroundColor ? [backgroundColor] : [chat, hover, panel, mention]
  return { color: readable(color ?? text, backgrounds), backgroundColor }
}
