import { safeToRecall } from './lounge/helpers.ts'
import { hasSharedLink } from './uploads.ts'

export type Decoration = 'bold' | 'italic' | 'underline' | 'clear' | number
export const ircColorNames = [
  'White',
  'Black',
  'Navy',
  'Green',
  'Red',
  'Maroon',
  'Purple',
  'Orange',
  'Yellow',
  'Lime',
  'Teal',
  'Aqua',
  'Blue',
  'Pink',
  'Gray',
  'Silver',
]
const toggle = { bold: '\x02', italic: '\x1d', underline: '\x1f' }
const codes =
  /[\x02\x0f\x11\x16\x1d-\x1f]|\x03(?:\d{1,2}(?:,\d{1,2})?)?|\x04(?:[\da-f]{6}(?:,[\da-f]{6})?)?|\x18\{#(?:[\da-f]{6})?,(?:[\da-f]{6})?\}/gi
export function stripFormatting(text: string) {
  return text.replace(codes, '')
}

// Never turn a command into a visible message by wrapping its leading slash,
// or a message into a command by removing formatting before a slash.
export function canDecorate(text: string, target: string) {
  return stripFormatting(text)
    .split('\n')
    .every((line) => !line.trimStart().startsWith('/') && safeToRecall(line, target))
}

export interface Change {
  text: string
  start: number
  end: number
}

export function decorate({ text, start, end }: Change, style: Decoration): Change {
  if (style === 'clear')
    return {
      text: stripFormatting(text),
      start: stripFormatting(text.slice(0, start)).length,
      end: stripFormatting(text.slice(0, end)).length,
    }
  if (start === end) {
    start = 0
    end = text.length
  }
  // Each IRC line starts unformatted. Wrap each selected part separately,
  // preserving empty lines and the selection for a second style or toggle.
  const multiple = text.slice(start, end).includes('\n')
  let cursor = 0
  let nextStart: number | undefined
  let nextEnd = 0
  let result = ''
  for (const line of text.split('\n')) {
    if (cursor > 0) result += '\n'
    const from = Math.max(0, start - cursor)
    const to = Math.min(line.length, end - cursor)
    cursor += line.length + 1
    if (from >= to) {
      result += line
      continue
    }
    const change = styleLine(line, from, to, style)
    nextStart ??= result.length + (multiple ? Math.min(from, change.start) : change.start)
    nextEnd =
      result.length +
      (multiple ? Math.max(change.end, change.text.length - line.length + to) : change.end)
    result += change.text
  }
  // A partial selection inside a numeric color code must not change the text.
  if (nextStart === undefined || stripFormatting(result) !== stripFormatting(text))
    return { text, start, end }
  return { text: result, start: nextStart, end: nextEnd }
}

function styleLine(line: string, start: number, end: number, style: Exclude<Decoration, 'clear'>) {
  // Always terminate both color numbers so "42" and ",12" can never be
  // consumed as part of the control sequence. 99 restores the default color.
  const color = typeof style === 'number'
  const prefix = color ? '\x03' + String(style).padStart(2, '0') + ',99' : toggle[style]
  const suffix = color ? '\x0399,99' : prefix
  let left = line.slice(0, start)
  let middle = line.slice(start, end)
  let right = line.slice(end)
  if (
    middle.startsWith(prefix) &&
    middle.endsWith(suffix) &&
    middle.length >= prefix.length + suffix.length
  ) {
    middle = middle.slice(prefix.length, -suffix.length)
  } else {
    const previous = color ? left.match(/\x03\d\d,99$/)?.[0] : prefix
    const wrapped = previous && left.endsWith(previous) && right.startsWith(suffix)
    if (wrapped) {
      left = left.slice(0, -previous.length)
      right = right.slice(suffix.length)
    }
    if (!wrapped || previous !== prefix) {
      left += prefix
      right = suffix + right
    }
  }
  return { text: left + middle + right, start: left.length, end: left.length + middle.length }
}

export interface Template {
  name: string
  text: string
}
export const templateLimit = 24

export function templateIssue({ name, text }: Template) {
  if (!name.trim() || !text.trim()) return 'Enter a name and message.'
  if (name.length > 40 || text.length > 400)
    return 'Use up to 40 characters for names and 400 for messages.'
  if (/[\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]/.test(name + text))
    return 'Use a single line of plain text.'
  if (
    !canDecorate(text, '#') ||
    !canDecorate(name, '#') ||
    hasSharedLink(name + ' ' + text) ||
    /:\/\/[^\s/]+:[^\s/]+@|-----BEGIN .*PRIVATE KEY|(?:password|passphrase|access[_ -]?token|api[_ -]?key|secret)\s*[:=]/i.test(
      name + ' ' + text,
    )
  )
    return 'Keep commands, credentials and upload links out of templates.'
  if (text.split('{cursor}').length > 2) return 'Use {cursor} only once.'
  return ''
}

export function expandTemplate(
  { text, start, end }: Change,
  template: Template,
  nick: string,
  target: string,
): Change | undefined {
  if (templateIssue(template) || !canDecorate(text, target)) return
  let insertion = ''
  let cursor: number | undefined
  const selected = text.slice(start, end)
  // Tokens expand in the template only. Selections and IRC names are literal.
  for (const part of template.text.split(/(\{(?:nick|chat|selection|cursor)\})/g)) {
    if (part === '{cursor}') cursor = start + insertion.length
    else
      insertion +=
        part === '{nick}'
          ? nick
          : part === '{chat}'
            ? target
            : part === '{selection}'
              ? selected
              : part
  }
  const value = text.slice(0, start) + insertion + text.slice(end)
  if (!insertion || !canDecorate(value, target)) return
  cursor ??= start + insertion.length
  return { text: value, start: cursor, end: cursor }
}

const templateKey = (identity?: string) =>
  'ghostlight.message-templates' + (identity ? ':' + identity : '')
export function readTemplates(identity?: string) {
  const stored = localStorage.getItem(templateKey(identity))
  if (!stored) return []
  if (stored.length > 65536) throw Error('Template storage exceeds its limit.')
  const data: unknown = JSON.parse(stored)
  if (!Array.isArray(data)) throw Error('Invalid template storage.')
  const templates: Template[] = []
  for (const item of data.slice(0, templateLimit)) {
    if (typeof item?.name !== 'string' || typeof item?.text !== 'string' || templateIssue(item))
      continue
    templates.push({ name: item.name, text: item.text })
  }
  return templates
}

export function saveTemplates(before: Template[], next: Template[], identity?: string) {
  if (next.length > templateLimit || next.some(templateIssue)) return 'Check the template details.'
  try {
    const key = templateKey(identity)
    if (JSON.stringify(before) !== JSON.stringify(readTemplates(identity)))
      return 'Templates changed in another tab. Reopen this window to see them.'
    if (!next.length) localStorage.removeItem(key)
    else localStorage.setItem(key, JSON.stringify(next))
    return ''
  } catch {
    return 'Could not save templates in this browser.'
  }
}
