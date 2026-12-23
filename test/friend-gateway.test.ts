import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { test } from 'node:test'
import { peerPath } from '../contract.ts'
import { createStage } from '../demo/gateway.ts'
import { initializePeer } from '../scripts/friend-network.ts'
import { startFriends } from '../scripts/friend-service.ts'
import { friends, hosting } from '../server/hosting.ts'

test('the managed gateway only forwards the signed peer protocol and locks daemon selection', async (t) => {
  const root = mkdtempSync('/tmp/ghostlight-peer-gateway-')
  const host = 'chat.example.org'
  const target = 'irc.example.org'
  function dirs(prefix: string) {
    const create = (name: string) => {
      const path = root + '/' + prefix + name
      mkdirSync(path, { mode: 0o700 })
      return path
    }
    return {
      data: create('data'),
      runtime: create('runtime'),
      control: create('control'),
      status: create('status'),
    }
  }
  const home = dirs('west')
  const east = dirs('east')
  const name = host
  initializePeer(home.data + '/identity', ['peer', name, '1AA'])
  initializePeer(east.data + '/identity', ['peer', target, '2BB'])
  const server = await startFriends(
    { ...home, name, origin: 'https://' + name },
    {
      async exchange() {
        throw Error('unexpected exchange')
      },
      async probe() {
        return undefined
      },
    },
  )
  const site = createStage('https://' + host, undefined, '127.0.0.1', {
    control: home.control,
    friendStatus: home.status,
  })
  const remote = await startFriends(
    { ...east, name: target, origin: 'https://' + target },
    {
      async exchange(coordinator: string, payload: unknown) {
        assert.equal(coordinator, host)
        const result = await post(payload)
        assert.equal(result.status, 200)
        return result.data
      },
      async probe() {
        return undefined
      },
    },
  )
  t.after(async () => {
    await Promise.all([server.close(), remote.close(), site.close()])
    rmSync(root, { recursive: true, force: true })
  })
  site.server.listen(0, '127.0.0.1')
  await once(site.server, 'listening')
  const info = site.server.address()
  assert.ok(info && typeof info !== 'string')
  const port = info.port
  async function post(body: unknown, headers: Record<string, string> = {}, path = peerPath) {
    const req = request({
      host: '127.0.0.1',
      port,
      agent: false,
      method: 'POST',
      path,
      headers: { Host: host, 'Content-Type': 'application/json', ...headers },
    })
    req.end(JSON.stringify(body))
    const [response] = await once(req, 'response')
    const data = await new Response(response).json()
    return { status: response.statusCode, data }
  }
  const control = home.control + '/hosting.sock'
  const applicant = east.control + '/hosting.sock'
  assert.equal((await post({})).status, 404)
  await friends(control, { action: 'enable' })
  await friends(applicant, { action: 'enable' })
  writeFileSync(home.status + '/linking', '1\n')
  assert.equal((await hosting(control)).friends, true)
  await assert.rejects(hosting(control, { enabled: false, signup: false, daemon: 'ergo' }), {
    status: 409,
  })
  const mutation = { action: 'disable' }
  for (const header of ['Origin', 'Sec-Fetch-Site', 'Cookie', 'Authorization']) {
    assert.equal((await post(mutation, { [header]: 'bogus' })).status, 403)
  }
  assert.equal((await post(mutation, { Host: 'other.example.org' })).status, 403)
  assert.equal((await post(mutation, {}, peerPath + '?x')).status, 403)
  assert.equal((await post(mutation, {}, '/api/friends')).status, 403)
  assert.equal((await post(mutation)).status, 400)
  assert.equal((await post({ data: 'x'.repeat(65536) })).status, 413)
  assert.equal((await friends(control)).mode, 'alone')
  const result = await friends(applicant, { action: 'request', name })
  assert.equal(result.mode, 'pending')
  const [proposal] = (await friends(control)).proposals
  assert.equal(proposal.name, target)
  assert.equal(
    (await friends(control, { action: 'vote', id: proposal.id, yes: true })).mode,
    'member',
  )
  await remote.refresh()
  const approved = await friends(applicant)
  assert.deepEqual(
    approved.members.map((p) => p.name),
    [host],
  )
  await friends(control, { action: 'disable' })
  assert.equal((await post(mutation)).status, 400)
})
