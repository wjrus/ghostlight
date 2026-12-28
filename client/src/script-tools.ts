import type { EpicRuntime, Network, ScriptInfo } from '../../contract.ts'
import { containsSecret } from './message-plan.ts'

const definitions = { alias: 'Alias', assign: 'Variable', on: 'Hook', set: 'Setting' } as const
export interface Definition {
  kind: (typeof definitions)[keyof typeof definitions]
  name: string
  line: number
  file?: string
  updatedAt?: number
}

// A navigation aid for literal declarations. Dynamic names and nested
// expressions have to be resolved by EPIC5 itself.
export function outline(content: string, script?: ScriptInfo) {
  const result: Definition[] = []
  let comment = false
  let line = 0
  for (const row of content.split(/\r\n?|\n/)) {
    line++
    if (comment || /^\s*\/\*/.test(row)) {
      comment = !row.includes('*/')
      continue
    }
    const match = /^\s*\/{0,2}(alias|assign|on|set)\s+([^\s{]+)(?=\s|\{)\s*(\S.*)$/i.exec(row)
    if (!match) continue
    const word = match[1]!.toLowerCase() as keyof typeof definitions
    const value = match[2]!
    const name = word === 'on' ? value.replace(/^#?[-+^&?]?/, '') : value
    if (!/^[a-zA-Z_0-9][\w.-]{0,63}$/.test(name)) continue
    result.push({
      name,
      line,
      kind: definitions[word],
      ...(script ? { file: script.name, updatedAt: script.updatedAt } : {}),
    })
  }
  return result
}

const guides = new Map([
  [
    'alias',
    ['alias name { … }', 'Define a command. Loading another definition replaces the alias.'],
  ],
  ['assign', ['assign name value', 'Assign a variable. Use $name to expand it.']],
  ['on', ['on event "pattern" { … }', 'Run code when an EPIC5 event matches the pattern.']],
  ['set', ['set name value', 'Change a setting for every network using this interpreter.']],
  ['load', ['load file.epic', 'Execute a saved file in this interpreter.']],
  ['echo', ['echo text', 'Display output in EPIC5.']],
  [
    'webui',
    [
      'webui command alias - label',
      'Describe a live alias in the browser. A digit can replace the dash for a shortcut.',
    ],
  ],
  ['if', ['if (expression) { … }', 'Run the block when the expression is true.']],
  ['say', ['say text', 'Send a message to the current target.']],
  ['msg', ['msg target text', 'Send text to a channel or nickname.']],
  ['return', ['return value', 'Return from an alias.']],
])

export function inlineHelp(line: string) {
  const word = /^\s*\/{0,2}([\w.-]+)(?=\s|$)/.exec(line)?.[1]?.toLowerCase()
  const guide = word && guides.get(word)
  return guide ? { usage: guide[0]!, description: guide[1]! } : undefined
}

export function runtimeNames(epic: EpicRuntime) {
  const result: { name: string; kind: string; detail?: string }[] = []
  const commands = new Map(epic.commands.map((item) => [item.name, item.description]))
  for (const name of epic.aliases) result.push({ kind: 'Alias', name, detail: commands.get(name) })
  for (const item of epic.hooks ?? [])
    result.push({
      kind: 'Hook',
      name: item.name,
      detail: item.count + ' handler' + (item.count === 1 ? '' : 's'),
    })
  for (const name of epic.variables ?? []) result.push({ kind: 'Variable', name })
  for (const name of epic.settings ?? []) result.push({ kind: 'Setting', name })
  for (const action of epic.actions ?? [])
    result.push({ kind: 'Action', name: action.name, detail: action.label })
  for (const form of epic.forms ?? [])
    result.push({ kind: 'Form', name: form.name, detail: form.label })
  return result
}

// A single /load updates the shared interpreter. Commands executed as the
// file is read still need a live IRC connection.
export function scriptContext(networks: Network[], activeId?: string): Network | undefined {
  const online = networks.filter((network) => network.status === 'online')
  return (
    online.find((network) => network.id === activeId) ??
    online.find((network) => !network.individualEngine) ??
    online[0]
  )
}

export function loadState(network: Network | undefined, script: ScriptInfo) {
  if (network?.status !== 'online') return { label: 'Offline' }
  const report = network.epic?.loads.find((item) => item.name === script.name)
  if (!report) return { label: 'No load report' }
  const current = report.updatedAt === script.updatedAt
  const label = current ? 'Saved revision' : 'Different revision'
  return { label, report, current }
}

export function commandIssue(text: string) {
  if (
    !/^\/[a-zA-Z_][\w.-]*(?: |$)/.test(text) ||
    /[\ud800-\udfff]/u.test(text) ||
    /[\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]/.test(text)
  )
    return 'Enter a single slash command without control characters.'
  if (
    containsSecret(text) ||
    /^\/(?:password|pass|oper|identify|authenticate|sasl_auth)(?: |$)/i.test(text)
  )
    return 'Keep credentials out of the console.'
  if (new TextEncoder().encode(text).length > 4000) return 'Enter a command up to 4,000 bytes.'
  return ''
}
