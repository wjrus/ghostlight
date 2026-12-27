import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Trial } from '../contract.ts'
import manifest from '../package.json' with { type: 'json' }
import { fixture } from './fixture.ts'

test('draft script loads on a fresh disposable EPIC5 and never reaches a live network', async (t) => {
  const app = await fixture()
  t.after(app.stop)
  const cookie = await app.login()
  const body = {
    content:
      'alias wave {me waves to $*}\neval echo synthetic-load $GHOSTLIGHT_VERSION $GHOSTLIGHT_COMMIT',
    inputs: ['/wave Bob', 'local sample'],
  }
  assert.equal((await app.http('trial', body)).status, 401)
  assert.equal((await app.http('trial', { ...body, inputs: ['hello\n/quit'] }, cookie)).status, 400)
  const run = async (content: string, inputs: string[]) => {
    const reply = await app.http('trial', { content, inputs }, cookie)
    assert.equal(reply.status, 200)
    return reply.json as Trial
  }
  const first = await run(body.content, body.inputs)
  assert.equal(first.stopped, 'complete')
  assert.equal(first.errors, 0)
  assert.ok(
    first.lines.some(
      (row) =>
        row.kind === 'display' &&
        row.text === `synthetic-load ${manifest.version} abcdef0123456789abcdef0123456789abcdef01`,
    ),
  )
  assert.ok(
    first.lines.some(
      (row) => row.kind === 'wire' && row.text === 'PRIVMSG #lab :\u0001ACTION waves to Bob\u0001',
    ),
  )
  assert.ok(
    first.lines.some((row) => row.kind === 'wire' && row.text === 'PRIVMSG #lab :local sample'),
  )
  const clean = await run('echo second-test', ['/wave Bob'])
  assert.ok(!clean.lines.some((row) => row.text.includes('waves to Bob')))
  const broken = await run('alias broken {echo missing brace', [])
  assert.equal(broken.errors, 1)
  assert.equal(broken.line, 1)
  assert.equal(app.store.allScripts().length, 0)
  assert.equal(app.store.networks().length, 0)
  assert.equal(app.store.sql.get`SELECT count(*) AS n FROM messages`?.n, 0)
})
