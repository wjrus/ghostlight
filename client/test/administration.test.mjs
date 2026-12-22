import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  Reply,
  changeCommand,
  channelModes,
  readModes,
  directoryEntry,
  modeMask,
} from '../src/administration.ts'

const support = (modes = 'beIq,k,l,imnpst', prefix = '(ov)@+') => [
  { name: 'PREFIX', value: prefix },
  { name: 'CHANMODES', value: modes },
]

const output = (text, fields = {}) => ({
  networkId: 'test',
  target: '#radio',
  kind: 'output',
  text,
  ...fields,
})

test('channel changes produce one ordinary EPIC5 command and reject ambiguous targets and parameters', () => {
  const command = (change) => changeCommand('#radio', change, support())
  const topic = { kind: 'topic', text: '$N ; friends' }
  assert.equal(command(topic), '/topic #radio $N ; friends')
  assert.equal(command({ kind: 'clear' }), '/topic -#radio')
  assert.equal(command({ kind: 'switch', mode: 'm', enable: false }), '/mode #radio -m')
  assert.equal(
    command({ kind: 'member', action: 'kick', nick: 'bob', reason: 'Just a fixture' }),
    '/kick #radio bob Just a fixture',
  )
  assert.equal(command({ kind: 'member', action: 'ban', nick: 'bob' }), '/mode #radio +b bob!*@*')
  assert.equal(command({ kind: 'member', action: 'invite', nick: 'bob' }), '/invite bob #radio')
  assert.equal(command({ kind: 'member', action: '+v', nick: 'bob' }), '/mode #radio +v bob')
  for (const channel of ['*', '#one,#two', '#secret;', '#radio\n', '/join'])
    assert.throws(() => changeCommand(channel, topic, support()))
  for (const text of ['', ' \n', '\ud800', '\u202e bad', 'two\nlines', '\u0000', '🧪'.repeat(124)])
    assert.throws(() => command({ ...topic, text }))
  for (const nick of ['', 'a,b', 'two words', 'bob\n', 'bob;', '@bob'])
    assert.throws(() => command({ kind: 'member', action: 'kick', nick }))
  for (const mask of ['', '-b', 'abc\r#foo', '+:x', 'x@y;', '*!*@one,*@two', 'a b', '\u2068'])
    assert.throws(() => command({ kind: 'mask', mode: 'b', mask, add: true }))
  assert.throws(() => command({ kind: 'mask', mode: 'q', mask: 'bob', add: true }))
  assert.throws(() => command({ kind: 'switch', mode: 'k', enable: true }))
  assert.throws(() => command({ kind: 'member', action: 'ignore', nick: 'bob' }))
})

test('access-list reads cannot mutate flags, owners or unsupported modes', () => {
  assert.equal(readModes('#radio', 'modes', undefined), '//mode #radio')
  for (const mode of ['b', 'e', 'I', 'q']) {
    assert.equal(readModes('#radio', mode, support()), '//mode #radio +' + mode)
    const mask = { kind: 'mask', mode, mask: '*!*@example.org' }
    for (const features of [
      undefined,
      [],
      support().slice(0, 1),
      support().slice(1),
      support(',k,l,imnpst' + mode),
      support(mode + ',k,l,imnpst' + mode),
      support(mode + ',k,l,imnpst', '(' + mode + 'ov)~@+'),
      support('b,' + mode + ',l,imnpst'),
      support('b,k,' + mode + ',imnpst'),
    ]) {
      assert.equal(channelModes(features).list(mode), false)
      assert.throws(() => readModes('#radio', mode, features))
      for (const add of [true, false])
        assert.throws(() => changeCommand('#radio', { ...mask, add }, features))
      if (mode === 'b' || mode === 'q')
        assert.throws(() =>
          changeCommand(
            '#radio',
            { kind: 'member', action: mode === 'b' ? 'ban' : 'quiet', nick: 'bob' },
            features,
          ),
        )
    }
  }
  for (const target of ['*', '#a,#b', '#unsafe;', '#bad\u202e'])
    assert.throws(() => readModes(target, 'b', support()))
})

test('member status and channel flags must match their advertised mode group', () => {
  const flag = { kind: 'switch', mode: 'm', enable: true }
  const op = { kind: 'member', action: '+o', nick: 'bob' }
  assert.equal(changeCommand('#radio', op, support()), '/mode #radio +o bob')
  assert.equal(changeCommand('#radio', flag, support()), '/mode #radio +m')
  for (const features of [
    undefined,
    support('beIm,k,l,inpst'),
    support('beI,k,l,inpst'),
    support('beI,k,l,imnpst', '(mov)~@+'),
  ])
    assert.throws(() => changeCommand('#radio', flag, features))
  for (const features of [undefined, support('beIo,k,l,imnpst'), support('beI,k,l,imnpst', '(v)+')])
    assert.throws(() => changeCommand('#radio', op, features))
})

test('directory accepts the EPIC5 display format and never treats participant text as a directory entry', () => {
  assert.deepEqual(directoryEntry('*** #music\t25     Our station'), {
    name: '#music',
    users: 25,
    topic: 'Our station',
  })
  assert.equal(directoryEntry('*** #music,#other 50 topic'), undefined)
  assert.equal(directoryEntry('*** #music; 50 topic'), undefined)
  const reply = new Reply('directory', 'test', '*')
  const line = (fields) =>
    reply.append(output('*** #radio 6 broadcast', { target: '*', ...fields }))
  for (const fields of [
    { networkId: 'other' },
    { target: '#radio' },
    { kind: 'message' },
    { kind: 'notice' },
    { ephemeral: true },
    { lookup: {} },
  ])
    assert.equal(line(fields), false)
  assert.equal(reply.channels.size, 0)
  assert.equal(line(), true)
  assert.equal(reply.channels.size, 1)
  reply.append(output('*** End of LIST   ', { target: '*' }))
  assert.equal(reply.done, true)
  assert.equal(line(), false)
})

test('rendered list entries and end counts must match, fallback output is bounded', () => {
  for (const [mode, label] of [
    ['b', 'bans'],
    ['I', 'invites'],
    ['e', 'exceptions'],
  ]) {
    const list = new Reply(mode, 'test', '#radio')
    list.append(output('*** #Radio *!*@bad.example.org   set by Oper   60 sec ago'))
    list.append(output('*** Total number of ' + label + ' on #radio - 1'))
    assert.equal(list.done, true)
    assert.equal(list.conflict, false)
    assert.equal(list.masks.get('*!*@bad.example.org').by, 'Oper')
    assert.equal(
      changeCommand(
        '#radio',
        { kind: 'mask', mode, mask: '*!*@bad.example.org', add: false },
        support(),
      ),
      '/mode #radio -' + mode + ' *!*@bad.example.org',
    )
  }
  const quiet = new Reply('q', 'test', '#radio')
  quiet.append(output('*** #radio q *!*@bad.example.org Oper!op@host 1760000000 '))
  quiet.append(output('*** #radio q End of Channel Quiet List '))
  assert.equal(quiet.done, true)
  assert.equal(quiet.masks.size, 1)
  assert.equal(modeMask('q', '#radio', '*** #other q *!*@bad.example.org'), undefined)
  const mismatch = new Reply('b', 'test', '#radio')
  for (let i = 0; i < 90; i++) mismatch.append(output('Custom line ' + i))
  mismatch.append(output('*** Total number of bans on #radio - 3'))
  assert.equal(mismatch.conflict, true)
  assert.equal(mismatch.output.length, 80)
  assert.equal(mismatch.output.at(-2), 'Custom line 89')
  const wrong = new Reply('e', 'test', '#radio')
  wrong.append(output('*** Total number of invites on #radio - 0'))
  assert.equal(wrong.conflict, true)
})
