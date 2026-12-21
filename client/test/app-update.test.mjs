import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { effectScope } from 'vue'
import { useAppUpdate } from '../src/useAppUpdate.ts'

test('update checks pause in the background, survive outages and stop with the workspace', async (t) => {
  const current = 'a'.repeat(64)
  const next = 'b'.repeat(64)
  let now = 0
  t.mock.method(Date, 'now', () => now)
  const scope = effectScope()
  let poll
  globalThis.document = Object.assign(new EventTarget(), {
    hidden: false,
    querySelector: () => ({ content: current }),
  })
  globalThis.window = Object.assign(new EventTarget(), {
    setInterval(callback, delay) {
      assert.equal(delay, 60000)
      poll = callback
      return 1
    },
    clearInterval() {
      poll = undefined
    },
  })
  t.after(() => {
    scope.stop()
    delete globalThis.document
    delete globalThis.window
  })
  const requests = []
  t.mock.method(globalThis, 'fetch', (path, options) => {
    const request = Promise.withResolvers()
    requests.push({ ...request, path, options })
    return request.promise
  })
  const { available } = scope.run(useAppUpdate)
  const { path, options } = requests[0]
  assert.equal(path, '/build.txt')
  assert.equal(options.cache, 'no-store')
  assert.equal(options.credentials, 'omit')
  assert.equal(options.redirect, 'error')
  await poll()
  assert.equal(requests.length, 1, 'The previous request is still pending')
  requests[0].reject(new TypeError('Offline'))
  await setImmediate()
  document.hidden = true
  await poll()
  assert.equal(requests.length, 1)
  now += 60000
  document.hidden = false
  document.dispatchEvent(new Event('visibilitychange'))
  window.dispatchEvent(new Event('focus'))
  assert.equal(requests.length, 2)
  requests[1].resolve(new Response(next, { status: 503 }))
  await setImmediate()
  assert.equal(available.value, false)
  const retry = poll()
  requests[2].resolve(new Response(next))
  await retry
  assert.equal(available.value, true)
  const pending = poll()
  scope.stop()
  assert.equal(requests[3].options.signal.aborted, true)
  requests[3].reject(new Error('Aborted'))
  await pending
  assert.equal(poll, undefined)
  window.dispatchEvent(new Event('online'))
  assert.equal(requests.length, 4)
})
