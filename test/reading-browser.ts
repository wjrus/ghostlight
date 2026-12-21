/// <reference lib="dom" />

import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import type { Page } from 'playwright-core'
import { displayDefaults, type State } from '../contract.ts'
import { HistoryReader } from '../server/history.ts'
import { Store } from '../server/store.ts'
import { defaultLibrary } from '../themes.ts'
import { network } from './fixture.ts'

// Exercise real history queries in an isolated browser tab. The synthetic
// transcript, read markers, preferences and draft stay out of the IRC fixture.
export async function exerciseReading(page: Page) {
  const tab = await page.context().newPage()
  tab.setDefaultTimeout(7500)
  const store = new Store(':memory:', randomBytes(32))
  const reader = new HistoryReader(store)
  const networkId = 'reader'
  const config = { ...network, channels: ['#reading', '#pictures'] }
  store.saveNetwork(networkId, config)
  const message = {
    networkId,
    target: '#reading',
    kind: 'message' as const,
    nick: 'bob',
    self: false,
    highlight: false,
  }
  for (let i = 1; i <= 310; i++) {
    const lookup = i >= 289 && i <= 294
    store.append({
      ...message,
      highlight: i === 143,
      text: 'Synthetic row ' + i,
      ...(lookup ? { kind: 'output' as const, lookup: { type: 'whois' as const, id: 'one' } } : {}),
    })
  }
  for (let i = 0; i < 25; i++)
    store.append({
      ...message,
      target: '#pictures',
      text: 'https://images.example.org/' + (i === 23 ? 'article' : i + '.png'),
    })
  store.read(networkId, '#pictures', 335)
  const state: State = {
    themeRevision: defaultLibrary.revision,
    preferences: { revision: 1, order: [], imagesOnly: {}, display: displayDefaults },
    scripts: [],
    networks: [
      {
        ...config,
        id: networkId,
        hasServerPassword: false,
        hasSaslPassword: false,
        currentNick: 'Alice',
        status: 'online',
        error: '',
        chats: store
          .chats(networkId)
          .map((chat) => ({ ...chat, joined: true, topic: '', members: [] })),
      },
    ],
  }
  const reads: number[] = []
  const png = await tab.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 410
    canvas.height = 240
    return canvas.toDataURL().split(',')[1]
  })
  await tab.addInitScript((snapshot) => {
    class Events extends EventTarget {
      receive = (event: Event) =>
        this.dispatchEvent(
          new MessageEvent('message', { data: JSON.stringify((event as CustomEvent).detail) }),
        )
      constructor() {
        super()
        window.addEventListener('fixture-message', this.receive)
        queueMicrotask(() =>
          this.dispatchEvent(new MessageEvent('state', { data: JSON.stringify(snapshot) })),
        )
      }
      close() {
        window.removeEventListener('fixture-message', this.receive)
      }
    }
    Object.defineProperty(window, 'EventSource', { value: Events })
  }, state)
  let historyRequests = 0
  let failReturn = false
  await tab.route('**/api/**', async (route) => {
    const request = route.request()
    const { pathname, searchParams } = new URL(request.url())
    if (pathname === '/api/history' || pathname === '/api/search') {
      if (failReturn && searchParams.get('around') === '233') {
        failReturn = false
        return route.fulfill({ status: 503, json: { error: 'Fixture retry' } })
      }
      if (pathname === '/api/history') historyRequests++
      return route.fulfill({ json: await reader.read(pathname, searchParams) })
    }
    if (pathname === '/api/link-preview')
      return route.fulfill({
        json: { title: 'Synthetic article', description: '', thumbnail: true },
      })
    if (pathname === '/api/preview' || pathname === '/api/link-thumbnail')
      return route.fulfill({ contentType: 'image/png', body: Buffer.from(png, 'base64') })
    if (pathname === '/api/read') reads.push(request.postDataJSON().through)
    const data: Record<string, unknown> = {
      '/api/session': { authenticated: true, needsSetup: false },
      '/api/themes': defaultLibrary,
      '/api/reading': { bookmarks: [], reminders: [], handled: [] },
      '/api/preferences': state.preferences,
      '/api/state': state,
    }
    return route.fulfill({ json: data[pathname] ?? { ok: true } })
  })
  const button = (name: string) => tab.getByRole('button', { name, exact: true })
  const chat = (name: string) => tab.getByTitle(name, { exact: true }).click()
  const line = (id: number) => tab.locator(`[data-message-id="${id}"]`)
  const log = tab.getByRole('log', { name: '#reading' })
  const back = button('Return to reading')
  async function followLive(id: number) {
    await line(id).waitFor()
    await tab.waitForFunction(() => {
      const node = document.querySelector('[role="log"]')!
      return (
        node.scrollHeight - node.clientHeight - node.scrollTop < 1 &&
        !node.matches('[aria-busy="true"]')
      )
    })
    assert.equal(await button('Jump to latest').isVisible(), false)
  }
  async function incoming(text: string) {
    const { message: next } = store.append({ ...message, text, self: true })
    await tab.evaluate(
      (detail) => window.dispatchEvent(new CustomEvent('fixture-message', { detail })),
      next,
    )
    return next.id
  }
  async function checkAnchor() {
    await tab.waitForFunction(() => {
      const row = document.querySelector('[data-message-id="233"]')
      const container = row?.closest('[role="log"]')
      return (
        row &&
        container &&
        !container.matches('[aria-busy="true"]') &&
        Math.abs(row.getBoundingClientRect().top - container.getBoundingClientRect().top + 11) < 2
      )
    })
  }
  try {
    await tab.goto(page.url())
    await chat('#reading')
    await line(310).waitFor()
    await delay(500)
    assert.deepEqual(reads, [])
    await button('Hide WHOIS output').click()
    await line(290).waitFor({ state: 'detached' })
    await button('Show WHOIS output').click()
    await line(290).waitFor()
    await line(233).evaluate((node) => {
      node.scrollIntoView({ block: 'start' })
      node.closest('[role="log"]')!.scrollTop += 11
    })
    await button('Jump to latest').waitFor()
    await checkAnchor()
    await chat('#pictures')
    await chat('#reading')
    await checkAnchor()
    await tab.reload()
    await checkAnchor()
    const count = historyRequests
    const reconnect = tab.waitForResponse((response) => response.url().includes('/api/history?'))
    await tab.evaluate(() => {
      window.dispatchEvent(new Event('pagehide'))
      window.dispatchEvent(new Event('pageshow'))
    })
    await reconnect
    await checkAnchor()
    assert.ok(historyRequests > count)
    await button('Search messages').click()
    await tab.getByLabel('Search this chat').fill('Synthetic row 125')
    await button('Search').click()
    await button('Show in context').waitFor()
    await button('Back to chat').click()
    await checkAnchor()
    assert.equal(await back.isVisible(), false)
    await tab.keyboard.press('Alt+Shift+u')
    await tab
      .getByRole('dialog')
      .getByText(/Synthetic row 143/)
      .first()
      .waitFor()
    await button('Open chat').click()
    await tab.locator('.destination[data-message-id="143"]').waitFor()
    await back.click()
    await checkAnchor()
    await tab.getByRole('button', { name: /First unread/ }).click()
    await line(1).locator('.unread').waitFor()
    await back.waitFor()
    await delay(500)
    assert.deepEqual(reads, [])
    await button('Load newer messages').click()
    await line(200).waitFor()
    assert.equal(await log.locator('.line').count(), 200)
    await button('Search messages').click()
    await tab.getByLabel('Search this chat').fill('Synthetic row 123')
    await button('Search').click()
    await button('Show in context').click()
    await tab.locator('.destination[data-message-id="123"]').waitFor()
    await line(122).waitFor()
    await line(124).waitFor()
    const viewport = tab.viewportSize()!
    await tab.setViewportSize({ width: 390, height: 844 })
    assert.ok(await log.evaluate((node) => node.scrollWidth <= node.clientWidth))
    await line(123).getByRole('button', { name: 'Message actions' }).click()
    await button('Quote in reply').click()
    const composer = tab.getByLabel('Compose as Alice')
    assert.match(await composer.inputValue(), /^> <bob> Synthetic row 123/)
    await composer.clear()
    await tab.setViewportSize(viewport)
    // A second jump, deliberate scrolling and a reload must all preserve
    // the pre-jump point, including its offset within a partially read row.
    await line(98).evaluate((node) => node.scrollIntoView({ block: 'start' }))
    await tab.waitForFunction(
      () =>
        Math.abs(
          document.querySelector('[data-message-id="98"]')!.getBoundingClientRect().top -
            document.querySelector('[role="log"]')!.getBoundingClientRect().top,
        ) < 2,
    )
    await tab.reload()
    await line(98).waitFor()
    await back.press('Enter')
    await checkAnchor()
    assert.equal(await back.isVisible(), false)
    assert.ok(await log.evaluate((node) => document.activeElement === node))

    // Page without retaining hundreds of buttons or moving the reader behind the dialog.
    await tab.keyboard.press('Alt+Shift+u')
    await button('All unread').click()
    const items = tab.locator('.results [aria-current]')
    await items.first().filter({ hasText: 'Synthetic row 310' }).waitFor()
    assert.equal(await items.count(), 100)
    await button('Older results').click()
    await items.first().filter({ hasText: 'Synthetic row 204' }).waitFor()
    assert.equal(await items.count(), 100)
    await button('Newer results').click()
    await items.first().filter({ hasText: 'Synthetic row 310' }).waitFor()
    await button('Close dialog').click()
    await checkAnchor()
    assert.deepEqual(reads, [])
    // Notification deep links can arrive while the newly opened chat's
    // initial history fetch is still pending.
    await chat('#pictures')
    const url = new URL(tab.url())
    url.hash = 'message=145'
    await tab.goto('about:blank')
    await tab.goto(url.href)
    await tab.locator('.destination[data-message-id="145"]').waitFor()
    failReturn = true
    await back.click()
    await tab.getByRole('alert').filter({ hasText: 'Fixture retry' }).waitFor()
    assert.ok(await back.isVisible())
    await log.getByRole('button', { name: 'Try again' }).click()
    await checkAnchor()
    await button('Jump to latest').click()
    await followLive(310)
    await delay(500)
    assert.deepEqual(reads, [])
    const marked = tab.waitForResponse((response) => response.url().endsWith('/api/read'))
    await button('Mark read').click()
    await marked
    assert.deepEqual(reads, [310])
    // From the live edge, return to the newest message, including arrivals
    // during the jump, then keep following subsequent incoming messages.
    await button('Search messages').click()
    await tab.getByLabel('Search this chat').fill('Synthetic row 121')
    await button('Search').click()
    await button('Show in context').click()
    await line(121).waitFor()
    const next = await incoming('Arrived while reading')
    await button('1 new').waitFor()
    await back.click()
    await followLive(next)
    await followLive(await incoming('Following live'))

    await chat('#pictures')
    const pictures = tab.getByRole('log', { name: '#pictures' })
    const last = line(335).locator('.thumbnail')
    const card = line(334).locator('.link-card')
    const thumbnail = card.getByAltText('Link thumbnail')
    await thumbnail.waitFor()
    const cardHeight = await card.evaluate((node) => node.getBoundingClientRect().height)
    await last.click()
    const viewer = tab.getByRole('img', { name: 'Full-size image' })
    await viewer.waitFor()
    const height = await last.evaluate((node) => node.getBoundingClientRect().height)
    await pictures.evaluate((node) => {
      node.scrollTop = 0
    })
    await line(311).getByAltText('Shared image').waitFor()
    await last.locator('img').waitFor({ state: 'detached' })
    await thumbnail.waitFor({ state: 'detached' })
    assert.ok(
      Math.abs((await card.evaluate((node) => node.getBoundingClientRect().height)) - cardHeight) <
        1,
    )
    assert.ok(
      Math.abs((await last.evaluate((node) => node.getBoundingClientRect().height)) - height) < 1,
    )
    assert.equal(await viewer.evaluate((image: HTMLImageElement) => image.naturalWidth), 410)
    await button('Close dialog').click()
    await button('Jump to latest').click()
    await thumbnail.waitFor()
    await last.getByAltText('Shared image').waitFor()
    await tab.waitForFunction(() => {
      const log = document.querySelector('[role="log"]')!
      return log.scrollHeight - log.clientHeight - log.scrollTop < 1
    })
  } finally {
    await tab.close()
    await reader.stop()
    store.close()
    await page.bringToFront()
  }
}
