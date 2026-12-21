import assert from 'node:assert/strict'
import { EventEmitter, once } from 'node:events'
import { request, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { createInterface } from 'node:readline'
import { PassThrough } from 'node:stream'
import { test } from 'node:test'
import type { Auth } from '../server/auth.ts'
import { Events } from '../server/events.ts'
import { fixture, origin } from './fixture.ts'

async function open(server: Server, cookie: string, cursor?: string) {
  const req = request({
    host: '127.0.0.1',
    port: (server.address() as AddressInfo).port,
    path: '/api/events?sync=1&cursor=new',
    headers: {
      Host: new URL(origin).host,
      Cookie: cookie,
      Origin: origin,
      ...(cursor ? { 'Last-Event-ID': cursor } : {}),
    },
  })
  req.end()
  const [response] = (await once(req, 'response')) as [IncomingMessage]
  assert.equal(response.statusCode, 200)
  const events = createInterface({ input: response })[Symbol.asyncIterator]()
  async function read(type: string) {
    let header = (await events.next()).value ?? ''
    const id = header.startsWith('id: ') ? header.slice(4) : undefined
    if (id) header = (await events.next()).value ?? ''
    assert.equal(header, 'event: ' + type)
    const data = (await events.next()).value ?? ''
    assert.match(data, /^data: /)
    assert.equal((await events.next()).value, '')
    return { id, value: JSON.parse(data.slice(6)) }
  }
  return { response, read }
}

test(
  'browser resumes ordered deltas only in its own live session',
  { timeout: 8000 },
  async (t) => {
    const { http, login, stop, server, password } = await fixture()
    t.after(stop)
    assert.equal((await http('stream-key')).status, 401)
    const cookie = await login()
    const second = (await http('login', { password })).cookie
    const { key } = (await http('stream-key', undefined, cookie)).json as { key: string }
    assert.match(key, /^[a-f0-9]{64}$/)
    assert.ok(!cookie.includes(key))
    assert.deepEqual((await http('stream-key', undefined, cookie)).json, { key })
    assert.notDeepEqual((await http('stream-key', undefined, second)).json, { key })

    const initial = await open(server, cookie)
    assert.deepEqual((await initial.read('stream')).value, { key, resumed: false })
    const { id } = await initial.read('state')
    assert.ok(id)
    initial.response.destroy()
    const other = await open(server, second, id)
    assert.equal((await other.read('stream')).value.resumed, false)
    assert.notEqual((await other.read('state')).id, id)
    assert.equal(
      (await http('preferences', { display: { linkPreviews: false } }, second)).status,
      200,
    )
    assert.equal((await other.read('sync')).value.preferences.display.linkPreviews, false)
    const resumed = await open(server, cookie, id)
    assert.deepEqual((await resumed.read('stream')).value, { key, resumed: true })
    const delta = await resumed.read('sync')
    assert.equal(delta.value.preferences.display.linkPreviews, false)
    assert.equal(delta.id, id.replace(/\.1$/, '.2'))
    assert.equal((await http('logout', {}, cookie)).status, 200)
    await resumed.read('logout')
    assert.equal((await http('events?sync=1&cursor=' + id, undefined, cookie)).status, 401)
    assert.equal((await http('stream-key', undefined, cookie)).status, 401)
    assert.equal(
      (await http('themes', { revision: 0, selected: 'system', themes: [] }, second)).status,
      200,
    )
    assert.equal((await other.read('sync')).value.themeRevision, 1)
    other.response.destroy()
  },
)

function mockResponse() {
  const frames: string[] = []
  const event = new EventEmitter()
  const response = Object.assign(event, {
    req: { headers: {} },
    writeHead: () => {},
    write: (data: string) => frames.push(data),
    end: () => event.emit('close'),
    writableLength: 0,
  }) as unknown as ServerResponse
  return { response, frames }
}

test('the replay window is bounded by age, count, size and detached connection count', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  let active = true
  const events = new Events({ active: () => active } as unknown as Auth)
  t.after(() => events.stop())
  const params = (cursor = 'new') => new URLSearchParams({ sync: '1', cursor })
  const attach = () => {
    const input = new PassThrough()
    const { response, frames } = mockResponse()
    events.open(response, 'test', input as unknown as IncomingMessage, params())
    input.write('state {}\n')
    const id = frames[1].split('\n')[0].slice(4)
    assert.match(id, /^[0-9a-f]{32}\.1$/)
    return { input, response, id }
  }
  const stale = attach()
  events.readingChanged()
  t.mock.timers.tick(30_001)
  assert.equal(events.resume(mockResponse().response, 'test', params(stale.id)), false)
  stale.response.emit('close')
  t.mock.timers.tick(30_001)
  const { input, response, id } = attach()
  response.emit('close')
  events.readingChanged()
  events.uploadExpired('synthetic.png')
  input.write('message {"text":"new"}\ncounts {}\n')
  const next = mockResponse()
  assert.equal(events.resume(next.response, 'test', params(id)), true)
  assert.deepEqual(
    next.frames.map((line) => /event: (.+)\n/.exec(line)?.[1]),
    ['stream', 'reading', 'upload-expired', 'message', 'counts'],
  )
  for (let i = 0; i < 512; i++) events.readingChanged()
  assert.equal(events.resume(mockResponse().response, 'test', params(id)), false)
  const latest = next.frames.at(-1)!.split('\n')[0].slice(4)
  next.response.emit('close')
  input.write('sync ' + JSON.stringify({ text: 'x'.repeat(512 * 1024) }) + '\n')
  assert.equal(events.stats().replayBytes, 0)
  assert.equal(events.resume(mockResponse().response, 'test', params(latest)), false)
  for (let i = 0; i < 9; i++) attach().response.emit('close')
  assert.ok(input.destroyed)
  assert.equal(events.stats().detached, 4)
  t.mock.timers.tick(30001)
  assert.equal(events.stats().detached, 0)
  const waiting = attach()
  waiting.response.emit('close')
  active = false
  events.expire()
  assert.ok(waiting.input.destroyed)
  assert.equal(events.stats().detached, 0)
})
