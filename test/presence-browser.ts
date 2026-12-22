/// <reference lib="dom" />

import assert from 'node:assert/strict'
import type { Page, Request } from 'playwright-core'
import { openSettingsSection } from './settings.ts'

export async function exercisePresence(page: Page, capture: (name: string) => Promise<void>) {
  const viewport = page.viewportSize()!
  const command = (tab: Page, name: string) => tab.getByRole('button', { name, exact: true })
  const requests: string[] = []
  function check(req: Request) {
    if (new URL(req.url()).pathname !== '/api/input') return
    const data = req.postDataJSON()
    if (/^\/{1,2}(nick|away|whois)(?:\s|$)/i.test(data.text)) requests.push(data.text)
  }
  const browser = page.context()
  browser.on('request', check)
  // The Playwright clock affects every tab in a browser context.
  // Keep accelerated idle time separate from the rest of the fixture.
  const automation = await browser.browser()!.newContext()
  await automation.addCookies(await browser.cookies(page.url()))
  automation.on('request', check)
  const probe = await automation.newPage()
  probe.setDefaultTimeout(7500)
  try {
    await page.bringToFront()
    await page
      .getByRole('complementary', { name: 'Channel members' })
      .getByRole('button', { name: /bob/ })
      .click()
    const profile = page.getByRole('dialog', { name: 'bob' })
    assert.deepEqual(requests, [])
    await profile.getByRole('button', { name: 'WHOIS' }).click()
    await profile.getByText('studio', { exact: true }).waitFor()
    const replies = profile.getByRole('log', { name: 'WHOIS replies' })
    await replies.getByText('Bob Example', { exact: true }).waitFor()
    await replies.getByRole('button', { name: '@#radio' }).waitFor()
    await profile.getByRole('button', { name: 'WHOIS', disabled: false }).waitFor()
    await profile.getByText('Recent messages from bob').click()
    await profile.getByText('Hello Alice!', { exact: true }).waitFor()
    await capture('member-profile')
    await page.setViewportSize({ width: 390, height: 844 })
    await capture('member-profile-phone')
    const iconPositions = await profile
      .locator('.action-list > button svg')
      .evaluateAll((icons) => icons.map((icon) => icon.getBoundingClientRect().left))
    assert.ok(
      iconPositions.length >= 3 && Math.max(...iconPositions) - Math.min(...iconPositions) < 1,
      'Member action icons should align',
    )
    assert.ok(await profile.evaluate((el) => el.scrollWidth <= el.clientWidth))
    await page.setViewportSize(viewport)
    await command(page, 'Close dialog').click()
    assert.deepEqual(requests, ['//whois bob'])

    await probe.clock.install()
    const peer = await automation.newPage()
    await peer.goto(page.url())
    await peer.getByLabel('Compose as Alice', { exact: true }).waitFor()
    await probe.goto(page.url())
    await probe.bringToFront()
    await openSettingsSection(probe, 'Chat & presence')
    await probe.getByText('Nickname and away settings', { exact: true }).click()
    const names = probe.getByLabel('Preferred nicknames', { exact: true })
    await names.fill('StudioAlice, Alice')
    await probe.getByLabel('Automatically recover a preferred nickname').check()
    await probe.getByLabel('Automatic away', { exact: false }).selectOption('5')
    await command(probe, 'Save presence').click()
    await probe.locator('.presence').scrollIntoViewIfNeeded()
    await probe.screenshot({ path: 'test-results/presence.png' })
    await probe.clock.fastForward(21000)
    await probe.getByText(/StudioAlice · Radio Room/).waitFor()
    await probe.clock.fastForward(310000)
    await probe.locator('.presence').getByText('Away', { exact: true }).waitFor()
    await probe.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'A' })))
    await probe.clock.fastForward(20000)
    assert.deepEqual(requests, ['//whois bob', '//nick StudioAlice', '//away Away from keyboard'])
    await names.click()
    await probe.locator('.presence').getByText('Present', { exact: true }).waitFor()
    await command(probe, 'Close dialog').click()
    const composer = probe.getByLabel('Compose as StudioAlice', { exact: true })
    await composer.fill('/nick Alice')
    await composer.press('Enter')
    await probe.getByLabel('Compose as Alice', { exact: true }).waitFor()
    await openSettingsSection(probe, 'Chat & presence')
    await probe.getByText('Nickname and away settings', { exact: true }).click()
    assert.ok(!(await probe.getByLabel('Automatically recover a preferred nickname').isChecked()))
    await names.fill('')
    await probe.getByLabel('Automatic away', { exact: false }).selectOption('0')
    await command(probe, 'Save presence').click()
    await probe.clock.fastForward(310000)
    assert.deepEqual(requests, [
      '//whois bob',
      '//nick StudioAlice',
      '//away Away from keyboard',
      '//away',
      '/nick Alice',
    ])
  } finally {
    browser.off('request', check)
    await automation.close()
    await page.setViewportSize(viewport)
    await page.bringToFront()
  }
  await page.getByLabel('Compose as Alice', { exact: true }).waitFor()
}
