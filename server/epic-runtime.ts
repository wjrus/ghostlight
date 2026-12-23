import { createHash } from 'node:crypto'
import type { EpicRuntime, NetworkInput, ScriptFile } from '../contract.ts'
import { validScriptName } from '../irc-rules.ts'
import { sensitive } from './irc.ts'

type Command = EpicRuntime['commands'][number]
type Load = EpicRuntime['loads'][number]
type Action = NonNullable<EpicRuntime['actions']>[number]
type Form = NonNullable<EpicRuntime['forms']>[number]
const issues = new Set<Load['issue']>([
  'brace',
  'comment',
  'command',
  'alias',
  'file',
  'depth',
  'nested',
])

// One per network bridge. Keep all runner frames outside the public state until
// each individual field has been checked. No script text or hashes in snapshots.
export class EpicMetadata {
  readonly #secrets: string[]
  readonly #versions = new Map<string, Map<string, number>>()
  readonly #loads = new Map<string, Load>()
  readonly #commands = new Map<string, Command>()
  readonly #panels = new Map<string, string>()
  readonly #actions = new Map<string, Action>()
  readonly #forms = new Map<string, Form>()
  readonly #names: Pick<EpicRuntime, 'variables' | 'settings'> = {}
  #hooks?: EpicRuntime['hooks']
  #status?: EpicRuntime['status']
  #badge?: string
  #aliases = new Set<string>()

  constructor(config: Pick<NetworkInput, 'saslPassword' | 'serverPassword'>) {
    this.#secrets = [config.serverPassword ?? '', config.saslPassword ?? ''].filter(Boolean)
  }

  put(script: ScriptFile) {
    // A save and the result of a previous /load can cross on the socket.
    // Match the bytes EPIC5 actually read, never the last revision requested.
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

  #label(value: unknown, limit = 64): value is string {
    return (
      this.#plain(value, limit) &&
      Buffer.byteLength(value) <= limit &&
      !this.#secrets.some((secret) => value.toLowerCase().includes(secret.toLowerCase()))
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
        for (const name of this.#aliases)
          if (!next.has(name)) {
            this.#commands.delete(name)
            this.#actions.delete('inline:' + name)
            this.#actions.delete('context:' + name)
            this.#forms.delete(name)
          }
        this.#aliases = next
        return true
      }
      case 'variables':
      case 'settings': {
        if (!Array.isArray(data.names) || data.names.length > 256) return false
        const names = new Set<string>()
        for (const value of data.names) {
          const name = this.#alias(value)
          if (name) names.add(name.toUpperCase())
        }
        const previous = this.#names[data.web]
        if (previous?.length === names.size && previous.every((name) => names.has(name)))
          return false
        this.#names[data.web] = [...names]
        return true
      }
      case 'hooks': {
        if (!Array.isArray(data.hooks) || data.hooks.length > 256) return false
        const counts = new Map<string, number>()
        for (const item of data.hooks) {
          if (!item || typeof item !== 'object') continue
          const { name, count } = item
          if (
            typeof name !== 'string' ||
            !/^(?:[A-Z_][A-Z_0-9]{0,63}|[0-9]{3})$/.test(name) ||
            !this.#label(name) ||
            !Number.isSafeInteger(count) ||
            count < 1 ||
            count > 1000000
          )
            continue
          counts.set(name, count)
        }
        if (
          this.#hooks?.length === counts.size &&
          this.#hooks.every(({ name, count }) => count === counts.get(name))
        )
          return false
        this.#hooks = Array.from(counts, ([name, count]) => ({ name, count }))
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
      case 'status': {
        if (data.clear === true) {
          if (!this.#status) return false
          this.#status = undefined
          return true
        }
        const { tone, text } = data
        if (
          (tone !== 'info' && tone !== 'ok' && tone !== 'warn' && tone !== 'error') ||
          !this.#label(text) ||
          (this.#status?.tone === tone && this.#status.text === text)
        )
          return false
        this.#status = { tone, text }
        return true
      }
      case 'badge': {
        const text = data.clear === true ? undefined : data.text
        if (data.clear !== true && (!this.#label(text, 16) || /\s/.test(text))) return false
        if (this.#badge === text) return false
        this.#badge = typeof text === 'string' ? text : undefined
        return true
      }
      case 'action':
      case 'form': {
        const name = this.#alias(data.name)
        const { label, location, type } = data
        if (
          !name ||
          name === 'query' ||
          !this.#label(label) ||
          !this.#plain(name + ' ' + label, 129)
        )
          return false
        if (data.web === 'action') {
          if (location !== 'context' && location !== 'inline') return false
          const id = location + ':' + name
          if (this.#actions.size >= 16 && !this.#actions.has(id)) return false
          if (this.#actions.get(id)?.label === label) return false
          this.#actions.set(id, { name, location, label })
          return true
        }
        if (this.#forms.size >= 8 && !this.#forms.has(name)) return false
        if (type !== 'text' && type !== 'number' && type !== 'choice') return false
        const form: Form = { name, type, label }
        if (type === 'choice') {
          if (!this.#label(data.choices, 263)) return false
          const options = data.choices.split('|')
          if (
            options.length < 2 ||
            options.length > 8 ||
            new Set(options).size !== options.length ||
            options.some((choice) => !/^[A-Za-z0-9_][A-Za-z0-9_.-]{0,31}$/.test(choice))
          )
            return false
          form.choices = options
        } else if (data.choices !== undefined) return false
        const prior = this.#forms.get(name)
        if (
          prior?.type === type &&
          prior.label === label &&
          prior.choices?.join('|') === data.choices
        )
          return false
        this.#forms.set(name, form)
        return true
      }
      case 'clear':
        this.#status = undefined
        this.#badge = undefined
        this.#actions.clear()
        this.#forms.clear()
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
      ...(this.#hooks && { hooks: this.#hooks.map((hook) => ({ ...hook })) }),
      ...(this.#names.variables && { variables: [...this.#names.variables] }),
      ...(this.#names.settings && { settings: [...this.#names.settings] }),
      ...(this.#status && { status: { ...this.#status } }),
      ...(this.#badge && { badge: this.#badge }),
      actions: [...this.#actions.values()]
        .filter(({ name }) => this.#aliases.has(name))
        .map((action) => ({ ...action })),
      forms: [...this.#forms.values()]
        .filter(({ name }) => this.#aliases.has(name))
        .map((form) => ({ ...form, ...(form.choices && { choices: [...form.choices] }) })),
      loads: [...this.#loads.values()],
      commands: [...this.#commands.values()]
        .filter(({ name }) => this.#aliases.has(name))
        .map((command) => ({ ...command })),
      panels: [...this.#panels].map(([title, value]) => ({ title, value })),
    }
  }
}
