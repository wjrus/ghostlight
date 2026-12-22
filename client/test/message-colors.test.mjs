import assert from 'node:assert/strict'
import { test } from 'node:test'
import parseStyle from '../src/lounge/parseStyle.ts'
import { messageColors } from '../src/message-colors.ts'
import { contrast, goldenEye } from '../src/theme.ts'
import { presets } from '../src/themePresets.ts'

const supplied = [...presets, goldenEye]

test('all supplied palettes keep controls, secondary text and message states distinguishable', () => {
  for (const { name, colors: c, nicks } of supplied) {
    function check(colors, surfaces, minimum = 4.5) {
      for (const color of colors)
        for (const surface of surfaces) {
          assert.ok(contrast(color, surface) >= minimum, name + ' ' + color + ' on ' + surface)
        }
    }
    const panels = [
      c.chat,
      c.sidebar,
      c.panel,
      c.members,
      c.header,
      c.composer,
      c.field,
      c.hover,
      c.raised,
      c.selection,
      c.mention,
    ]
    check(
      [c.muted, c.subtle, c.text, c.heading, c.link, c.accent, c.warning, c.danger, c.online],
      panels,
    )
    check([c.offline, c.mentionEdge], panels, 3)
    check(
      [...nicks, c.own, c.action, c.notice, c.event, c.output, c.timestamp],
      [c.chat, c.members, c.panel, c.mention, c.hover],
    )
  }
})

test('IRC palette, RGB, reverse and background-only runs meet text contrast on supplied themes', () => {
  for (const theme of supplied) {
    const c = theme.colors
    for (let i = 0; i < 99; i++) {
      const part = parseStyle('\x03' + i + 'text')[0]
      const style = messageColors(theme, part)
      assert.ok(style?.color)
      for (const surface of [c.chat, c.panel, c.hover, c.mention])
        assert.ok(contrast(style.color, surface) >= 4.5)
      // Every indexed foreground on every explicit background, including identical pairs.
      for (let j = 0; j < 99; j++) {
        const pair = messageColors(theme, { ...part, backgroundColor: j })
        assert.ok(pair.backgroundColor && contrast(pair.color, pair.backgroundColor) >= 4.5)
      }
    }
    for (const code of ['\x04123456,123457', '\x16', '\x18{#,ffffff}', '\x0399,01']) {
      const style = messageColors(theme, parseStyle(code + 'sample')[0])
      assert.ok(contrast(style.color, style.backgroundColor) >= 4.5)
    }
    assert.equal(messageColors(theme, parseStyle('\x0399default')[0]), undefined)
  }
})

test('preserve legible RGB colors and custom palettes without rewriting IRC data', () => {
  const theme = presets[0]
  const raw = parseStyle('\x04aaffee,111111styled')[0]
  assert.deepEqual(messageColors(theme, raw), { color: '#aaffee', backgroundColor: '#111111' })
  const faint = parseStyle('\x0301,01dark')[0]
  const copy = { ...theme, id: 'custom-copy' }
  assert.deepEqual(messageColors(copy, faint), {
    color: theme.irc[1],
    backgroundColor: theme.irc[1],
  })
  assert.notEqual(messageColors(theme, faint).color, theme.irc[1])
  assert.equal(faint.text, 'dark')
})
