import type { EpicRuntime, Network, Session } from '../../contract.ts'
import { chatKey, fold, type Address } from './chat.ts'
import { commandChoices } from './composer.ts'
import { canUse, canUseScripts } from './useStage.ts'

export const switchActions = [
  ['catchup', 'Catch up', 'inbox mentions saved reminders bookmarks'],
  ['search', 'Search all chats', 'find history'],
  ['unread', 'First unread', 'jump'],
  ['latest', 'Jump to latest', 'bottom newest'],
  ['room', 'Chat options', 'pin group highlights notifications tools'],
  ['split', 'Split view', 'watch second chat'],
  ['settings', 'Settings', 'preferences account'],
  ['scripts', 'EPIC5 scripts', 'aliases editor load revisions'],
  ['themes', 'Themes', 'appearance colors'],
  ['layouts', 'Workspace layouts', 'density spacing appearance panels timestamps'],
  ['focus', 'Toggle focus mode', 'hide sidebars distractions'],
  ['health', 'System health', 'connections uptime storage latency diagnostics'],
  ['pastes', 'Shared pastes', 'code snippets expire links'],
  ['drafts', 'Drafts', 'unsent messages images'],
  ['uploads', 'Uploaded media', 'files images expire links'],
] as const

export type SwitchAction = (typeof switchActions)[number][0]

export function availableAction(action: string, hosted: Session['stage']) {
  if (action === 'scripts') return canUseScripts(hosted)
  if (action === 'uploads' || action === 'pastes') return canUse(hosted, action)
  return !hosted || action !== 'health'
}

export function canRunAction(
  action: SwitchAction,
  active: boolean,
  canSplit: boolean,
  hosted?: Session['stage'],
) {
  if (!availableAction(action, hosted)) return false
  if (action === 'split') return canSplit
  return active || !['room', 'latest', 'unread', 'focus'].includes(action)
}

export interface SwitchOptions {
  hosted?: Session['stage']
  networks: Network[]
  alerts: ReadonlyMap<string, number>
  epic?: EpicRuntime
  recent: string[]
  split?: boolean
  canSplit: boolean
  active?: Address
}

type Destination =
  | { kind: 'chat'; address: Address; unread: number; alerts: number }
  | { kind: 'action'; action: SwitchAction }
  | { kind: 'command' }

export type Choice = Destination & {
  key: string
  display: string
  detail: string
  label: string
  keywords: string
}

// Build the search strings and tie-breaking order once per snapshot.
// A keystroke only matches these strings. Never copy the channel rosters.
export function switchChoices(options: SwitchOptions) {
  const { networks, active, split, recent, epic } = options
  const current = active && chatKey(active)
  const ranks = new Map(recent.map((key, i) => [key, i]))
  const chats = []
  let unread = 0
  for (const network of networks) {
    const name = fold(network.name)
    for (const chat of network.chats) {
      const address = { networkId: network.id, target: chat.target }
      const key = chatKey(address)
      if (split && (key === current || chat.history?.sensitive)) continue
      const server = chat.kind === 'server'
      const alerts = options.alerts.get(key) ?? 0
      if (chat.unread) unread++
      chats.push({
        kind: 'chat' as const,
        address,
        key,
        display: server ? network.name : chat.target,
        detail: server ? 'Network' : network.name,
        unread: chat.unread,
        alerts,
        label: server ? name : fold(chat.target),
        keywords: server ? 'network console' : name,
        recent: ranks.get(key) ?? recent.length,
        attention: alerts ? 2 : chat.unread ? 1 : 0,
        local: network.id === active?.networkId,
      })
    }
  }

  // Keep the previous chat within one Enter, even if the current chat is
  // first in the recent list. Equal ranks retain the original network order.
  chats.sort(
    (a, b) =>
      Number(a.key === current) - Number(b.key === current) ||
      a.recent - b.recent ||
      b.attention - a.attention ||
      Number(b.local) - Number(a.local),
  )
  const choices: Choice[] = chats
  if (split) return { choices, unread }
  const tools: Choice[] = []
  for (const [action, display, keywords] of switchActions) {
    if (!canRunAction(action, !!active, options.canSplit, options.hosted)) continue
    tools.push({
      kind: 'action',
      action,
      key: 'action:' + action,
      display,
      detail: 'Action',
      label: fold(display),
      keywords,
    })
  }
  choices.splice(6, 0, ...tools)
  if (active) {
    const declared = new Set(epic?.commands.map(({ name }) => '/' + name))
    const commands = commandChoices(epic, !canUseScripts(options.hosted))
    // Promote aliases with a description from /webui above the stock list.
    commands.sort((a, b) => Number(declared.has(b.name)) - Number(declared.has(a.name)))
    for (const { name, detail } of commands) {
      choices.push({
        kind: 'command',
        key: 'cmd:' + name,
        display: name,
        detail,
        label: name,
        keywords: fold(detail),
      })
    }
  }
  return { choices, unread }
}

// Abbreviations are an ordered subsequence, with no user-supplied regexp.
function abbreviated(haystack: string, query: string) {
  if (query.length < 2 || query.length > haystack.length) return false
  let cursor = 0
  for (const letter of query) {
    const index = haystack.indexOf(letter, cursor)
    if (index === -1) return false
    cursor = index + letter.length
  }
  return true
}

function rank(item: Choice, term: string) {
  const { label, keywords } = item
  if (label === term) return 0
  const start = /^[/#&]/.test(label) ? 1 : 0
  if (start && label.length === term.length + 1 && label.startsWith(term, start)) return 1
  if (label.startsWith(term) || label.startsWith(term, start)) return 2
  const at = label.indexOf(term)
  if (at >= 0) return /[ ._-]/.test(label[at - 1]!) ? 3 : 4
  if (keywords.includes(term)) return 5
  // Prefer concise names when an abbreviation matches several choices.
  if (abbreviated(label, term)) return 6 + Math.min(3, Math.floor((label.length - term.length) / 4))
  if (term.length >= 3 && abbreviated(keywords, term)) return 10
  return -1
}

export function switchMatches(choices: Choice[], text: string, unreadOnly: boolean) {
  const query = fold(text.trim())
  const kind = unreadOnly
    ? 'chat'
    : query.startsWith('/')
      ? 'command'
      : query.startsWith('>')
        ? 'action'
        : undefined
  if (!query && !kind) return choices
  const filter = kind === 'command' || kind === 'action' ? query.slice(1) : query
  const words = new Set(filter.trim().split(/\s+/))
  // Buckets preserve the precomputed order and avoid sorting thousands of
  // results on every key. Multiple words may span a room and its network.
  const groups: Choice[][] = []
  outer: for (const item of choices) {
    if (kind && item.kind !== kind) continue
    if (unreadOnly && (item.kind !== 'chat' || !item.unread)) continue
    let score = 0
    if (item.label !== query) {
      for (const term of words) {
        const quality = rank(item, term)
        if (quality < 0) continue outer
        score += quality
      }
    }
    const group = (groups[score] ??= [])
    group.push(item)
  }
  return groups.flat()
}

export const pageSize = 40

export function moveSelection(key: string, index: number, length: number) {
  if (!length) return 0
  switch (key) {
    case 'ArrowDown':
      return (index + 1) % length
    case 'ArrowUp':
      return (index + length - 1) % length
    case 'PageDown':
      return Math.min(length - 1, index + pageSize)
    case 'PageUp':
      return Math.max(0, index - pageSize)
    case 'Home':
      return 0
    case 'End':
      return length - 1
    default:
      return index
  }
}
