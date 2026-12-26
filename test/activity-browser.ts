/// <reference lib="dom" />

import assert from 'node:assert/strict'
import type { Page } from 'playwright-core'

export async function exerciseJoin(page: Page, capture: (name: string) => Promise<void>) {
  const viewport = page.viewportSize()!
  const modes = page.locator('.chat-heading .channel-modes')
  await modes.filter({ hasText: '+ntz' }).waitFor()
  const log = page.getByRole('log', { name: '#radio' })
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const joined = log.locator('.activity-group').filter({ hasText: 'Joined #radio' })
  const show = button('Show join details for #radio')
  const hide = button('Hide join details for #radio')
  const original = log
    .locator('.line')
    .filter({ hasText: 'Alice (alice@example.org) has joined channel #radio' })
  const details = [
    'Mode change "+nt" on channel #radio by irc.example.org',
    'Topic for #radio:',
    'Users on #radio:',
    'Defaulting +z to CHANMODE type D',
    'Mode for channel #radio is "+ntz"',
    'Channel #radio was created at',
  ].map((text) => log.locator('.line').filter({ hasText: text }))
  assert.equal(await show.getAttribute('aria-expanded'), 'false')
  for (const line of [original, ...details]) assert.equal(await line.count(), 0)
  const stamp = await joined.locator('time').getAttribute('datetime')
  try {
    await page.setViewportSize({ width: 320, height: 640 })
    await modes.waitFor({ state: 'detached' })
    await joined.scrollIntoViewIfNeeded()
    assert.ok(await joined.evaluate((row) => row.scrollWidth <= row.clientWidth))
    const times = await log
      .locator('time')
      .evaluateAll((items) => items.map((item) => item.getBoundingClientRect().right))
    assert.ok(times.length > 1 && Math.max(...times) - Math.min(...times) < 1)
    await capture('join-phone')
    await show.click()
    assert.equal(await hide.getAttribute('aria-expanded'), 'true')
    assert.equal(await original.locator('time').getAttribute('datetime'), stamp)
    for (const line of details) await line.waitFor()
    await capture('join-expanded-phone')
    await hide.press('Enter')
    await show.waitFor()
    for (const line of details) assert.equal(await line.count(), 0)
  } finally {
    await page.setViewportSize(viewport)
  }
  await modes.filter({ hasText: '+ntz' }).waitFor()

  // The summary and its first event share an ID. Context must reveal the event itself.
  await button('Search messages').click()
  await page.getByLabel('Search this chat').fill('has joined channel')
  await button('Search').click()
  await button('Show in context').click()
  // The search result already contains the line. Wait for the expanded join in context.
  await hide.waitFor()
  await original.waitFor()
  assert.ok(await original.evaluate((node) => !!node.closest('[aria-current=location]')))
  await hide.click()
  await button('Return to reading').click()
  await show.waitFor()
}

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

  const modes = page.locator('.chat-heading .channel-modes')
  receive(':op!u@example.org MODE #radio +m')
  await modes.filter({ hasText: /m$/ }).waitFor()
  receive(':op!u@example.org MODE #radio -m')
  await modes.filter({ hasText: /m$/ }).waitFor({ state: 'detached' })
  assert.ok(await modes.isVisible())
}
