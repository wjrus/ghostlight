/// <reference lib="dom" />

import assert from 'node:assert/strict'
import type { Page } from 'playwright-core'

export async function exerciseActivity(
  page: Page,
  capture: (name: string) => Promise<void>,
  receive: (line: string) => void,
) {
  receive(':dana!visitor@example.org JOIN :#radio')
  receive(':Alice!alice@example.org MODE #radio +v dana')
  receive(':dana!visitor@example.org NICK :danaAway')
  receive(':eli!guest@example.org JOIN :#radio')
  receive(':eli!guest@example.org QUIT :Quit: Good night')
  receive(':danaAway!visitor@example.org PART #radio :Dinner break')
  receive(':bob!test@example.org PRIVMSG #radio :The next record is on.')

  const transcript = page.getByRole('log', { name: '#radio' })
  const lines = transcript.locator('.line .formatted')
  const chat = lines.filter({ hasText: 'The next record is on.' })
  const events = [
    lines.filter({ hasText: 'dana (visitor@example.org) has joined channel #radio' }),
    lines.filter({ hasText: 'Mode change "+v dana" on channel #radio by Alice' }),
    lines.filter({ hasText: 'dana is now known as danaAway' }),
    lines.filter({ hasText: 'eli (guest@example.org) has joined channel #radio' }),
    lines.filter({ hasText: 'Signoff: eli (Quit: Good night)' }),
    lines.filter({ hasText: 'danaAway has left channel #radio because (Dinner break)' }),
  ]
  const group = transcript
    .locator('.activity-group')
    .filter({ hasText: '2 joins · 1 part · 1 quit · 1 nick change · 1 mode change' })
  const show = group.getByRole('button', { name: 'Show channel activity' })
  const hide = group.getByRole('button', { name: 'Hide channel activity' })
  await chat.waitFor()
  assert.equal(await show.getAttribute('aria-expanded'), 'false')
  for (const line of events) assert.equal(await line.isVisible(), false)
  await capture('channel-activity')
  const viewport = page.viewportSize()
  assert.ok(viewport)
  try {
    await page.setViewportSize({ width: 390, height: 844 })
    await group.scrollIntoViewIfNeeded()
    assert.ok(await group.evaluate((el) => el.scrollWidth <= el.clientWidth))
    await capture('channel-activity-phone')
  } finally {
    await page.setViewportSize(viewport)
  }
  await show.click()
  assert.equal(await hide.getAttribute('aria-expanded'), 'true')
  for (const line of events) await line.waitFor()
  assert.ok(await chat.isVisible())
  await capture('channel-activity-expanded')
  await hide.click()
  await show.waitFor()
  for (const line of events) assert.equal(await line.isVisible(), false)

  const settings = page.getByRole('button', { name: 'Settings', exact: true })
  const collapse = page.getByRole('checkbox', { name: 'Collapse channel activity' })
  const close = page.getByRole('button', { name: 'Close dialog' })
  await settings.click()
  assert.ok(await collapse.isChecked())
  await collapse.uncheck()
  await close.click()
  for (const line of events) await line.waitFor()
  assert.equal(await group.isVisible(), false)
  await settings.click()
  await collapse.check()
  await close.click()
  await show.waitFor()
  assert.ok(await chat.isVisible())
}
