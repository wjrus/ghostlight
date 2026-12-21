import { randomUUID } from 'node:crypto'
import type { Personal, PrivateNote } from '../contract.ts'
import { validNick } from '../irc-rules.ts'
import type { Database } from './database.ts'
import { fold } from './irc.ts'
import { open, seal } from './seal.ts'
import { check, integer, string, targetName } from './validation.ts'

function purpose(network: string, key: string, scope: string, version: string) {
  return JSON.stringify(['personal-note', network, key, scope, version])
}

export class PersonalStore {
  readonly #database: Database
  readonly #key: Buffer
  constructor(database: Database, key: Buffer) {
    this.#database = database
    this.#key = key
    database.db.exec(`
      CREATE TABLE IF NOT EXISTS personal_notes(
        network TEXT NOT NULL REFERENCES networks ON DELETE CASCADE,
        key TEXT NOT NULL, target TEXT NOT NULL, scope TEXT NOT NULL,
        message INTEGER REFERENCES messages ON DELETE CASCADE,
        version TEXT NOT NULL, content BLOB NOT NULL, updated INTEGER NOT NULL,
        PRIMARY KEY(network,key,scope)
      ) STRICT;
      CREATE INDEX IF NOT EXISTS personal_message ON personal_notes(message);
      CREATE TABLE IF NOT EXISTS snoozes(
        network TEXT NOT NULL, key TEXT NOT NULL, until INTEGER NOT NULL,
        PRIMARY KEY(network,key), FOREIGN KEY(network,key) REFERENCES chats(network,key) ON DELETE CASCADE
      ) STRICT;`)
  }

  blocked = (network: string, target: string, time: number) => {
    const key = fold(target, 'ascii')
    return !!this.#database.sql
      .get`SELECT 1 FROM snoozes WHERE network=${network} AND key=${key} AND until>${time}`
  }
  list(): Personal {
    const { sql } = this.#database
    return {
      snoozes:
        sql.all`SELECT s.network,c.target,s.until FROM snoozes s JOIN chats c USING(network,key) WHERE s.until>${Date.now()} AND c.hidden=0`.map(
          (r) => ({
            networkId: String(r.network),
            target: String(r.target),
            until: Number(r.until),
          }),
        ),
      notes: sql.all`SELECT * FROM personal_notes n WHERE NOT EXISTS(
        SELECT 1 FROM history_policy p WHERE p.network=n.network AND p.key=n.key AND p.sensitive=1)
        ORDER BY updated DESC`.map((row) => {
        const networkId = String(row.network),
          version = String(row.version),
          scope = String(row.scope)
        const content = open(
          this.#key,
          purpose(networkId, String(row.key), scope, version),
          row.content,
        )
        return {
          networkId,
          target: String(row.target),
          version,
          text: content,
          updated: Number(row.updated),
          kind: (row.message ? 'message' : scope) as PrivateNote['kind'],
          ...(row.message ? { messageId: Number(row.message) } : {}),
        }
      }),
    }
  }

  change(body: Record<string, unknown>) {
    const network = string(body.networkId, 'network', 100),
      target = targetName(body.target)
    const key = fold(target, 'ascii')
    const { sql } = this.#database
    return this.#database.transaction(() => {
      check(sql.get`SELECT 1 FROM networks WHERE id=${network}`, 'Network unavailable.', 404)
      check(
        !sql.get`SELECT 1 FROM history_policy WHERE network=${network} AND key=${key} AND sensitive=1`,
        'Unavailable for sensitive chats.',
        409,
      )
      const room = sql.get`SELECT 1 FROM chats WHERE network=${network} AND key=${key} AND hidden=0`
      if (body.kind === 'snooze') {
        check(room, 'Conversation unavailable.', 404)
        const until = integer(body.until)
        const now = Date.now()
        check(
          !until || (until > now && until <= now + 366 * 86400000),
          'Choose a time within the next year.',
        )
        sql.run`DELETE FROM snoozes WHERE until<=${now} OR (network=${network} AND key=${key})`
        if (until) sql.run`INSERT INTO snoozes VALUES(${network},${key},${until})`
      } else {
        const { kind, text } = body
        check(kind === 'chat' || kind === 'nick' || kind === 'message', 'Choose a note type.')
        const message = kind === 'message' ? integer(body.messageId, 1) : null
        const scope = message ? 'message:' + message : kind
        const version = string(body.version, 'note version', 40, 0)
        const saved = sql.get`SELECT version FROM personal_notes WHERE network=${network} AND key=${key} AND scope=${scope}`
        check(
          (saved?.version ?? '') === version,
          'This note changed. Reopen it before saving.',
          409,
        )
        check(
          typeof text === 'string' &&
            text.isWellFormed() &&
            !/[\x00-\x09\x0b-\x1f\x7f]/.test(text) &&
            text.length <= 2000,
          'Use up to 2,000 characters of plain text.',
        )
        if (!text.trim()) {
          sql.run`DELETE FROM personal_notes WHERE network=${network} AND key=${key} AND scope=${scope}`
        } else {
          check(
            kind === 'nick' ? validNick(target) : room || saved,
            'Conversation unavailable.',
            404,
          )
          if (message)
            check(
              sql.get`SELECT 1 FROM messages WHERE network=${network} AND key=${key} AND id=${message}`,
              'Message unavailable.',
              404,
            )
          check(
            saved || Number(sql.get`SELECT count(*) AS total FROM personal_notes`?.total) < 256,
            'Remove an older note first.',
          )
          const next = randomUUID()
          const data = seal(this.#key, purpose(network, key, scope, next), text.trim())
          sql.run`INSERT INTO personal_notes(network,key,target,scope,message,version,content,updated)
            VALUES (${network},${key},${target},${scope},${message},${next},${data},${Date.now()})
            ON CONFLICT(network,key,scope) DO UPDATE SET version=excluded.version,content=excluded.content,updated=excluded.updated`
        }
      }
      return this.list()
    })
  }
}
