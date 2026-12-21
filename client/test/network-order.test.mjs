import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dropPosition, networkOrder } from '../src/useNetworkOrder.ts'

test('move one whole group while preserving the relative order of all the others', () => {
  const original = Object.freeze(['a', 'b', 'c', 'd'])
  assert.deepEqual(networkOrder(original, 3, 1), ['a', 'd', 'b', 'c'])
  assert.deepEqual(networkOrder(original, 0, 3), ['b', 'c', 'd', 'a'])
  assert.deepEqual(networkOrder(original, 1, 0), ['b', 'a', 'c', 'd'])
  assert.equal(networkOrder(original, 1, 1), undefined)
  assert.equal(networkOrder(original, 0, -1), undefined)
  assert.equal(networkOrder(original, 3, 4), undefined)
  assert.equal(networkOrder(original, 4, 2), undefined)
})

test('drop over a group heading or any of its rooms, including partially scrolled groups', () => {
  const tops = [-120, 65, 100, 470]
  assert.equal(dropPosition(tops, 40), 0)
  assert.equal(dropPosition(tops, 65), 1)
  assert.equal(dropPosition(tops, 400), 2)
  assert.equal(dropPosition(tops, 480), 3)
  assert.equal(dropPosition([42, 85], 40), 0)
  assert.equal(dropPosition([], 40), -1)
})
