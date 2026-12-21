import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { registerSetup, writeSetup } from '../server/owner.ts'
import { fixture, origin } from './fixture.ts'

function setupCode(html: string, url: string) {
  const code = /#setup=([A-Za-z0-9_-]{43})"/.exec(html)?.[1]
  assert.ok(code && html.includes('href="' + url + '/#setup=' + code + '"'))
  assert.ok(html.includes('<code>' + code + '</code>'))
  return code
}

test('Docker setup writes the page after registration and reissuing invalidates older links', async (t) => {
  const app = await fixture()
  t.after(app.stop)
  const url = 'http://localhost:8787'
  const codes: string[] = []
  const output = {
    write(html: string) {
      const code = setupCode(html, url)
      const digest = createHash('sha256').update(code).digest('hex')
      assert.ok(app.store.sql.get`SELECT setup_hash FROM owner`?.setup_hash === digest)
      codes.push(code)
    },
  }
  const setup = (code: string) => app.http('setup', { code, password: app.password })
  writeSetup(app.store.db, url, output)
  writeSetup(app.store.db, url, output)
  assert.equal(codes.length, 2)
  assert.equal((await setup(app.code)).status, 403)
  assert.equal((await setup(codes[0])).status, 403)
  assert.equal((await setup(codes[1])).status, 200)
  assert.throws(() => writeSetup(app.store.db, url, output), /already completed/)
  assert.throws(() => registerSetup(app.store.db, '0'.repeat(64)), /already completed/)
  assert.equal(codes.length, 2)
  assert.equal(app.store.sql.get`SELECT setup_hash FROM owner`?.setup_hash, null)
})

test('terminal output, invalid origins and malformed digests leave the previous link usable', async (t) => {
  const app = await fixture()
  t.after(app.stop)
  let written = false
  const output = {
    write: () => {
      written = true
    },
  }
  assert.throws(() => writeSetup(app.store.db, origin, { ...output, isTTY: true }), /Redirect/)
  for (const url of ['', 'http://example.org', origin + '/path', origin + '#fragment'])
    assert.throws(() => writeSetup(app.store.db, url, output))
  assert.throws(() => registerSetup(app.store.db, app.code), /SHA-256/)
  assert.equal(written, false)
  await app.login()
})

test('remote setup keeps the link in a new private file and pipes only a usable digest', async (t) => {
  const app = await fixture()
  t.after(app.stop)
  const directory = mkdtempSync(join(tmpdir(), 'epic-setup-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const file = join(directory, 'start.html')
  const script = fileURLToPath(new URL('../scripts/make-setup.ts', import.meta.url))
  const make = () => spawnSync(process.execPath, [script, origin, file], { encoding: 'utf8' })
  const result = make()
  assert.equal(result.status, 0)
  assert.ok(/^[a-f0-9]{64}\n$/.test(result.stdout))
  assert.equal(statSync(file).mode & 0o777, 0o600)
  const retry = make()
  assert.notEqual(retry.status, 0)
  assert.ok(!retry.stdout)
  const code = setupCode(readFileSync(file, 'utf8'), origin)
  assert.ok(!result.stderr.includes(code) && !retry.stderr.includes(code))
  registerSetup(app.store.db, result.stdout.trim())
  assert.equal((await app.http('setup', { code, password: app.password })).status, 200)
})
