import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { test, type TestContext } from 'node:test'

function fixture(t: TestContext) {
  const dir = mkdtempSync('/tmp/ghostlight-links-')
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  function run(id: string, args: string[], success = true) {
    const r = spawnSync(process.execPath, ['scripts/friends.ts', ...args], {
      encoding: 'utf8',
      env: { ...process.env, GHOSTLIGHT_FRIENDS_DIR: dir + '/' + id },
      timeout: 15000,
    })
    assert.equal(r.status, success ? 0 : 1, r.stderr)
    assert.ok(!/PRIVATE KEY|cloak-keys|Gl1[a-f0-9]{80}/.test(r.stdout + r.stderr))
    return r.stdout
  }
  const config = (id: string) => readFileSync(dir + '/' + id + '/links.conf', 'utf8')
  return { dir, run, config }
}

test('a hub approves independent TLS identities, distributes cloaks only to the recipient and revokes one friend', (t) => {
  const { run, dir, config } = fixture(t)
  const hub = run('hub', ['init', 'hub', 'hub.example.test', '1AB'])
  const first = run('east', ['init', 'leaf', 'east.example.test', '2AB'])
  run('west', ['init', 'leaf', 'west.example.test', '3AB'])
  const request = dir + '/east/request.json'
  const invite = dir + '/invite.json'
  const show = run('hub', ['inspect', request])
  assert.ok(first.includes(show.replace('request', 'leaf')))
  run('hub', ['approve', 'east.example.test', request, invite])
  assert.ok(hub.includes(run('east', ['inspect', invite]).replace('invitation', 'hub')))
  run('west', ['join', 'hub.example.test', invite], false)
  run('east', ['join', 'other.example.test', invite], false)
  run('east', ['join', 'hub.example.test', invite, '70000'], false)
  run('east', ['join', 'hub.example.test', invite, '7690'])
  run('hub', ['approve', 'west.example.test', dir + '/west/request.json', dir + '/second.json'])
  run('west', ['join', 'hub.example.test', dir + '/second.json'])
  assert.ok(config('hub').includes('serversonly;'))
  assert.ok(config('hub').includes('link east.example.test'))
  assert.ok(config('hub').includes('link west.example.test'))
  assert.ok(!config('east').includes('serversonly'))
  assert.ok(config('east').includes('port 7690; options { tls; autoconnect; }'))
  assert.ok(config('west').includes('port 6900; options { tls; autoconnect; }'))
  assert.ok(config('east').includes(hub.trim().split(' ').at(-1)!))
  assert.ok(config('hub').includes(first.trim().split(' ').at(-1)!))
  const cloaks = config('hub').match(/Gl1[a-f0-9]{80}/g) ?? []
  assert.equal(new Set(cloaks).size, 3)
  for (const key of cloaks) {
    assert.ok(config('west').includes(key) && config('east').includes(key))
    assert.ok(!readFileSync(invite, 'utf8').includes(key))
    assert.ok(!readFileSync(request, 'utf8').includes(key))
  }
  for (const file of ['hub', 'hub/key.pem', 'east/links.conf', 'hub/state.json', 'invite.json'])
    assert.equal(statSync(dir + '/' + file).mode & 0o077, 0)
  run('hub', ['remove', 'east.example.test'])
  assert.ok(!config('hub').includes('east.example.test'))
  assert.ok(run('hub', ['show']).includes('west.example.test'))
  run('east', ['remove', 'hub.example.test'])
  assert.ok(
    !config('east').includes('link hub.example.test') &&
      cloaks.every((key) => !config('east').includes(key)),
  )
})

test('invalid identities, collisions, incompatible files and concurrent edits never change link configuration', (t) => {
  const { run, dir, config } = fixture(t)
  run('bad', ['init', 'leaf', 'bad.test"; include "extra', '1AA'], false)
  run('bad', ['init', 'leaf', 'invalid.example.test', 'A00'], false)
  run('hub', ['init', 'hub', 'hub.example.test', '1AA'])
  run('leaf', ['init', 'leaf', 'leaf.example.test', '1AA'])
  const before = config('hub')
  const file = dir + '/leaf/request.json'
  const data = JSON.parse(readFileSync(file, 'utf8'))
  const approve = ['approve', 'leaf.example.test', file, dir + '/invite.json']
  run('hub', approve, false)
  for (const change of [
    { sid: '1";' },
    { key: 'wrong' },
    { name: 'hub.example.test' },
    { name: 'leaf.example.test\n' },
    { name: '*.example.test' },
  ]) {
    writeFileSync(
      file,
      JSON.stringify({ ...data, server: { ...data.server, sid: '2AA', ...change } }),
    )
    run('hub', approve, false)
  }
  writeFileSync(file, JSON.stringify({ ...data, protocol: 'unrecognized' }))
  run('hub', approve, false)
  writeFileSync(dir + '/hub/.updating', '')
  run('hub', ['show'], false)
  assert.ok(config('hub') === before)
})
