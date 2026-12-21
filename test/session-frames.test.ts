import assert from 'node:assert/strict'
import { PassThrough } from 'node:stream'
import { test } from 'node:test'
import { sessionFrames } from '../server/events.ts'

function reader(limit: number) {
  const stream = new PassThrough()
  const frames: string[][] = []
  let errors = 0
  sessionFrames(
    stream,
    limit,
    (name, data) => frames.push([name, data]),
    () => errors++,
  )
  return { stream, frames, errors: () => errors }
}

test('a fragmented session snapshot is assembled only once, at the newline', (t) => {
  const data = JSON.stringify({ topic: '🙂'.repeat(65536) })
  const frame = Buffer.from('state ' + data)
  const { stream, frames, errors } = reader(frame.length)
  const join = t.mock.method(Buffer, 'concat')
  // Cut across multi-byte characters and deliver the terminator separately.
  for (let i = 0; i < frame.length; i += 4095) stream.write(frame.subarray(i, i + 4095))
  assert.equal(frames.length, 0)
  assert.equal(join.mock.callCount(), 0)
  stream.end('\n')
  assert.equal(join.mock.callCount(), 1)
  assert.deepEqual(frames, [['state', data]])
  assert.equal(errors(), 0)
})

test('session events preserve order across split and coalesced socket reads', () => {
  const { stream, frames, errors } = reader(32)
  stream.write('state {}\r')
  stream.write('\n\nmessage {"text":"a b"}\ncou')
  stream.end('nts {}\nmessage {"partial":')
  assert.deepEqual(frames, [
    ['state', '{}'],
    ['message', '{"text":"a b"}'],
    ['counts', '{}'],
  ])
  assert.equal(errors(), 0)
})

test('invalid events and oversized partial frames stop delivery immediately', () => {
  for (const invalid of [
    'logout {}\n',
    'state {}\0\n',
    'state {}\revent: logout\n',
    'state ' + '🙂'.repeat(7),
  ]) {
    const { stream, frames, errors } = reader(32)
    stream.write(invalid.slice(0, 6))
    stream.write(invalid.slice(6))
    assert.equal(errors(), 1)
    stream.end('\nmessage {}\n')
    assert.equal(errors(), 1)
    assert.deepEqual(frames, [])
  }
})
