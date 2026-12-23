import { createHmac } from 'node:crypto'
import { lstat, mkdir, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { Pastes } from '../server/pastes.ts'
import { Uploads } from '../server/uploads.ts'
import { check } from '../server/validation.ts'
import type { Accounts } from './accounts.ts'

const MiB = 1024 * 1024
const budgets = {
  uploads: {
    member: { maxBytes: 64 * MiB, maxCount: 128 },
    host: { maxBytes: 512 * MiB, maxCount: 2048 },
  },
  pastes: {
    member: { maxBytes: MiB, maxCount: 64 },
    host: { maxBytes: 16 * MiB, maxCount: 256 },
  },
}

interface Files {
  account: string
  shareId: string
  uploads: Uploads
  pastes: Pastes
}

// Keep one serialized store per account and file type, including while its
// IRC client is offline. A public URL never selects or creates a directory.
export class MemberSharing {
  readonly #directory: string
  readonly #key: Buffer
  readonly #stores = new Map<string, Files>()
  readonly #pending = { uploads: { bytes: 0, count: 0 }, pastes: { bytes: 0, count: 0 } }
  #healthy = false
  #pruning = false

  constructor(directory: string, key: Buffer, accounts: Pick<Accounts, 'members'>) {
    this.#directory = directory
    this.#key = key
    for (const { name } of accounts.members()) this.member(name)
  }

  member(account: string) {
    // Scope the opaque public directory to this installation and account.
    // In particular, never publish the workspace or browser session ID.
    const shareId = createHmac('sha256', this.#key)
      .update('stage-sharing\0')
      .update(account.toLowerCase())
      .digest('hex')
      .slice(0, 32)
    const existing = this.#stores.get(shareId)
    if (existing) return existing
    const files = {
      account,
      shareId,
      uploads: new Uploads(join(this.#directory, shareId + '.uploads'), this.#quota('uploads')),
      pastes: new Pastes(join(this.#directory, shareId + '.pastes'), this.#quota('pastes')),
    }
    this.#stores.set(shareId, files)
    return files
  }

  find(path: string) {
    const id = /^\/shared\/([a-f0-9]{32})\//.exec(path)?.[1]
    return id && this.#healthy ? this.#stores.get(id) : undefined
  }

  get available() {
    return this.#healthy
  }

  #quota(kind: keyof typeof budgets) {
    const { member, host } = budgets[kind]
    const pending = this.#pending[kind]
    return {
      ...member,
      reserve: (size: number) => {
        check(this.#healthy, 'Shared storage unavailable.', 503)
        let { bytes, count } = pending
        for (const store of this.#stores.values()) {
          const stats = store[kind].stats()
          check(!stats.cleanupFailed, 'Shared storage unavailable.', 503)
          bytes += stats.usage?.bytes ?? 0
          count += stats.usage?.count ?? 0
        }
        check(
          count < host.maxCount && bytes + size <= host.maxBytes,
          'Shared storage is full.',
          507,
        )
        // No await between counting and reserving. Concurrent publishers
        // on different accounts cannot both claim the last available slot.
        pending.bytes += size
        pending.count++
        return () => {
          pending.bytes -= size
          pending.count--
        }
      },
    }
  }

  async prune() {
    if (this.#pruning) return
    this.#pruning = true
    try {
      await mkdir(this.#directory, { recursive: true, mode: 0o700 })
      check((await lstat(this.#directory)).isDirectory(), 'Shared storage unavailable.', 503)
      const existing = new Set(await readdir(this.#directory))
      for (const { shareId, uploads, pastes } of this.#stores.values()) {
        if (existing.has(shareId + '.uploads')) await uploads.prune()
        if (existing.has(shareId + '.pastes')) await pastes.prune()
      }
      this.#healthy = true
    } catch {
      // Fail closed for sharing. A storage problem must not stop IRC.
      this.#healthy = false
      console.error('Could not clean up shared files. Will retry.')
    } finally {
      this.#pruning = false
    }
  }
}
