/// <reference lib="dom" />
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const site = new URL('../site/dist/', import.meta.url)
const origin = 'https://ghostlight.test'

test('static site works on phones and desktops with and without scripting', async (t) => {
  const assets = new Map(readdirSync(site).map((file) => ['/' + file, new URL(file, site)]))
  const browser = await chromium.launch({ channel: 'chrome' })
  t.after(() => browser.close())
  const errors: string[] = []
  for (const javaScriptEnabled of [true, false]) {
    const page = await browser.newPage({ javaScriptEnabled, reducedMotion: 'reduce' })
    page.setDefaultTimeout(5000)
    page.on('pageerror', (error) => errors.push(error.message))
    await page.route('**/*', async (route) => {
      const url = new URL(route.request().url())
      const file = assets.get(url.pathname === '/' ? '/index.html' : url.pathname)
      if (url.origin !== origin || !file) {
        errors.push(url.href)
        return route.abort()
      }
      await route.fulfill({ path: fileURLToPath(file) })
    })
    // Exercise the success and failure paths without writing to the user's clipboard.
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          async writeText(value: string) {
            if (document.body.dataset.copied) throw Error('Permission denied')
            document.body.dataset.copied = value
          },
        },
      })
    })
    await page.goto(origin)
    await page.evaluate(() => document.fonts.ready.then(() => true))
    const links = await page
      .locator('a')
      .evaluateAll((items) => items.map((a) => a.getAttribute('href')!))
    for (const link of links) {
      if (link.startsWith('#')) assert.equal(await page.locator(link).count(), 1)
      else if (!link.includes('://')) assert.ok(assets.has('/' + link), link)
    }
    const commands = await page.locator('code').innerText()
    const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8')
    assert.ok(readme.includes(commands))
    for (const width of [320, 390, 688, 720, 1024, 1440, 1920]) {
      await page.setViewportSize({ width, height: 800 })
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        String(width),
      )
    }
    if (!javaScriptEnabled) {
      assert.ok(await page.getByRole('button', { name: 'Copy' }).isHidden())
      assert.equal(
        await page.getByRole('link', { name: 'Scripts', exact: true }).getAttribute('href'),
        'scripts.png',
      )
      await page.close()
      continue
    }

    await page.getByRole('link', { name: 'Take a tour' }).click()
    assert.equal(new URL(page.url()).hash, '#tour')
    await page.getByRole('tab', { name: 'Chat' }).press('ArrowRight')
    const scripts = page.getByRole('tabpanel', { name: 'Scripts' })
    await scripts.waitFor()
    await page.getByRole('button', { name: 'Enlarge screenshot' }).click()
    const viewer = page.getByRole('dialog')
    assert.equal(await viewer.locator('img').getAttribute('src'), 'scripts.png')
    await page.keyboard.press('Escape')
    await viewer.waitFor({ state: 'hidden' })
    await page.setViewportSize({ width: 320, height: 740 })
    await page.getByRole('tab', { name: 'Statistics' }).click()
    await page.getByRole('tabpanel', { name: 'Statistics' }).getByRole('link').click()
    assert.equal(await viewer.locator('img').getAttribute('src'), 'statistics.png')
    await viewer.getByRole('button', { name: 'Close' }).click()
    await page.locator('.phones a').last().click()
    await viewer.waitFor()
    await page.keyboard.press('Escape')
    const copy = page.locator('.copy')
    await copy.click()
    assert.equal(await page.locator('body').getAttribute('data-copied'), commands)
    await copy.click()
    assert.equal(await page.evaluate(() => window.getSelection()?.toString()), commands)
    await page.close()
  }
  assert.deepEqual(errors, [])
})
