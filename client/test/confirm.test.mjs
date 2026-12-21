import assert from 'node:assert/strict'
import { test } from 'node:test'
import { effectScope, shallowRef } from 'vue'
import { useConfirm } from '../src/useConfirm.ts'

const question = { title: 'Reset?', message: 'Restore defaults.', action: 'Reset' }

test('only the active caller can approve a confirmation', async () => {
  const host = shallowRef()
  const one = effectScope()
  const two = effectScope()
  const first = one.run(() => useConfirm(host))
  const other = two.run(() => useConfirm(host))
  const pending = first(question)
  const request = host.value
  assert.equal(await other(question), false)
  assert.equal(await first(question), false)
  other.cancel()
  assert.equal(host.value, request)
  request.answer(true)
  request.answer(false)
  assert.equal(await pending, true)
  assert.equal(host.value, undefined)
  const second = other(question)
  request.answer(true)
  assert.ok(host.value)
  two.stop()
  assert.equal(await second, false)
  assert.equal(host.value, undefined)
  assert.equal(await other(question), false)
  one.stop()
})

test('canceling during close invalidates approval without dismissing the next dialog', async () => {
  const host = shallowRef()
  const scope = effectScope()
  const ask = scope.run(() => useConfirm(host))
  const pending = ask(question)
  host.value.answer(true)
  ask.cancel()
  const replacement = ask(question)
  const second = host.value
  assert.equal(await pending, false)
  assert.equal(host.value, second)
  second.answer(true)
  assert.equal(await replacement, true)
  scope.stop()
})
