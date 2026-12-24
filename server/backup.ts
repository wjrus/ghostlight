import type { IncomingMessage, ServerResponse } from 'node:http'
import { MAX_BACKUP_BYTES, displayDefaults } from '../contract.ts'
import { backupStatus, canRestore, collect, contents, restore, type Stores } from './backup-data.ts'
import { badFile, decryptBackup, encryptBackup, passphrase, tooLarge } from './backup-file.ts'
import { bodyOf, bytesOf, contentType, json } from './json.ts'
import type { PreparedSettings } from './portable.ts'
import type { SessionClient } from './session-client.ts'
import { check, HttpError, object } from './validation.ts'

const metadataLimit = 8192
const settingsLimit = 4 * 1024 * 1024
const decode = new TextDecoder('utf-8', { fatal: true })

export function backups(stores: Stores, sessions: SessionClient, reloaded: () => void) {
  const { database } = stores
  database.db.exec(`CREATE TABLE IF NOT EXISTS backup_status(
   id INTEGER PRIMARY KEY CHECK(id=1),exported INTEGER NOT NULL DEFAULT 0, restored INTEGER NOT NULL DEFAULT 0
 ) STRICT;
 INSERT OR IGNORE INTO backup_status(id) VALUES(1);`)
  let busy = false
  return async function handle(
    request: IncomingMessage,
    response: ServerResponse,
    session: string,
    importing: boolean,
    authorize: (password: unknown) => Promise<void>,
    active: () => boolean,
  ) {
    if (request.method !== 'POST') {
      check(!importing, 'Not found.', 404)
      return json(response, { ...backupStatus(database), canRestore: canRestore(database) })
    }
    function ensureActive() {
      check(!response.destroyed && active(), 'Sign in to continue.', 401)
    }
    async function privateCall<T>(
      path: 'export' | 'prepare' | 'adopt',
      payload?: Record<string, unknown>,
    ): Promise<T> {
      ensureActive()
      const reply = await sessions.request('/portable/' + path, session, payload)
      const data = await bytesOf(reply, settingsLimit)
      ensureActive()
      check(reply.statusCode !== 409, 'Restore requires an empty installation.', 409)
      check(reply.statusCode !== 400, badFile)
      check(reply.statusCode === 200, 'Settings service unavailable.', 503)
      return JSON.parse(decode.decode(data)) as T
    }
    check(!busy, 'A backup operation is in progress.', 429)
    busy = true
    let plain: Buffer | undefined
    try {
      if (!importing) {
        const body = await bodyOf(request, metadataLimit)
        await authorize(body.password)
        const phrase = passphrase(body.passphrase)
        check(phrase !== body.password, 'Choose a different passphrase for backups.')
        check(typeof body.history === 'boolean', 'Choose whether to include history.')
        const settings = await privateCall<Record<string, unknown>>('export')
        plain = collect(stores, settings, body.history)
        const file = await encryptBackup(plain, phrase, MAX_BACKUP_BYTES)
        ensureActive()
        database.sql.run`UPDATE backup_status SET exported=${Date.now()} WHERE id=1`
        response.writeHead(200, {
          'Content-Type': 'application/octet-stream',
          'Content-Disposition': 'attachment; filename="ghostlight-backup.ghostlight"',
          'Content-Length': file.byteLength,
        })
        response.end(file)
        return
      }
      // A small JSON line precedes the opaque file. Keep credentials out of
      // URLs and headers and avoid expanding the file to base64.
      check(contentType(request) === 'application/octet-stream', 'Expected a backup file.', 415)
      const data = await bytesOf(request, MAX_BACKUP_BYTES + metadataLimit)
      const end = data.indexOf(10)
      check(end > 0 && end < metadataLimit, badFile)
      const file = data.subarray(end + 1)
      check(file.length <= MAX_BACKUP_BYTES, tooLarge, 413)
      let body: Record<string, unknown>
      try {
        body = object(JSON.parse(decode.decode(data.subarray(0, end))))
      } catch {
        throw new HttpError(400, badFile)
      }
      await authorize(body.password)
      check(body.confirm === 'RESTORE', 'Confirm the restore.')
      check(canRestore(database), 'Restore requires an empty installation.', 409)
      plain = await decryptBackup(file, passphrase(body.passphrase))
      const source = contents(plain)
      const settings = object(source.header.settings)
      check(Buffer.byteLength(JSON.stringify(settings)) <= settingsLimit, badFile)
      const display = object(object(settings.preferences).display)
      check(
        Object.keys(display).every((key) => Object.hasOwn(displayDefaults, key)),
        badFile,
      )
      const prepared = await privateCall<PreparedSettings>('prepare', settings)
      restore(stores, source, prepared, () => !response.destroyed && active())
      reloaded()
      // The commit is durable even if the socket drops. The next session
      // request or IRC startup reconciles all offline profiles.
      const loaded = await privateCall('adopt').then(
        () => true,
        () => false,
      )
      json(response, { ok: true, loaded })
    } finally {
      plain?.fill(0)
      busy = false
    }
  }
}
