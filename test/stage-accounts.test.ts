import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { test, type TestContext } from 'node:test'
import { Accounts } from '../demo/accounts.ts'
import { Database } from '../server/database.ts'

const ip = '192.0.2.1'
const other = '192.0.2.2'
const password = randomBytes(24).toString('hex')

function fixture(t: TestContext) {
  const directory = mkdtempSync('/tmp/ghostlight-stage-')
  const path = directory + '/stage.sqlite'
  let accounts = new Accounts(path)
  t.after(() => {
    accounts.close()
    rmSync(directory, { recursive: true, force: true })
  })
  function reopen() {
    accounts.close()
    accounts = new Accounts(path)
    return accounts
  }
  return { accounts, path, reopen }
}

test('Existing hosts keep UnrealIRCd and both hosting switches until the owner changes them', (t) => {
  const { path, accounts, reopen } = fixture(t)
  const previous = new Database(path)
  try {
    previous.sql.run`INSERT INTO stage_settings VALUES (1,1,0)`
    assert.deepEqual(accounts.settings(), { enabled: true, signup: false, daemon: 'unrealircd' })
    accounts.configure(false, true, 'inspircd')
    const saved = reopen()
    assert.deepEqual(saved.settings(), { enabled: false, signup: true, daemon: 'inspircd' })
    previous.sql.run`UPDATE stage_daemon SET name='unknown' WHERE id=1`
    assert.throws(() => saved.settings(), { status: 503 })
  } finally {
    previous.close()
  }
})

test('Stage registration takes a live snapshot and keeps account names unique across restarts', async (t) => {
  const { accounts, path, reopen } = fixture(t)
  const name = 'Alice_1-Test'
  let snapshot = '{}'
  const pending = accounts.register(ip, name, password, () => snapshot)
  snapshot = JSON.stringify({ channels: ['#stage'], messages: ['hello'] })
  await assert.rejects(accounts.login(other, name, password), { status: 429 })
  assert.deepEqual(await pending, { name, snapshot })
  await assert.rejects(
    accounts.register(other, name.toUpperCase(), password, () => '{}'),
    { status: 409 },
  )
  const db = new Database(path)
  try {
    const row = db.sql.get`SELECT password FROM stage_accounts WHERE name=${name}`
    assert.ok(row && /^[0-9a-f]{32}:[0-9a-f]{128}$/.test(String(row.password)))
  } finally {
    db.close()
  }
  const saved = reopen()
  assert.equal(saved.allowNick(name.toLowerCase()), false)
  assert.equal(saved.allowNick(name, 'Other'), false)
  assert.equal(saved.allowNick(name.toLowerCase(), name), true)
  assert.equal(saved.allowNick('FreeNick'), true)
  assert.deepEqual(await saved.login(other, name.toLowerCase(), password), { name, snapshot })
  const login = saved.login(ip, name, password)
  snapshot = JSON.stringify({ channels: ['#stage', '#radio'], messages: ['hello', 'hi'] })
  saved.save(name, snapshot)
  assert.deepEqual(await login, { name, snapshot })
  const incorrect = { status: 401, message: 'Incorrect nickname or password.' }
  await assert.rejects(saved.login(ip, name, 'incorrect'), incorrect)
  await assert.rejects(saved.login(ip, 'Unknown', password), incorrect)
})

test('Failed guest handoff leaves no partial account and oversized saves preserve prior data', async (t) => {
  const { accounts, reopen } = fixture(t)
  const name = 'Alice'
  await assert.rejects(
    accounts.register(ip, name, password, () => {
      throw new Error('Guest expired')
    }),
    /Guest expired/,
  )
  assert.throws(() => accounts.save(name, '{}'), { status: 409 })
  const limit = 'é'.repeat(512 * 1024)
  await assert.rejects(
    accounts.register(ip, name, password, () => limit + 'x'),
    { status: 413 },
  )
  await accounts.register(ip, name, password, () => '{}')
  accounts.save(name, limit)
  assert.throws(() => accounts.save(name, limit + 'x'), { status: 413 })
  assert.ok((await reopen().login(ip, name, password)).snapshot === limit)
})

test('Stage rejects invalid or reserved nicknames and enforces the owner password rules', async (t) => {
  const { accounts } = fixture(t)
  for (const name of [
    null,
    'Ab',
    'A'.repeat(25),
    '1Alice',
    'A li',
    'A\nB',
    'Álice',
    'Ghost0123ABcD',
    'nickSERV',
    'Admin',
  ]) {
    await assert.rejects(
      accounts.register(ip, name, password, () => '{}'),
      { status: 400 },
    )
  }
  await assert.rejects(
    accounts.register(other, 'Alice', '🍁'.repeat(11), () => '{}'),
    /at least 12/,
  )
  await assert.rejects(
    accounts.register(other, 'Alice', 'x'.repeat(513), () => '{}'),
    /Invalid password/,
  )
})

test('Stage limits registration and login together per address and expires old attempts', async (t) => {
  const { accounts } = fixture(t)
  t.mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 })
  for (let i = 0; i < 10; i++)
    await assert.rejects(accounts.login(ip, '!', password), { status: 400 })
  await assert.rejects(
    accounts.register(ip, 'Alice', password, () => '{}'),
    { status: 429 },
  )
  await assert.rejects(accounts.login(other, '!', password), { status: 400 })
  t.mock.timers.tick(300_000)
  await assert.rejects(accounts.login(ip, '!', password), { status: 400 })
})

test('Only active Stage accounts restart, and pausing stores the final snapshot', async (t) => {
  const { accounts, reopen } = fixture(t)
  const first = await accounts.register(ip, 'Alice', password, () => 'one')
  const second = await accounts.register(other, 'Bob', password, () => 'two')
  assert.deepEqual(accounts.resume(), [first, second])
  accounts.save(first.name, 'paused', false)
  const saved = reopen()
  assert.deepEqual(saved.resume(), [second])
  const paused = await saved.login(other, 'alice', password)
  assert.deepEqual(paused, { name: first.name, snapshot: 'paused' })
  assert.deepEqual(saved.resume(), [second])
  saved.save(first.name, 'online')
  assert.deepEqual(reopen().resume(), [{ name: first.name, snapshot: 'online' }, second])
})

test('Stage caps durable accounts independently of the live guest count', async (t) => {
  const { accounts, path } = fixture(t)
  const db = new Database(path)
  try {
    db.transaction(() => {
      for (let i = 0; i < 255; i++) {
        db.sql
          .run`INSERT INTO stage_accounts (name, password, active, snapshot) VALUES (${'User' + i}, 'unused', 1, '{}')`
      }
    })
  } finally {
    db.close()
  }
  assert.equal(accounts.resume().length, 16)
  await accounts.register(ip, 'Last', password, () => '{}')
  await assert.rejects(
    accounts.register(ip, 'Full', password, () => '{}'),
    { status: 409 },
  )
})
