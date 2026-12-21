/// <reference lib="dom" />

import assert from 'node:assert/strict'
import type { Page } from 'playwright-core'
import type { WatchList } from '../contract.ts'

export async function exerciseWatches(
  page: Page,
  capture: (name: string) => Promise<void>,
  receive: (line: string) => void,
) {
  const viewport = page.viewportSize()!
  const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true })
  const panel = page.getByRole('dialog', { name: 'Watches and searches' })
  const log = panel.getByRole('log', { name: 'Radio checks' })
  const message = 'Link check on the east antenna'
  const phrase = 'east antenna'
  const room = page.getByRole('log', { name: '#radio' })
  await room.waitFor()
  await button('Watches').click()
  await button('New watch').click()
  await panel.getByLabel('Watch for').selectOption('phrase')
  await panel.getByLabel('Phrase', { exact: true }).fill(phrase)
  assert.equal(await panel.getByRole('combobox', { name: 'Chat' }).inputValue(), '#radio')
  await capture('new-watch')
  await button('Create watch').click()
  await panel.getByText('“' + phrase + '”', { exact: true }).waitFor()
  await button('Stop watch').click()
  await page
    .getByRole('dialog', { name: 'Stop watch?' })
    .getByRole('button', { name: 'Cancel' })
    .click()
  await panel.getByText('“' + phrase + '”', { exact: true }).waitFor()
  await button('Close dialog').click()
  await button('Search all chats').click()
  const query = 'from:bob ' + phrase
  await page.getByRole('searchbox', { name: 'Search messages' }).fill(query)
  await button('Save search').click()
  assert.equal(await panel.getByLabel('Search query').inputValue(), query)
  await panel.getByLabel('Search name').fill('Radio checks')
  await button('Save search').click()
  await log.getByText('New matches will appear here.').waitFor()
  receive(':bob!test@example.org PRIVMSG #radio :' + message)
  await log.getByRole('button').filter({ hasText: message }).waitFor()
  await capture('saved-channel')
  await page.setViewportSize({ width: 390, height: 844 })
  await capture('saved-channel-phone')
  assert.ok(await panel.evaluate((node) => node.scrollWidth <= node.clientWidth))
  await page.setViewportSize(viewport)
  await log.getByRole('button').filter({ hasText: message }).click()
  await room.locator('.destination').filter({ hasText: message }).waitFor()
  await button('Return to reading').click()
  await button(/^Watches 1$/).waitFor()
  await button('Radio checks').click()
  await log.getByRole('button').filter({ hasText: message }).waitFor()
  await button('Back to saved searches').click()
  await button('Remove saved search').click()
  const removal = page.getByRole('dialog', { name: 'Remove saved search?' })
  await removal.getByText(/Radio checks/).waitFor()
  await removal.getByRole('button', { name: 'Remove search' }).click()
  await button('Remove saved search').waitFor({ state: 'detached' })
  await button('Close dialog').click()
  const list = (await page.evaluate(
    async () => await (await fetch('/api/watches')).json(),
  )) as WatchList
  assert.equal(list.searches.length, 0)
  assert.equal(list.watches.length, 0)
  assert.equal(list.alerts.length, 1)
  const url = new URL(page.url())
  await page.goto('about:blank')
  await page.goto(url.origin + '/#watch=' + list.alerts[0]!.id)
  const alert = panel.getByRole('button').filter({ hasText: phrase })
  await alert.waitFor()
  assert.equal(new URL(page.url()).hash, '')
  await capture('watch-alert')
  await alert.click()
  await room.locator('.destination').filter({ hasText: message }).waitFor()
  await button('Return to reading').click()
  await button(/^Watches 1$/).click()
  await button('Dismiss alert').click()
  await panel.getByText(/No alerts\./).waitFor()
  await button('Close dialog').click()
  await button('Watches').waitFor()
}
