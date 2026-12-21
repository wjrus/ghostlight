import assert from 'node:assert/strict'
import { test } from 'node:test'
import { inConversation, monthEdges, sharedLinks } from '../src/history-tools.ts'

test('month ranges include leap days and both local clock changes', () => {
  const zone = process.env.TZ
  try {
    process.env.TZ = 'America/New_York'
    assert.equal(monthEdges(2024, 1).length, 30)
    for (const [month, expected] of [
      [2, 23],
      [10, 25],
    ]) {
      const days = monthEdges(2025, month)
      const hours = days.slice(1).map((date, i) => (date - days[i]) / 3600000)
      assert.equal(new Date(days.at(-1)).getDate(), 1)
      assert.ok(days.every((time) => new Date(time).getHours() === 0))
      assert.deepEqual(
        hours.filter((time) => time !== 24),
        [expected],
      )
    }
  } finally {
    if (zone === undefined) delete process.env.TZ
    else process.env.TZ = zone
  }
})

test('conversation focus follows the selected nick, me and direct mentions', () => {
  const follows = (text, nick = 'BOB', self = false) =>
    inConversation({ text, nick, self }, 'Ada', 'Eve')
  assert.equal(follows('hello', 'ADA'), true)
  assert.equal(follows('hello', 'oldNick', true), true)
  assert.equal(follows('@a\x02Da: hello'), true)
  assert.equal(follows('Hello, EVE!'), true)
  assert.equal(follows('Adaline even Ada-away'), false)
  assert.equal(follows('Ada_1 AdA[away]'), false)
  assert.equal(inConversation({ text: '[a]\\\\: hi', nick: 'BOB' }, '[A]\\\\'), true)
  assert.equal(inConversation({ text: '{a} hi', nick: 'BOB' }, '[A]'), false)
  assert.equal(inConversation({ text: 'other', nick: 'BOB' }, ''), true)
})

test('link browser never promotes a rejected URL and respects preview permissions', () => {
  const enabled = {
    imagePreviews: true,
    externalPreviews: true,
    linkPreviews: true,
    previewsCollapsed: false,
  }
  const origin = 'https://chat.example.org'
  const cdn = 'https://cdn.example.org/'
  const photo = cdn + 'photo?format=webp'
  const text =
    'Look! ' +
    photo +
    ' ' +
    photo +
    ' ' +
    cdn +
    'video.MP4 ' +
    cdn +
    'article#one https://user:secret@example.org/ javascript:bad'
  const { links } = sharedLinks(text, origin, enabled)
  assert.deepEqual(
    links.map((item) => item.kind),
    ['image', 'video', 'link'],
  )
  assert.deepEqual(
    links.map((item) => item.preview?.ordinal),
    [0, 2, 3],
  )
  assert.deepEqual(
    links.map((item) => item.host),
    Array(3).fill('cdn.example.org'),
  )
  const disabled = sharedLinks(text, origin, {
    ...enabled,
    externalPreviews: false,
    linkPreviews: false,
  })
  assert.deepEqual(
    disabled.links.map((item) => item.kind),
    ['image', 'video', 'link'],
  )
  assert.ok(disabled.links.every((item) => !item.preview))
  const local = sharedLinks('Sunset ' + origin + '/uploads/' + 'a'.repeat(32) + '.png', origin, {
    ...enabled,
    externalPreviews: false,
  })
  assert.equal(local.links[0].preview.kind, 'upload')
  assert.equal(local.caption, 'Sunset')
  assert.equal(
    sharedLinks('https://exam\x02ple.org/one', origin, enabled).links[0].url,
    'https://example.org/one',
  )
})
