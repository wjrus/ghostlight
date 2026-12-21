/// <reference lib="dom" />

import assert from 'node:assert/strict'
import type { Page } from 'playwright-core'

// Run the real application and independent consumers in two tabs. Their
// disposable browser context keeps permissions and tab locks out of the main
// fixture. Headless Chrome may focus multiple tabs, so fix just that input.
export async function exerciseNotifications(page: Page, receive: (line: string) => void) {
  const context = await page
    .context()
    .browser()!
    .newContext({
      storageState: { cookies: await page.context().cookies(), origins: [] },
      viewport: { width: 1366, height: 840 },
    })
  context.setDefaultTimeout(7500)
  const origin = new URL(page.url()).origin
  const streams = async () => {
    const response = await context.request.get(origin + '/api/health')
    assert.ok(response.ok())
    return (await response.json()).streams.streams
  }
  async function tab(visible: boolean) {
    const tab = await context.newPage()
    await tab.addInitScript((visible) => {
      Object.defineProperty(document, 'hidden', { get: () => !visible })
      Object.defineProperty(document, 'hasFocus', { value: () => visible })
      localStorage.setItem('epic-display', JSON.stringify({ notify: true }))
      const monitor = new BroadcastChannel('epic-desktop')
      let seen = 0
      monitor.onmessage = ({ data }) => {
        if (data?.seen) document.body.dataset.receipts = String(++seen)
      }
      Object.defineProperty(window, 'Notification', {
        value: class {
          static permission = 'granted'
          constructor(title: string, options: NotificationOptions) {
            const { dataset } = document.body
            dataset.alerts = String(Number(dataset.alerts ?? 0) + 1)
            dataset.notice = title + ' ' + options.body
          }
          close() {}
        },
      })
    }, visible)
    await tab.goto(origin)
    await tab.getByTitle('#radio', { exact: true }).click()
    await tab.getByRole('log', { name: '#radio' }).waitFor()
    return tab
  }
  try {
    const foreground = await tab(true)
    const initial = await streams()
    const background = await tab(false)
    assert.equal(await streams(), initial, 'same-session Chrome tabs share one connection')
    const tabs = [foreground, background]
    const live = () =>
      foreground.waitForFunction(async () =>
        (await navigator.locks.query()).held?.some((lock) => lock.name?.startsWith('epic-view-')),
      )
    const receipts = (expected: number) =>
      Promise.all(
        tabs.map((tab) =>
          tab.waitForFunction((count) => Number(document.body.dataset.receipts) >= count, expected),
        ),
      )
    const alerts = async () =>
      (
        await Promise.all(
          tabs.map((tab) => tab.evaluate(() => Number(document.body.dataset.alerts ?? 0))),
        )
      ).reduce((sum, count) => sum + count, 0)
    await live()
    receive(':nora!test@example.org PRIVMSG #radio :Alice, this message is visible')
    await receipts(1)
    await foreground.waitForFunction(
      async () =>
        !(await navigator.locks.query()).held?.some((lock) => lock.name?.startsWith('epic-alert-')),
    )
    assert.equal(await alerts(), 0)
    await foreground.getByTitle('#coffee', { exact: true }).click()
    await foreground.getByRole('log', { name: '#coffee' }).waitFor()
    await live()
    receive(':nora!test@example.org PRIVMSG #radio :Alice, this message needs attention')
    await receipts(2)
    await Promise.race(
      tabs.map((tab) => tab.waitForFunction(() => Boolean(document.body.dataset.alerts))),
    )
    assert.equal(await alerts(), 1)
    for (const tab of tabs) {
      const notice = await tab.evaluate(() => document.body.dataset.notice)
      if (notice) assert.equal(notice, 'EPIC You were mentioned on IRC.')
    }
    await foreground.close()
    receive(':nora!test@example.org PRIVMSG #radio :Shared stream still active')
    await background.getByText('Shared stream still active', { exact: true }).waitFor()
    assert.equal(await streams(), initial)

    // Exercise the fallback and native Last-Event-ID reconnect. Taking over
    // the disposable tab's feed closes its HTTP response without touching IRC.
    const direct = await context.newPage()
    await direct.addInitScript(() => {
      Object.defineProperty(window, 'SharedWorker', { value: undefined })
      class Observe extends EventSource {
        constructor(url: string) {
          super(url)
          const counters = document.body.dataset
          for (const name of ['state', 'sync', 'counts', 'message']) {
            this.addEventListener(name, (event) => {
              counters.cursor = (event as MessageEvent).lastEventId
              if (name === 'state') counters.states = String(Number(counters.states ?? 0) + 1)
            })
          }
          this.addEventListener('stream', ({ data }) => {
            if (JSON.parse(data).resumed) counters.resumed = 'yes'
          })
        }
      }
      Object.defineProperty(window, 'EventSource', { value: Observe })
    })
    await direct.goto(origin)
    await direct.getByTitle('#radio', { exact: true }).click()
    await direct.getByText('Shared stream still active', { exact: true }).waitFor()
    assert.equal(await streams(), initial + 1)
    await direct.evaluate(async () => {
      const cursor = document.body.dataset.cursor
      if (!cursor) throw new Error('Missing event cursor')
      const response = await fetch('/api/events?sync=1&cursor=' + cursor)
      await response.body?.cancel()
    })
    receive(':nora!test@example.org PRIVMSG #radio :During the interruption')
    await direct.waitForFunction(() => document.body.dataset.resumed === 'yes')
    const recovered = direct.getByText('During the interruption', { exact: true })
    await recovered.waitFor()
    assert.equal(await recovered.count(), 1)
    assert.equal(await direct.locator('body').getAttribute('data-states'), '1')
  } finally {
    await context.close()
    await page.bringToFront()
  }
}
