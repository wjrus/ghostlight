/// <reference lib="dom" />
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import type { Page } from 'playwright-core'
import { checkAccessibility, launchBrowser } from './accessibility.ts'

const site = new URL('../site/dist/', import.meta.url)
const origin = 'https://ghostlight.test'

async function checkReflow(page: Page) {
  for (const content of [
    `* { line-height: 1.5 !important; letter-spacing: .12em !important; word-spacing: .16em !important }
     p { margin-bottom: 2em !important }`,
    'html { font-size: 200% }',
  ]) {
    const style = await page.addStyleTag({ content })
    for (const width of [320, 689, 849]) {
      await page.setViewportSize({ width, height: 800 })
      const overflow = await page
        .locator(
          'html, header, header a, .window, .toolbar, .reply-example, .highlights, .terminal, pre',
        )
        .evaluateAll((items) =>
          items
            .filter((el) => el.scrollWidth > el.clientWidth + 1)
            .map((el) => el.className || el.tagName),
        )
      assert.deepEqual(overflow, [], `Overflow at ${width}px with ${content}: ${overflow}`)
    }
    await style.evaluate((el) => {
      el.parentNode?.removeChild(el)
    })
  }
}

test('static site works on phones and desktops with and without scripting', async (t) => {
  // Keep Cloudflare from treating the IRC user and host as an email address.
  const userHost = 'hazel@fm.example'
  assert.ok(!readFileSync(new URL('index.html', site), 'utf8').includes(userHost))
  const assets = new Map(readdirSync(site).map((file) => ['/' + file, new URL(file, site)]))
  const browser = await launchBrowser()
  // macOS WebKit uses Option+Tab for links with default keyboard navigation.
  const tab =
    browser.browserType().name() === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab'
  t.after(() => browser.close())
  const errors: string[] = []
  const routes = new Map([
    ['Join as a guest', '/chat'],
    ['Sign in', '/chat?signin=1'],
    ['Create a public account', '/chat?signup=1'],
  ])
  for (const javaScriptEnabled of [true, false]) {
    const page = await browser.newPage({ javaScriptEnabled, reducedMotion: 'reduce' })
    page.setDefaultTimeout(5000)
    page.on('pageerror', (error) => errors.push(error.message))
    await page.route('**/*', async (route) => {
      const url = new URL(route.request().url())
      if (url.origin === origin && url.pathname === '/chat') {
        // Exercise both same-origin links without starting a live IRC session.
        return route.fulfill({ contentType: 'text/html', body: '<title>Chat</title>' })
      }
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
    if (javaScriptEnabled) await page.evaluate(() => document.fonts.ready.then(() => true))
    const links = await page
      .locator('a')
      .evaluateAll((items) => items.map((a) => a.getAttribute('href')!))
    for (const link of links) {
      if (link.startsWith('#')) assert.equal(await page.locator(link).count(), 1)
      else if (link.startsWith('/')) assert.ok([...routes.values()].includes(link), link)
      else if (!link.includes('://')) assert.ok(assets.has('/' + link), link)
    }
    await page.setViewportSize({ width: 390, height: 844 })
    for (const [name, path] of routes) {
      if (path.endsWith('signup=1')) await page.getByText('How do I stay connected?').click()
      await page.getByRole('link', { name, exact: true }).click()
      assert.equal(page.url(), origin + path)
      await page.goto(origin)
    }
    const install = page.getByRole('link', { name: 'Start a server', exact: true })
    assert.equal(await install.getAttribute('href'), '#install')
    assert.equal(
      await page.getByRole('link', { name: /UnrealIRCd/ }).getAttribute('href'),
      'https://github.com/wjrus/ghostlight/blob/main/demo/README.md',
    )
    const commands = await page.locator('.terminal code').innerText()
    await page.getByRole('link', { name: 'Features', exact: true }).click()
    assert.equal(new URL(page.url()).hash, '#features')
    const features = page.locator('#features')
    const whois = features.locator('summary', { hasText: 'WHOIS' })
    const channels = features.getByText('@#radio +#vinyl')
    assert.ok(await features.getByText(userHost, { exact: true }).isVisible())
    assert.ok(await channels.isVisible())
    await whois.press('Enter')
    assert.ok(await channels.isHidden())
    await whois.press('Space')
    assert.ok(await channels.isVisible())
    assert.equal(
      await page
        .getByRole('link', { name: 'link servers with trusted friends' })
        .getAttribute('href'),
      'https://github.com/wjrus/ghostlight/blob/main/demo/friends.md',
    )
    const answers = page.locator('#questions')
    for (const summary of await answers.locator('summary').all()) {
      const open = await summary.evaluate((node) => node.parentElement!.hasAttribute('open'))
      await summary.click()
      assert.equal(
        await summary.evaluate((node) => node.parentElement!.hasAttribute('open')),
        !open,
      )
    }
    assert.equal(
      await answers.getByRole('link', { name: 'Open #stage' }).getAttribute('href'),
      '/chat',
    )
    await page.goto(origin)
    const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8')
    assert.ok(readme.includes(commands))
    for (const width of [320, 390, 688, 720, 1024, 1440, 1920]) {
      await page.setViewportSize({ width, height: 800 })
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        String(width),
      )
      if (javaScriptEnabled && (width === 320 || width === 1440)) await checkAccessibility(page)
      if (javaScriptEnabled && (width === 390 || width === 1440)) {
        mkdirSync('test-results', { recursive: true })
        // Keep fixed elements outside the shot when capturing a section taller than the viewport.
        await page.setViewportSize({
          width,
          height: await features.evaluate((el) => el.clientHeight + 1),
        })
        await features.screenshot({ path: 'test-results/site-features-' + width + '.png' })
      }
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

    await checkReflow(page)
    await page.keyboard.press(tab)
    assert.equal(await page.locator(':focus').innerText(), 'Skip to content')
    await page.keyboard.press('Enter')
    await page.keyboard.press(tab)
    assert.equal(await page.locator(':focus').getAttribute('href'), '/chat')
    await page.keyboard.press(tab)
    assert.ok(await install.evaluate((el) => el === document.activeElement))
    await page.keyboard.press('Enter')
    assert.equal(new URL(page.url()).hash, '#install')
    await page.getByRole('link', { name: 'Tour', exact: true }).focus()
    await page.keyboard.press('Enter')
    assert.equal(new URL(page.url()).hash, '#tour')
    await page.getByRole('tab', { name: 'Chat' }).press('ArrowRight')
    const scripts = page.getByRole('tabpanel', { name: 'Scripts' })
    await scripts.waitFor()
    await page.keyboard.press(tab)
    const enlarge = page.getByRole('button', { name: 'Enlarge screenshot' })
    assert.ok(await enlarge.evaluate((el) => el === document.activeElement))
    await page.keyboard.press('Enter')
    const viewer = page.getByRole('dialog')
    assert.equal(await viewer.locator('img').getAttribute('src'), 'scripts.png')
    assert.equal(await page.locator(':focus').innerText(), 'Close')
    await checkAccessibility(page)
    await page.keyboard.press(tab)
    assert.equal(await page.locator(':focus').getAttribute('aria-label'), 'Full-size screenshot')
    await page.keyboard.press('Escape')
    await viewer.waitFor({ state: 'hidden' })
    assert.ok(await enlarge.evaluate((el) => el === document.activeElement))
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
