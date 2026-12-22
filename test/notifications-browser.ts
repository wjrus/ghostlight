/// <reference lib="dom" />

import assert from 'node:assert/strict'
import type { Page } from 'playwright-core'
import { openSettingsSection } from './settings.ts'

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
      localStorage.setItem('ghostlight-display', JSON.stringify({ notify: true }))
      const monitor = new BroadcastChannel('ghostlight-desktop')
      let seen = 0
      monitor.onmessage = ({ data }) => {
        if (data?.seen) document.body.dataset.receipts = String(++seen)
      }
      // Exercise a real audio context and count starts without making noise.
      Object.defineProperty(window, 'AudioContext', {
        value: class extends AudioContext {
          override createOscillator() {
            const oscillator = super.createOscillator()
            const start = oscillator.start.bind(oscillator)
            oscillator.start = (when) => {
              const { dataset } = document.body
              dataset.tones = String(Number(dataset.tones ?? 0) + 1)
              oscillator.disconnect()
              start(when)
            }
            return oscillator
          }
        },
      })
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
        (await navigator.locks.query()).held?.some((lock) =>
          lock.name?.startsWith('ghostlight-view-'),
        ),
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
        !(await navigator.locks.query()).held?.some((lock) =>
          lock.name?.startsWith('ghostlight-alert-'),
        ),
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
      if (notice) assert.equal(notice, 'Ghostlight You were mentioned on IRC.')
    }
    const sounds = () =>
      Promise.all(
        tabs.map((tab) => tab.evaluate(() => Number(document.body.dataset.tones ?? 0))),
      ).then((counts) => counts.reduce((sum, count) => sum + count, 0))
    assert.equal(await sounds(), 0)
    for (const tab of tabs) {
      await openSettingsSection(tab, 'Notifications')
      await tab.getByText('Sounds and quiet hours', { exact: true }).click()
    }
    const tone = foreground.getByLabel('Alert sound')
    assert.equal(await tone.inputValue(), 'off')
    await tone.selectOption('bell')
    await background.getByRole('button', { name: 'Preview sound', disabled: false }).waitFor()
    await foreground.getByRole('button', { name: 'Preview sound' }).click()
    await foreground.waitForFunction(() => document.body.dataset.tones === '1')
    await foreground.getByLabel('Daily quiet hours').check()
    const save = foreground.getByRole('button', { name: 'Save quiet hours' })
    await foreground.getByLabel('Until', { exact: true }).fill('22:00')
    assert.ok(await save.isDisabled())
    await foreground.getByLabel('Until', { exact: true }).fill('07:00')
    await save.click()
    await background.getByLabel('Until', { exact: true }).waitFor()
    await foreground.getByRole('button', { name: '1 hour', exact: true }).click()
    await background.getByRole('button', { name: 'End snooze' }).waitFor()
    // A synthetic push in the real worker reads the same device settings.
    // Stub the OS notification boundary, without subscribing to a push service.
    await background.evaluate(async () => {
      await navigator.serviceWorker.register('/notifications.js')
      await navigator.serviceWorker.ready
    })
    const worker = context
      .serviceWorkers()
      .find((worker) => worker.url().endsWith('/notifications.js'))
    assert.ok(worker)
    const silent = () =>
      worker.evaluate(async () => {
        const { registration } = globalThis as unknown as {
          registration: ServiceWorkerRegistration
        }
        let result: NotificationOptions | undefined
        const original = registration.showNotification
        registration.showNotification = async (_, options) => {
          result = options
        }
        try {
          let pending
          const event = Object.assign(new Event('push'), {
            data: { json: () => ({ kind: 'watch', id: 37 }) },
            waitUntil: (promise: Promise<void>) => {
              pending = promise
            },
          })
          globalThis.dispatchEvent(event)
          await pending
          return result?.silent === true
        } finally {
          registration.showNotification = original
        }
      })
    assert.equal(await silent(), true)
    await foreground.setViewportSize({ width: 390, height: 844 })
    await foreground.getByRole('button', { name: 'End snooze' }).scrollIntoViewIfNeeded()
    await foreground.screenshot({ path: 'test-results/alert-hours-phone.png' })
    assert.ok(
      await foreground
        .getByRole('dialog')
        .evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
    )
    receive(':nora!test@example.org PRIVMSG #radio :Alice, quiet message')
    await receipts(3)
    await foreground.waitForFunction(
      async () =>
        (await navigator.locks.query()).held?.filter((lock) =>
          lock.name?.startsWith('ghostlight-alert-'),
        ).length! <= 1,
    )
    assert.equal(await alerts(), 1)
    assert.equal(await sounds(), 1)
    await foreground.getByLabel('Daily quiet hours').uncheck()
    await save.click()
    await background.getByLabel('Until', { exact: true }).waitFor({ state: 'hidden' })
    await foreground.getByRole('button', { name: 'End snooze' }).click()
    await background.getByRole('button', { name: 'End snooze' }).waitFor({ state: 'hidden' })
    assert.equal(await silent(), false)
    for (const tab of tabs) {
      await tab.evaluate(() =>
        Object.defineProperty(Notification, 'permission', { value: 'denied' }),
      )
      await tab.getByRole('button', { name: 'Close dialog' }).click()
    }
    receive(':nora!test@example.org PRIVMSG #radio :Alice, sound only')
    await receipts(4)
    await Promise.race(
      tabs.map((tab, index) =>
        tab.waitForFunction(
          (before) => Number(document.body.dataset.tones) > before,
          index === 0 ? 1 : 0,
        ),
      ),
    )
    assert.equal(await sounds(), 2)
    assert.equal(await alerts(), 1)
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
