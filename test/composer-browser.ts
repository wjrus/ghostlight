/// <reference lib="dom" />

import assert from 'node:assert/strict'
import type { Page, Route } from 'playwright-core'
import { signoffs } from '../signoffs.ts'

async function exerciseSignoffs(page: Page) {
  const box = page.getByLabel('Compose as Alice')
  const menu = page.getByRole('listbox', { name: 'Signoff suggestions' })
  const path = '**/api/input'
  const sent: string[] = []
  const intercept = (route: Route) => {
    sent.push(route.request().postDataJSON().text)
    return route.fulfill({ json: { ok: true } })
  }
  await page.route(path, intercept)
  try {
    await box.fill('/qui')
    await box.press('Tab')
    await menu.waitFor()
    assert.equal(await menu.getByRole('option', { selected: true }).count(), 0)
    await box.press('ArrowDown')
    await box.press('Enter')
    assert.equal(await box.inputValue(), '/quit ' + signoffs[0])
    await box.fill('/quit ')
    await menu.getByRole('option').last().click()
    assert.equal(await box.inputValue(), '/quit ' + signoffs.at(-1))
    assert.deepEqual(sent, [])
    const custom = '/quit Goodnight, everyone!'
    await box.fill(custom)
    await Promise.all([page.waitForResponse(path), box.press('Enter')])
    assert.deepEqual(sent, [custom])
  } finally {
    await page.unroute(path, intercept)
  }
}

async function exercisePendingSend(tab: Page, url: string) {
  tab.setDefaultTimeout(7500)
  await tab.goto(url)
  await tab.bringToFront()
  await tab.getByTitle('#radio', { exact: true }).click()
  const log = tab.getByRole('log', { name: '#radio' })
  const box = tab.getByLabel('Compose as Alice', { exact: true })
  const pending = log.locator('.pending-send')
  const button = (name: string) => tab.getByRole('button', { name, exact: true })
  const request = '**/api/input'
  async function hold(text: string) {
    const held = Promise.withResolvers<Route>()
    await tab.route(request, (route) => held.resolve(route), { times: 1 })
    await box.fill(text)
    await Promise.all([tab.waitForRequest(request), box.press('Enter')])
    await pending.filter({ hasText: text }).waitFor()
    assert.equal(await box.inputValue(), '')
    assert.equal(await log.getByText(text, { exact: true }).count(), 1)
    return held.promise
  }

  // Reject the request before it reaches EPIC5, both with an empty
  // composer and with a fresh draft typed while the request was pending.
  const rejected = 'Message rejected by the fixture'
  for (const draft of ['', 'Keep the next draft']) {
    const route = await hold(rejected)
    if (draft) await box.fill(draft)
    await route.fulfill({ status: 409, json: { error: 'Fixture rejected this line.' } })
    await tab.getByText('Fixture rejected this line.', { exact: true }).waitFor()
    assert.equal(await log.getByText(rejected, { exact: true }).count(), 0)
    assert.equal(await box.inputValue(), draft || rejected)
    if (draft) {
      await box.clear()
      await button('Restore').click()
      assert.equal(await box.inputValue(), rejected)
    } else await button('Dismiss error').click()
  }

  // The temporary line should fill the first row after /clear. Let EPIC5
  // echo it over SSE before the browser receives the HTTP response.
  await box.fill('/clear')
  await box.press('Enter')
  const text = 'Confirmed by EPIC5'
  const route = await hold(text)
  const waiting = await pending.evaluate((node) => {
    const row = node.getBoundingClientRect()
    const view = node.closest('[role="log"]')!.getBoundingClientRect()
    return {
      opacity: Number(getComputedStyle(node).opacity),
      offset: row.top - view.top,
    }
  })
  assert.ok(waiting.opacity > 0 && waiting.opacity < 1)
  assert.ok(Math.abs(waiting.offset) < 2)
  assert.equal(await pending.locator('.message-action, .preview-list').count(), 0)
  const response = await route.fetch()
  assert.equal(response.status(), 200)
  await log.locator('[data-message-id] .line.own').filter({ hasText: text }).waitFor()
  await pending.waitFor({ state: 'detached' })
  assert.equal(await log.getByText(text, { exact: true }).count(), 1)
  await route.fulfill({ response })
  await box.fill('Ready for the next message')
  await tab.locator('.composer .send:enabled').waitFor()
  assert.equal(await log.getByText(text, { exact: true }).count(), 1)
  await box.clear()
}

export async function exerciseComposer(page: Page, capture: (name: string) => Promise<void>) {
  const box = page.getByLabel('Compose as Alice')
  const log = page.getByRole('log', { name: '#radio' })
  const menu = page.getByRole('listbox', { name: 'Emoji suggestions' })
  const selected = menu.getByRole('option', { selected: true })
  const viewport = page.viewportSize()
  assert.ok(viewport)

  // Playwright normally keeps even background pages focused in headless Chrome.
  const session = await page.context().newCDPSession(page)
  await session.send('Emulation.setFocusEmulationEnabled', { enabled: false })
  const other = await page.context().newPage()
  async function switchTabs() {
    await other.bringToFront()
    assert.equal(await page.evaluate(() => document.hasFocus()), false)
    await page.bringToFront()
  }
  try {
    await page.bringToFront()
    const settings = page.getByRole('button', { name: 'Settings', exact: true })
    await settings.press('Enter')
    await page.getByRole('dialog', { name: 'Settings', exact: true }).waitFor()
    await page.keyboard.press('Escape')
    await page.getByRole('dialog').waitFor({ state: 'hidden' })
    assert.ok(await settings.evaluate((node) => node === document.activeElement))
    await page.getByRole('button', { name: 'Skip to composer' }).press('Enter')
    assert.ok(await box.evaluate((node) => node === document.activeElement))
    await box.fill('bo')
    await box.press('Tab')
    assert.equal(await box.inputValue(), 'bob: ')
    await page.keyboard.press('Tab')
    assert.ok(await box.evaluate((node) => node !== document.activeElement))
    // A command prefix with several matches can be cycled in both directions.
    await box.fill('/w')
    await box.press('Tab')
    const completion = await box.inputValue()
    await page.keyboard.press('Shift+Tab')
    assert.notEqual(await box.inputValue(), completion)
    await page.keyboard.press('Escape')
    await page.keyboard.press('Shift+Tab')
    assert.ok(await box.evaluate((node) => node !== document.activeElement))
    await box.fill('bo')
    await box.press('Escape')
    await page.keyboard.press('Tab')
    assert.equal(await box.inputValue(), 'bo')
    assert.ok(await box.evaluate((node) => node !== document.activeElement))
    await box.fill('hi !')
    await box.press('ArrowLeft')
    await log.focus()
    await switchTabs()
    assert.ok(await box.evaluate((node) => node === document.activeElement))
    await page.keyboard.type(':smile:')
    await switchTabs()
    await page.keyboard.press('Tab')
    assert.equal(await box.inputValue(), 'hi 😄!')
    await page.keyboard.type(' there')
    assert.equal(await box.inputValue(), 'hi 😄 there!')

    await log.focus()
    await page.keyboard.press('PageUp')
    assert.ok(await log.evaluate((node) => node === document.activeElement))
    await page.keyboard.type('x')
    assert.equal(await box.inputValue(), 'hi 😄 therex!')

    await log.focus()
    await log.evaluate((node) => window.getSelection()?.selectAllChildren(node))
    await switchTabs()
    assert.ok(await log.evaluate((node) => node === document.activeElement))
    await page.evaluate(() => window.getSelection()?.removeAllRanges())

    await page.getByRole('button', { name: 'Search messages' }).click()
    await switchTabs()
    await page.keyboard.type('needle')
    assert.equal(await page.getByLabel('Search this chat').inputValue(), 'needle')
    await page.getByRole('button', { name: 'Close search' }).click()
    assert.ok(
      await page
        .getByRole('button', { name: 'Search messages' })
        .evaluate((node) => node === document.activeElement),
    )

    const command = '/echo Approved pasted command'
    await box.clear()
    await box.evaluate((entry, text) => {
      const clipboardData = new DataTransfer()
      clipboardData.setData('text/plain', text)
      entry.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, clipboardData }))
    }, command)
    await page.keyboard.insertText(command)
    await box.press('Enter')
    const warning = page.getByRole('dialog', { name: 'Run pasted command?' })
    await warning.getByRole('button', { name: 'Cancel' }).click()
    assert.equal(await box.inputValue(), command)
    const output = log.getByText('Approved pasted command', { exact: true })
    assert.equal(await output.count(), 0)
    await box.press('Enter')
    await warning.getByRole('button', { name: 'Run command' }).click()
    await output.waitFor()
    assert.equal(await output.count(), 1)

    await box.fill('hi :joy')
    await capture('emoji')
    await box.press('ArrowDown')
    assert.equal(await selected.locator('code').innerText(), ':joy_cat:')
    await box.press('Enter')
    assert.equal(await box.inputValue(), 'hi 😹')
    await page.keyboard.type(' :wave')
    await box.press('Escape')
    assert.equal(await menu.count(), 0)
    assert.equal(await box.inputValue(), 'hi 😹 :wave')

    await page.setViewportSize({ width: 390, height: 844 })
    await log.focus()
    await switchTabs()
    assert.ok(await log.evaluate((node) => node === document.activeElement))
    await exerciseSignoffs(page)
    await box.fill('hello :hear')
    await menu.waitFor()
    assert.ok(await menu.evaluate((node) => node.scrollWidth <= node.clientWidth))
    await capture('emoji-phone')
    await menu.getByRole('option', { name: ':heart:', exact: true }).click()
    assert.equal(await box.inputValue(), 'hello ❤️')
    await box.press('Enter')
    await log.locator('[data-message-id]').getByText('hello ❤️', { exact: true }).waitFor()
    await exercisePendingSend(other, page.url())
  } finally {
    await other.close()
    await session.send('Emulation.setFocusEmulationEnabled', { enabled: true })
    await session.detach()
    await page.setViewportSize(viewport)
  }
}
