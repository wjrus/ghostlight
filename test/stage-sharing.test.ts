import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { MAX_PASTE_BYTES } from '../contract.ts'
import { MemberSharing } from '../demo/sharing.ts'

const text = Buffer.from('One line')
const active = () => true

async function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'ghostlight-shared-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const key = randomBytes(32)
  const names = ['Camp', 'Hike', 'Lake', 'River', 'Map', 'Compass']
  async function open() {
    const files = new MemberSharing(root, key, {
      members: () => names.map((name) => ({ name, banned: false })),
    })
    await files.prune()
    return files
  }
  return { files: await open(), root, open, names }
}

test('member quotas isolate images and pastes, including after restart and automatic cleanup', async (t) => {
  const { files, root, open } = await fixture(t)
  const first = files.member('Camp')
  const second = files.member('Hike')
  assert.match(first.shareId, /^[a-f0-9]{32}$/)
  assert.notEqual(first.shareId, second.shareId)
  assert.equal(files.member('CAMP'), first)
  const full = Buffer.alloc(MAX_PASTE_BYTES, 97)
  for (let i = 0; i < 8; i++) await first.pastes.save(full, 1, active)
  await assert.rejects(first.pastes.save(text, 1, active), { status: 507 })
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABAQAAAAA3bvkkAAAACklEQVQI12NoAAAAggCB3UNq9AAAAABJRU5ErkJggg==',
    'base64',
  )
  const name = await first.uploads.save(png, 'image/png', 1, active)
  await assert.rejects(second.uploads.expire(name, active), { status: 404 })
  await second.pastes.save(text, 1, active)
  const restarted = await open()
  const found = restarted.find('/shared/' + first.shareId + '/' + name)
  assert.ok(found && found.account === 'Camp')
  assert.equal((await found.uploads.list())[0].name, name)
  assert.equal((await found.pastes.list()).length, 8)
  await assert.rejects(found.pastes.save(text, 1, active), { status: 507 })
  const [old] = await found.pastes.list()
  const past = new Date(Date.now() - 3601_000)
  utimesSync(join(root, first.shareId + '.pastes', old.name + '.1h'), past, past)
  await restarted.prune()
  assert.equal((await found.pastes.list()).length, 7)
  await found.pastes.save(text, 1, active)
})

test('host quota counts offline members and serializes concurrent claims on the last slot', async (t) => {
  const { files, names, open } = await fixture(t)
  for (const name of names.slice(0, 4)) {
    const member = files.member(name)
    for (let i = 0; i < 64; i++) await member.pastes.save(text, 24, active)
    await assert.rejects(member.pastes.save(text, 24, active), { status: 507 })
  }
  const restarted = await open()
  const first = restarted.member('Camp').pastes
  const next = restarted.member('Map').pastes
  const last = restarted.member('Compass').pastes
  await assert.rejects(next.save(text, 1, active), { status: 507 })
  await first.expire((await first.list())[0].name, active)
  await assert.rejects(
    next.save(text, 1, () => false),
    { status: 401 },
  )
  const results = await Promise.allSettled([next.save(text, 1, active), last.save(text, 1, active)])
  assert.equal(results.filter((item) => item.status === 'fulfilled').length, 1)
  assert.equal(results.find((item) => item.status === 'rejected')?.reason.status, 507)
})
