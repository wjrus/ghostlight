// EPIC5 uses the same xterm palette for ^Xhh and ANSI 38;5;n / 48;5;n.
// The first 16 colors are terminal-configurable. Use the xterm defaults.
const palette = [
  '000000',
  'cd0000',
  '00cd00',
  'cdcd00',
  '0000ee',
  'cd00cd',
  '00cdcd',
  'e5e5e5',
  '7f7f7f',
  'ff0000',
  '00ff00',
  'ffff00',
  '5c5cff',
  'ff00ff',
  '00ffff',
  'ffffff',
]
const hex = (value: number) => value.toString(16).padStart(2, '0')
const cube = ['00', '5f', '87', 'af', 'd7', 'ff']
for (const red of cube)
  for (const green of cube) for (const blue of cube) palette.push(red + green + blue)
for (let gray = 8; gray <= 238; gray += 10) palette.push(hex(gray).repeat(3))

interface Colors {
  fg: string
  bg: string
  bright: boolean
}

function applySgr(colors: Colors, parameters: string) {
  const args = parameters.split(';').map(Number)
  for (let i = 0; i < args.length; i++) {
    const n = args[i]
    if (n === 0) {
      colors.fg = colors.bg = ''
      colors.bright = false
    } else if (n === 1 || n === 22) colors.bright = n === 1
    else if (n === 39) colors.fg = ''
    else if (n === 49) colors.bg = ''
    else if (n >= 30 && n <= 37) colors.fg = palette[n - 30 + (colors.bright ? 8 : 0)]
    else if (n >= 40 && n <= 47) colors.bg = palette[n - 40]
    else if (n >= 90 && n <= 97) colors.fg = palette[n - 90 + 8]
    else if (n >= 100 && n <= 107) colors.bg = palette[n - 100 + 8]
    else if (n === 38 || n === 48) {
      const mode = args[++i]
      const layer = n === 38 ? 'fg' : 'bg'
      if (mode === 5 && args[i + 1] <= 255) colors[layer] = palette[args[++i]]
      else if (mode === 2) {
        const rgb = args.slice(i + 1, i + 4)
        if (rgb.length < 3 || rgb.some((value) => value > 255)) break
        colors[layer] = rgb.map(hex).join('')
        i += 3
      } else break
    }
  }
}

// Only recognize numeric SGR and EPIC5 ^X colors. Unknown terminal controls
// still pass through stripVTControlCharacters in irc.ts. The lowercase m
// matters: ESC[M is a terminal editing command.
const indexPair = /[\da-fA-F]{2}(?:,[\da-fA-F]{2})?|,[\da-fA-F]{2}/
const rgbPair = /#[\da-fA-F]{6}(?:,[\da-fA-F]{6})?|#,[\da-fA-F]{6}/
const colorCode = new RegExp(
  String.raw`\x1b\[([\d;]{0,64})m|\x18(-1|\{#,\}|${indexPair.source}|\{(?:${rgbPair.source}),?\}|${rgbPair.source})?|\x0f`,
  'g',
)

export function epicColors(text: string) {
  if (!text.includes('\x1b') && !text.includes('\x18')) return text
  const colors = { fg: '', bg: '', bright: false }
  const styled = text.replace(
    colorCode,
    (code, sgr: string | undefined, epic: string | undefined) => {
      const { fg, bg } = colors
      if (code === '\x0f') {
        colors.fg = colors.bg = ''
        colors.bright = false
        return code
      }
      if (sgr !== undefined) applySgr(colors, sgr)
      else if (epic === '-1' || epic === '{#,}') colors.fg = colors.bg = ''
      else if (epic) {
        const rgb = epic.includes('#')
        const [front, back] = epic.replace(/[{}#]/g, '').split(',')
        if (front) colors.fg = rgb ? front : palette[parseInt(front, 16)]
        if (back) colors.bg = rgb ? back : palette[parseInt(back, 16)]
      }
      // A paired ANSI and ^X code represents just one color change. Braces
      // keep the following message text (even ",abcdef") out of the color.
      if (fg === colors.fg && bg === colors.bg) return ''
      return '\x18{#' + colors.fg + ',' + colors.bg + '}'
    },
  )
  // Short indexed codes can expand past the engine's 16 KiB display limit.
  // Keep the entire visible message in that case.
  return Buffer.byteLength(styled) <= 16_384 ? styled : text.replace(colorCode, '')
}
