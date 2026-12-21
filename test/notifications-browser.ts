/// <reference lib="dom" />

import assert from 'node:assert/strict'
import type { Page } from 'playwright-core'

// Run the real application and independent event streams in two tabs. Their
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
    const background = await tab(false)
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
  } finally {
    await context.close()
    await page.bringToFront()
  }
}
