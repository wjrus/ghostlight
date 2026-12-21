import { createHash } from 'node:crypto'
import type { EpicRuntime, NetworkInput, ScriptFile } from '../contract.ts'
import { validScriptName } from '../irc-rules.ts'
import { sensitive } from './irc.ts'

type Command = EpicRuntime['commands'][number]
type Load = EpicRuntime['loads'][number]
const issues = new Set<Load['issue']>([
  'brace',
  'comment',
  'command',
  'alias',
  'file',
  'depth',
  'nested',
])

// One per interpreter. Keep all runner frames outside the public state until
// each individual field has been checked. No script text or hashes in snapshots.
export class EpicMetadata {
  readonly #secrets: string[]
  readonly #versions = new Map<string, Map<string, number>>()
  readonly #loads = new Map<string, Load>()
  readonly #commands = new Map<string, Command>()
  readonly #panels = new Map<string, string>()
  #aliases = new Set<string>()

  constructor(config: Pick<NetworkInput, 'saslPassword' | 'serverPassword'>) {
    this.#secrets = [config.serverPassword ?? '', config.saslPassword ?? ''].filter(Boolean)
  }

  put(script: ScriptFile) {
    // A save and the result of a previous /load can cross on the socket.
    // Match the bytes EPIC actually read, never the last revision requested.
    const versions = this.#versions.get(script.name) ?? new Map<string, number>()
    const digest = createHash('sha256').update(script.content).digest('hex')
    versions.delete(digest)
    versions.set(digest, script.updatedAt)
    if (versions.size > 4) versions.delete(versions.keys().next().value!)
    this.#versions.set(script.name, versions)
  }

  remove(name: string) {
    this.#versions.delete(name)
    return this.#loads.delete(name)
  }

  #plain(text: unknown, limit: number): text is string {
    return (
      typeof text === 'string' &&
      text.length <= limit &&
      !!text.trim() &&
      text.isWellFormed() &&
      !/[\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]/.test(text) &&
      !this.#secrets.some((secret) => text.includes(secret)) &&
      !sensitive({ level: 'OTHER', target: '*', text }, text.trim())
    )
  }

  #alias(value: unknown) {
    if (typeof value !== 'string' || !/^[A-Za-z_][A-Za-z0-9_.-]{0,63}$/.test(value)) return
    const name = value.toLowerCase()
    if (!this.#secrets.some((secret) => name.includes(secret.toLowerCase()))) return name
  }

  receive(event: unknown): boolean {
    if (!event || typeof event !== 'object' || Array.isArray(event)) return false
    const data = event as Record<string, unknown>
    switch (data.web) {
      case 'aliases': {
        if (!Array.isArray(data.names) || data.names.length > 512) return false
        const next = new Set<string>()
        for (const value of data.names) {
          const alias = this.#alias(value)
          if (alias) next.add(alias)
        }
        if (next.size === this.#aliases.size && [...next].every((name) => this.#aliases.has(name)))
          return false
        for (const name of this.#aliases) if (!next.has(name)) this.#commands.delete(name)
        this.#aliases = next
        return true
      }
      case 'load': {
        const { name, digest, errors, line } = data
        if (
          typeof name !== 'string' ||
          !validScriptName(name) ||
          typeof digest !== 'string' ||
          typeof errors !== 'number' ||
          !Number.isSafeInteger(errors) ||
          errors < 0 ||
          (line !== undefined &&
            (typeof line !== 'number' ||
              !Number.isSafeInteger(line) ||
              line < 1 ||
              line > 131072 ||
              !errors))
        )
          return false
        const updatedAt = this.#versions.get(name)?.get(digest)
        if (!updatedAt) return false
        const issue = data.issue as Load['issue']
        this.#loads.set(name, {
          name,
          updatedAt,
          errors,
          reportedAt: Date.now(),
          ...(line ? { line } : {}),
          ...(errors && issues.has(issue) ? { issue } : {}),
        })
        return true
      }
      case 'command': {
        const { key, description } = data
        const name = this.#alias(data.name)
        if (
          !name ||
          name === 'query' ||
          (this.#commands.size >= 32 && !this.#commands.has(name)) ||
          !this.#plain(description, 128) ||
          typeof key !== 'string' ||
          !/^[-1-9]$/.test(key)
        )
          return false
        const shortcut = key === '-' ? undefined : 'Alt+Shift+' + key
        if (shortcut) {
          for (const command of this.#commands.values())
            if (command.shortcut === shortcut) delete command.shortcut
        }
        this.#commands.set(name, { name, description, ...(shortcut ? { shortcut } : {}) })
        return true
      }
      case 'panel': {
        const { title, value } = data
        if (
          !this.#plain(title, 40) ||
          !this.#plain(value, 256) ||
          !this.#plain(title + ' ' + value, 297) ||
          (this.#panels.size >= 12 && !this.#panels.has(title)) ||
          this.#panels.get(title) === value
        )
          return false
        this.#panels.set(title, value)
        return true
      }
      case 'clear':
        this.#panels.clear()
        this.#commands.clear()
        return true
      default:
        return false
    }
  }

  snapshot(): EpicRuntime {
    return {
      aliases: [...this.#aliases],
      loads: [...this.#loads.values()],
      commands: [...this.#commands.values()]
        .filter(({ name }) => this.#aliases.has(name))
        .map((command) => ({ ...command })),
      panels: [...this.#panels].map(([title, value]) => ({ title, value })),
    }
  }
}
