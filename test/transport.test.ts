import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PassThrough } from 'node:stream'
import { lines, wireBytes } from '../protocol.ts'
import { publicAddress, Registration } from '../server/transport.ts'
import { inputText, networkInput, scriptInput, targetName } from '../server/validation.ts'
import { network } from './fixture.ts'

test('destinations must be publicly routable numeric addresses, with no special-use aliases', () => {
  for (const ip of [
    'example.org',
    '0.0.0.0',
    '127.1.2.3',
    '10.2.3.4',
    '172.31.255.255',
    '169.254.169.254',
    '192.168.1.1',
    '100.100.100.200',
    '224.1.2.3',
    '255.255.255.255',
    '192.0.2.33',
    '198.18.1.7',
    '::',
    '::1',
    'fe80::1%eth0',
    'fc00::1',
    '::ffff:127.0.0.1',
    '::ffff:8.8.8.8',
    '64:ff9b::1',
    '2001:db8::1',
    '2002:7f00:1::',
    '2001:0::1',
    '3fff::1',
  ])
    assert.equal(publicAddress(ip), false, ip)
  for (const ip of ['1.1.1.1', '2606:4700:4700::1111']) assert.equal(publicAddress(ip), true)
})

test('network config, recipient selection and script files reject framing, expansion and path hazards', () => {
  for (const change of [
    { host: '127.0.0.1' },
    { host: 'localhost' },
    { host: 'irc.example.org:6667' },
    { host: '-abc.example.org' },
    { host: 'user@example.org' },
    { port: 22 },
    { username: 'x y' },
    { realname: 'name\r\nJOIN #fake' },
    { nick: '-flag' },
    { nick: '0' },
    { nick: 'x'.repeat(31) },
    { channels: ['#A', '#a'] },
    { channels: ['#a,b'] },
    { saslUsername: 'example' },
    { tls: false, serverPassword: 'synthetic-secret' },
    { serverPassword: 'a\nb' },
  ])
    assert.throws(() => networkInput({ ...network, ...change }))
  for (const target of [
    '/exec',
    '%cmd',
    '@file',
    '=remote',
    '-server',
    'x,y',
    'x\ty',
    'a\nb',
    '#x y',
    '*#chat',
  ]) {
    assert.throws(() => targetName(target))
  }
  for (const name of ['../foo', '-pf', '.epicrc', 'x;quit', 'foo/bar', 'a b', '~/x', 'a\0b']) {
    assert.throws(() => scriptInput({ name, content: '', autoload: true }))
  }
  assert.equal(
    scriptInput({ name: 'hello.epic', content: 'echo a\r\necho b\r', autoload: false }).content,
    'echo a\necho b\n',
  )
  for (const text of ['x\n/quit', 'a\r/quit', 'a\0b', '🙂'.repeat(125)])
    assert.throws(() => inputText('#a', text))
  assert.throws(() => inputText('*', 'do not send'))
  assert.equal(inputText('#a', 'x'.repeat(498)).length, 498)
  assert.equal(inputText('*', '/echo ghostlight'), '/echo ghostlight')
})

test('framing preserves non-UTF8 wire bytes, handles split data and drops malformed frames', () => {
  const stream = new PassThrough()
  const bytes: Buffer[] = []
  let errors = 0
  lines(
    stream,
    12,
    (line) => bytes.push(line),
    () => errors++,
  )
  stream.write('a\r')
  stream.write('\n\nb\nc')
  stream.write(Buffer.from([255, 10]))
  stream.write('x'.repeat(13))
  stream.write('not delivered\n')
  assert.deepEqual(bytes, [Buffer.from('a'), Buffer.from('b'), Buffer.from([99, 255])])
  assert.equal(errors, 1)
  for (const line of ['', 'a\0b', 'a\rb', 'a\nb', '12345']) {
    assert.throws(() => wireBytes(Buffer.from(line).toString('base64'), 4))
  }
})

test('SASL PLAIN negotiates on TLS, keeps credentials off the EPIC5 stream, and respects the 400-byte boundary', () => {
  const lines: string[] = []
  const config = {
    ...network,
    serverPassword: 'synthetic-server-pass',
    saslUsername: 'a'.repeat(98),
    saslPassword: 'b'.repeat(200),
  }
  const auth = new Registration(config, (line) => lines.push(line))
  auth.begin()
  assert.deepEqual(lines, ['PASS :synthetic-server-pass', 'CAP REQ :sasl'])
  assert.equal(auth.allowOutgoing('CAP END'), false)
  assert.equal(auth.allowOutgoing('NICK alice'), true)
  assert.equal(auth.consume('PING :server'), false)
  assert.equal(auth.consume(':example.org CAP * ACK :sasl'), true)
  assert.equal(lines.at(-1), 'AUTHENTICATE PLAIN')
  assert.equal(auth.consume('AUTHENTICATE +'), true)
  const payload = lines[3].split(' ')[1]
  assert.equal(payload.length, 400)
  assert.equal(
    Buffer.from(payload, 'base64').toString(),
    '\0' + config.saslUsername + '\0' + config.saslPassword,
  )
  assert.equal(lines[4], 'AUTHENTICATE +')
  assert.equal(auth.consume(':example.org 903 Alice :Success'), true)
  assert.equal(lines.at(-1), 'CAP END')
  assert.equal(auth.consume(':example.org 001 Alice :Welcome'), false)
  assert.equal(auth.allowOutgoing('CAP END'), true)
})

test('failed or skipped SASL never silently registers an unauthenticated session', () => {
  const config = { ...network, saslUsername: 'alice', saslPassword: 'synthetic' }
  assert.throws(
    () => new Registration({ ...config, tls: false }, () => assert.fail()).begin(),
    /TLS/,
  )
  for (const line of [
    ':example.org CAP Alice NAK :sasl',
    ':example.org 001 Alice :Welcome',
    ':example.org 902 Alice :Fail',
    ':example.org 904 Alice :Fail',
    'AUTHENTICATE +',
    ':example.org 464 Alice :Fail',
  ]) {
    const auth = new Registration(config, () => {})
    auth.begin()
    assert.throws(() => auth.consume(line))
  }
})
