import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { ScriptInfo } from '../contract.ts'
import { Store } from '../server/store.ts'
import { fixture } from './fixture.ts'

const name = 'fixture.epic'

test('previous scripts stay encrypted, bounded and separate from the active library', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'ghostlight-script-history-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const path = join(directory, 'test.sqlite')
  const key = randomBytes(32)
  const store = new Store(path, key)
  const versions: ScriptInfo[] = []
  let updatedAt = 0
  for (let i = 0; i < 13; i++) {
    const content = 'echo synthetic-revision-' + i
    const saved = store.saveScript({ name, autoload: i % 2 === 0, updatedAt, content })
    assert.ok(saved.updatedAt > updatedAt)
    versions.push(saved)
    updatedAt = saved.updatedAt
  }
  assert.deepEqual(store.scriptVersions(name), versions.slice(2, -1).reverse())
  assert.equal(store.sql.get`SELECT count(*) AS n FROM script_versions`?.n, 10)
  assert.throws(() => store.script(name, versions[1].updatedAt), /not found/)
  store.close()
  assert.ok(!readFileSync(path).includes('synthetic-revision-'))
  const reopened = new Store(path, key)
  t.after(() => reopened.close())
  const prior = reopened.script(name, versions[9].updatedAt)
  assert.deepEqual(prior, { ...versions[9], content: 'echo synthetic-revision-9' })
  assert.deepEqual(reopened.allScripts(), [
    { ...versions[12], content: 'echo synthetic-revision-12' },
  ])
  assert.throws(() => reopened.saveScript(prior), /changed elsewhere/)
  const restored = reopened.saveScript({ ...prior, updatedAt })
  assert.equal(reopened.script(name).content, prior.content)
  assert.equal(reopened.scriptVersions(name)[0].updatedAt, updatedAt)
  reopened.deleteScript(name, restored.updatedAt)
  assert.throws(() => reopened.scriptVersions(name), /not found/)
  assert.equal(reopened.sql.get`SELECT count(*) AS n FROM script_versions`?.n, 0)
})

test('revision endpoints require a login and never include script text in the listing', async (t) => {
  const app = await fixture()
  t.after(app.stop)
  const cookie = await app.login()
  const script = { name, content: 'echo synthetic-earlier', autoload: false }
  const path = 'script-versions?name=' + name
  const first = (await app.http('script', script, cookie)).json as ScriptInfo
  const revision = 'script?name=' + name + '&updatedAt=' + first.updatedAt
  assert.deepEqual((await app.http(path, undefined, cookie)).json, { versions: [] })
  assert.equal(
    (
      await app.http(
        'script',
        { ...script, content: 'echo new', updatedAt: first.updatedAt },
        cookie,
      )
    ).status,
    200,
  )
  for (const route of [path, revision]) assert.equal((await app.http(route)).status, 401)
  assert.deepEqual((await app.http(path, undefined, cookie)).json, { versions: [first] })
  assert.deepEqual((await app.http(revision, undefined, cookie)).json, { ...script, ...first })
  assert.equal((await app.http('script-versions?name=../invalid', undefined, cookie)).status, 400)
  assert.equal(
    (await app.http('script?name=' + name + '&updatedAt=1', undefined, cookie)).status,
    404,
  )
})
