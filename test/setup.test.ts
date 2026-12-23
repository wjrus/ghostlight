import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createOwner, registerSetup, writeSetup } from '../server/owner.ts'
import { fixture, origin } from './fixture.ts'

function setupCode(html: string, url: string) {
  const code = /#setup=([A-Za-z0-9_-]{43})"/.exec(html)?.[1]
  assert.ok(code && html.includes('href="' + url + '/#setup=' + code + '"'))
  assert.ok(html.includes('<code>' + code + '</code>'))
  return code
}

function terminal() {
  const input = Object.assign(new PassThrough(), {
    isTTY: true,
    isRaw: false,
    setRawMode(value: boolean) {
      this.isRaw = value
      return this
    },
  })
  const output = {
    isTTY: true,
    text: '',
    write(text: string) {
      if (text.endsWith(': ')) assert.ok(input.isRaw, 'Disable echo before prompting')
      this.text += text
    },
  }
  return { input, output }
}

test('interactive creation rejects extra arguments and redirected input or output', async (t) => {
  const script = fileURLToPath(new URL('../server/owner.ts', import.meta.url))
  const app = await fixture()
  t.after(app.stop)
  const marker = 'synthetic-invalid-input'
  for (const args of [[], [marker]]) {
    const result = spawnSync(process.execPath, [script, '--create', ...args], {
      input: marker + '\n',
      encoding: 'utf8',
    })
    assert.equal(result.status, 1)
    assert.ok(!result.stdout && !result.stderr.includes(marker))
    assert.match(result.stderr, args.length ? /Usage/ : /interactive terminal/)
  }
  const { input, output } = terminal()
  output.isTTY = false
  await assert.rejects(createOwner(app.store, input, output, origin), /interactive terminal/)
  assert.equal(output.text, '')
  assert.equal(input.isRaw, false)
  output.isTTY = true
  await assert.rejects(createOwner(app.store, input, output, origin + '/path'), /ORIGIN/)
  assert.equal(output.text, '')
  assert.equal(input.isRaw, false)
})

test('creating the owner clears the setup link, records the event and leaves sign-in to the browser', async (t) => {
  const app = await fixture()
  t.after(app.stop)
  const { input, output } = terminal()
  const creation = createOwner(app.store, input, output, origin)
  assert.ok(input.isRaw)
  input.write(app.password + '\r' + app.password + '\r')
  await creation
  assert.equal(input.isRaw, false)
  assert.ok(!output.text.includes(app.password))
  assert.match(output.text, /New owner password.*\nConfirm password.*\nOwner account created/)
  assert.ok(output.text.endsWith('Sign in at ' + origin + '\n'))
  assert.equal(app.store.sql.get`SELECT setup_hash FROM owner`?.setup_hash, null)
  assert.equal(app.store.sql.get`SELECT count(*) AS n FROM sessions`?.n, 0)
  const log = app.store.sql.all`SELECT event,device FROM access_log`
  assert.equal(log.length, 1)
  assert.equal(log[0].event, 'Account created')
  assert.equal(log[0].device, 'Server terminal')
  assert.deepEqual((await app.http('session')).json, { authenticated: false, needsSetup: false })
  assert.equal((await app.http('setup', { code: app.code, password: app.password })).status, 409)
  assert.equal((await app.http('login', { password: app.password })).status, 200)
  const retry = terminal()
  await assert.rejects(
    createOwner(app.store, retry.input, retry.output, origin),
    /already completed/,
  )
  assert.equal(retry.output.text, '')
})

test('cancellation, incomplete input, mismatches and weak passwords restore echo and preserve setup', async (t) => {
  const app = await fixture()
  t.after(app.stop)
  for (const [keys, expected] of [
    ['\x04', /cancelled/],
    [app.password + '\r\x03', /cancelled/],
    [app.password + '\rdifferent\r', /do not match/],
    ['short\rshort\r', /at least 12/],
    [undefined, /cancelled/],
  ] as const) {
    const { input, output } = terminal()
    const creation = createOwner(app.store, input, output, origin)
    if (keys) input.write(keys)
    else input.end(app.password + '\r' + app.password)
    await assert.rejects(creation, expected)
    assert.ok(!output.text.includes(app.password))
    assert.equal(input.isRaw, false)
  }
  await app.login()
})

test('browser setup winning during a terminal prompt keeps its password and session', async (t) => {
  const app = await fixture()
  t.after(app.stop)
  const { input, output } = terminal()
  const creation = createOwner(app.store, input, output, origin)
  const cookie = await app.login()
  const other = app.password + '-other'
  input.write(other + '\r' + other + '\r')
  await assert.rejects(creation, /already completed/)
  assert.equal(
    app.store.sql.get`SELECT count(*) AS n FROM access_log WHERE event='Account created'`?.n,
    1,
  )
  assert.equal((await app.http('state', undefined, cookie)).status, 200)
  assert.equal((await app.http('login', { password: app.password })).status, 200)
})

test('a failed access log write rolls back terminal setup', async (t) => {
  const app = await fixture()
  t.after(app.stop)
  app.store.db.exec(`CREATE TRIGGER fail BEFORE INSERT ON access_log
    BEGIN SELECT RAISE(ABORT, 'Synthetic write failure'); END`)
  const { input, output } = terminal()
  const creation = createOwner(app.store, input, output, origin)
  input.write(app.password + '\r' + app.password + '\r')
  await assert.rejects(creation, /Synthetic write failure/)
  app.store.db.exec('DROP TRIGGER fail')
  await app.login()
})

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
  const directory = mkdtempSync(join(tmpdir(), 'ghostlight-setup-'))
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
