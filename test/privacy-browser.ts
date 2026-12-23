/// <reference lib="dom" />
import assert from 'node:assert/strict'
import type { Page, Request } from 'playwright-core'
import type { State } from '../contract.ts'

export async function exercisePrivacy(
  page: Page,
  capture: (name: string) => Promise<void>,
  receive: (line: string) => void,
  password: string,
) {
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const log = page.getByRole('log', { name: '#radio' })
  const open = async () => {
    await button('Chat options').click()
    await button('History & privacy').click()
  }
  const state = await page.context().request.get(new URL('/api/state', page.url()).href)
  const network = ((await state.json()) as State).networks[0]
  assert.ok(network)
  const origin = new URL(page.url()).origin
  const chat = new URLSearchParams({ networkId: network.id, target: '#radio' })
  const other = await page.context().browser()!.newContext()
  const separate = await other.newPage()
  const previews: string[] = []
  const subscriptions: string[] = []
  const checkStream = (request: Request) => {
    const url = new URL(request.url())
    if (url.pathname === '/api/events' && url.searchParams.has('private'))
      subscriptions.push(url.search)
  }
  page.on('request', checkStream)
  const track = (request: Request) => {
    const url = new URL(request.url())
    if (
      url.host === 'private.example.org' ||
      url.pathname === '/api/preview' ||
      url.pathname.startsWith('/api/link-')
    )
      previews.push(url.pathname)
  }
  const visible = 'Retained across a private view'
  const hidden = 'Sensitive fixture'
  const incoming = (value: string) => receive(':bob!test@example.org PRIVMSG #radio :' + value)
  try {
    await separate.goto(origin)
    await separate.getByLabel('Password', { exact: true }).fill(password)
    await separate.getByRole('button', { name: 'Sign in' }).click()
    await separate.getByTitle('#radio', { exact: true }).click()
    await page.bringToFront()
    incoming(visible)
    await log.getByText(visible).waitFor()
    await separate.getByText(visible).waitFor()
    await open()
    await page.getByText(/about 100,000 lines per network/).waitFor()
    await page.getByLabel('Sensitive chat', { exact: true }).check()
    assert.ok(await page.getByLabel('Permanent logging and statistics').isDisabled())
    await capture('history-privacy')
    const viewport = page.viewportSize()
    assert.ok(viewport)
    await page.setViewportSize({ width: 390, height: 844 })
    await capture('history-privacy-phone')
    await page.setViewportSize(viewport)
    await button('Review changes').click()
    await button('Apply changes').click()
    await page.getByText('Sensitive chat', { exact: true }).waitFor()
    await page.getByText(/Live only/).waitFor()
    await separate.getByText('Sensitive chat', { exact: true }).waitFor()
    assert.ok(subscriptions.length)
    assert.ok(subscriptions.every((value) => /^\?private=[a-zA-Z0-9_-]{32}$/.test(value)))
    await separate.getByText(visible).waitFor({ state: 'detached' })
    assert.equal(await button('Search messages').count(), 0)
    assert.equal(await button('Attach image').count(), 0)
    const history = async () => {
      const response = await other.request.get(origin + '/api/history?' + chat)
      assert.equal(response.status(), 200)
      return (await response.json()).messages
    }
    assert.deepEqual(await history(), [])
    const global = await other.request.get(origin + '/api/search?q=Retained')
    assert.deepEqual((await global.json()).messages, [])
    page.on('request', track)
    incoming(hidden + ' https://private.example.org/image.png')
    await log.getByText(hidden, { exact: false }).waitFor()
    assert.equal(await log.locator('img,.inline-image,.link-card').count(), 0)
    const draft = page.getByLabel('Compose as Alice')
    await draft.fill('/whois bob')
    await draft.press('Enter')
    await log.getByRole('button', { name: 'Hide WHOIS output' }).click()
    await log.getByRole('button', { name: 'Show WHOIS output' }).click()
    await log.getByText('Bob Example', { exact: true }).waitFor()
    assert.equal(await log.getByRole('button', { name: 'Message actions' }).count(), 0)
    assert.deepEqual(await history(), [])
    await draft.fill('Keep ephemeral draft out of storage')
    await capture('sensitive-chat')
    await button('Settings').click()
    await button('Workspace layouts').click()
    await page.getByText('Select a chat without sensitive mode to save a layout.').waitFor()
    assert.equal(await button('Save layout').count(), 0)
    await button('Done').click()
    assert.equal(await draft.inputValue(), 'Keep ephemeral draft out of storage')
    const stored = await page.evaluate(() => {
      window.dispatchEvent(new Event('beforeunload', { cancelable: true }))
      window.dispatchEvent(new Event('pagehide'))
      const data = JSON.stringify(sessionStorage) + JSON.stringify(window.history.state)
      window.dispatchEvent(new Event('pageshow'))
      return data
    })
    assert.ok(!stored.includes('Keep ephemeral draft') && !stored.includes('Sensitive fixture'))
    await draft.clear()
    assert.deepEqual(previews, [])
    await page.getByText(/Live only/).waitFor()
    await draft.fill('/clear')
    await draft.press('Enter')
    incoming('After clearing this screen')
    const after = log.getByText('After clearing this screen')
    await after.waitFor()
    const offset = await after.evaluate((el) => {
      const log = el.closest('[role="log"]')!
      return el.getBoundingClientRect().top - log.getBoundingClientRect().top
    })
    assert.ok(Math.abs(offset) < 15)
    assert.deepEqual(await history(), [])
    await open()
    await page.getByLabel('Sensitive chat', { exact: true }).uncheck()
    await button('Review changes').click()
    await button('Apply changes').click()
    await log.getByText(visible).waitFor()
    await separate.getByText(visible).waitFor()
    assert.ok(!JSON.stringify(await history()).includes(hidden))
    const line = log.locator('.line').filter({ hasText: visible })
    await line.getByRole('button', { name: 'Message actions' }).click()
    await button('Delete local copy…').click()
    await button('Delete locally').click()
    await line.waitFor({ state: 'detached' })
    await separate.getByText(visible).waitFor({ state: 'detached' })
    assert.ok(!JSON.stringify(await history()).includes(visible))

    const logging = page.getByRole('checkbox', { name: 'Permanent logging and statistics' })
    const showStats = async (tab: Page) => {
      await tab.getByRole('button', { name: 'Chat options', exact: true }).click()
      await tab.getByRole('button', { name: 'Channel statistics', exact: true }).click()
    }
    await showStats(page)
    await button('Review logging settings').click()
    assert.equal(await logging.isChecked(), false)
    await logging.check()
    assert.ok(await page.getByLabel('Sensitive chat', { exact: true }).isDisabled())
    await button('Review changes').click()
    await page.getByText(/overrides automatic cleanup/).waitFor()
    await button('Apply changes').click()
    await logging.waitFor({ state: 'detached' })
    await page.getByRole('dialog').waitFor({ state: 'detached' })
    const sample = 'Channel statistics fixture'
    incoming(sample)
    await log.getByText(sample).waitFor()
    await separate.getByText(sample).waitFor()
    await showStats(page)
    const activity = page.getByRole('region', { name: 'Activity over time' })
    const bars = activity.getByRole('button')
    await bars.first().waitFor()
    assert.equal(await bars.count(), 30)
    const point = activity.getByRole('combobox', { name: 'Activity over time' })
    assert.equal(await point.getByRole('option').count(), 30)
    await point.selectOption({ index: 2 })
    assert.equal(await bars.nth(2).getAttribute('aria-pressed'), 'true')
    const total = page.locator('.statistics dd').first()
    const count = Number(await total.innerText())
    assert.ok(count >= 2)
    assert.equal(
      await page.getByRole('region', { name: 'Messages by hour' }).getByRole('button').count(),
      24,
    )
    await page
      .getByRole('region', { name: 'Top speakers' })
      .getByText('bob', { exact: true })
      .waitFor()
    await capture('channel-statistics')
    await button('7 days').click()
    await page.waitForFunction(
      () => document.querySelectorAll('.chart:first-child .bars button').length === 7,
    )
    await bars.first().focus()
    await page.keyboard.press('End')
    assert.ok(await bars.last().evaluate((node) => node === document.activeElement))
    assert.equal(await point.inputValue(), '6')
    await page.setViewportSize({ width: 390, height: 844 })
    assert.ok(await point.evaluate((el) => el.clientHeight >= 24 && el.clientWidth >= 24))
    await capture('channel-statistics-phone')
    assert.ok(
      await page.locator('.modal-body').evaluate((node) => node.scrollWidth <= node.clientWidth),
    )
    await page.setViewportSize(viewport)
    await button('All time').click()
    await button('Refresh statistics').click()
    await total.waitFor()
    await button('Close dialog').click()
    // A second authenticated device sees the same log, including manual deletion.
    await showStats(separate)
    const peerTotal = separate.locator('.statistics dd').first()
    await peerTotal.waitFor()
    assert.equal(Number(await peerTotal.innerText()), count)
    await log
      .locator('.line')
      .filter({ hasText: sample })
      .getByRole('button', { name: 'Message actions' })
      .click()
    await button('Delete local copy…').click()
    await button('Delete locally').click()
    await peerTotal.waitFor({ state: 'detached' })
    await showStats(separate)
    await peerTotal.waitFor()
    assert.equal(Number(await peerTotal.innerText()), count - 1)
    await open()
    assert.ok(await logging.isChecked())
    await logging.uncheck()
    await button('Review changes').click()
    await page.getByText(/Turning off permanent logging/).waitFor()
    await button('Apply changes').click()
    await peerTotal.waitFor({ state: 'detached' })
    await page.getByRole('dialog').waitFor({ state: 'detached' })
    await showStats(page)
    await page.getByText('Permanent logging is off').waitFor()
    await button('Close dialog').click()
  } finally {
    page.off('request', checkStream)
    page.off('request', track)
    await other.close()
  }
}
