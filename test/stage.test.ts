import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { test } from 'node:test'
import { clientAddress, registration } from '../demo/gateway.ts'

function address(peer: string, header?: string) {
  return {
    socket: { remoteAddress: peer },
    headers: { 'x-real-ip': header, 'x-forwarded-for': '192.0.2.10' },
  }
}

test('only the configured gateway peer can supply one client address', () => {
  const proxy = '192.0.2.22'
  const request = address('::ffff:192.0.2.22', '198.51.100.7')
  assert.equal(clientAddress(request), proxy)
  assert.equal(clientAddress(request, proxy), '198.51.100.7')
  assert.throws(() => clientAddress(request, '192.0.2.23'))
  for (const value of [
    undefined,
    '192.0.2.3, 192.0.2.2',
    'fe80::1%en0',
    '127.0.0.1\r\nQUIT',
    'invalid',
  ]) {
    assert.throws(() => clientAddress(address(proxy, value), proxy))
  }
  assert.equal(clientAddress(address('2001:db8:0:0::a')), '2001:db8::a')
})

test('WEBIRC uses a single literal client address and indicates browser TLS only when verified', () => {
  const secret = randomBytes(32).toString('hex')
  const line = (value: string, secure = false) =>
    registration(value, secret, secure).replace(secret, '<secret>')
  assert.equal(line('::ffff:192.0.2.4'), 'WEBIRC <secret> ghostlight 192.0.2.4 192.0.2.4\r\n')
  assert.equal(line('::1', true), 'WEBIRC <secret> ghostlight 0::1 0::1 :secure\r\n')
  assert.equal(line('2001:db8::1'), 'WEBIRC <secret> ghostlight 2001:db8::1 2001:db8::1\r\n')
  assert.throws(() => line('192.0.2.2\nNICK guest'))
  assert.throws(() => registration('192.0.2.2', '', true))
})
