/// <reference lib="dom" />
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import type { Page } from 'playwright-core'
import { sections } from '../site/explainers.ts'
import { checkAccessibility, launchBrowser } from './accessibility.ts'
import './wizard-browser.ts'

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
          'html, header, header a, .window, .toolbar, .reply-example, .highlights, .terminal, pre, #topics, .guides, .directory, .story dl, article',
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

const stories = sections.flatMap((section) => section.stories)

async function checkExplainers(page: Page, javaScriptEnabled: boolean) {
  const main = page.getByRole('navigation', { name: 'Main' })
  const oldLink = page.getByRole('link', { name: 'Explainers', exact: true })
  assert.equal(await oldLink.count(), 0)
  await main.getByRole('link', { name: 'Guides' }).press('Enter')
  assert.equal(page.url(), origin + '/guides.html')
  assert.equal(await oldLink.count(), 0)
  assert.equal(await page.locator('h1').count(), 1)
  const browse = page.locator('.explainer-list summary')
  await browse.press('Enter')
  await page.locator('#explainers').waitFor()
  assert.equal(await page.locator('.directory li').count(), stories.length)
  assert.deepEqual(
    await page
      .locator('#first-run a')
      .evaluateAll((links) => links.map((link) => link.getAttribute('href'))),
    ['/explainers/join.html', '/explainers/host.html', '/explainers/restore.html'],
  )
  if (javaScriptEnabled) {
    await checkReflow(page)
    mkdirSync('test-results', { recursive: true })
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 844 })
      await checkAccessibility(page, 'Guides with explainers at ' + width)
      await page.screenshot({ path: 'test-results/site-directory-' + width + '.png' })
    }
  }
  for (const { id, guide, title } of stories) {
    const path = '/explainers/' + id + '.html'
    const link = page.locator('.directory li a[href="' + path + '"]')
    if (id === stories[0].id) await link.press('Enter')
    else await link.click()
    assert.equal(page.url(), origin + path)
    assert.equal(await oldLink.count(), 0)
    assert.equal(await page.locator('h1').textContent(), title)
    assert.equal(
      await page.locator('link[rel="canonical"]').getAttribute('href'),
      'https://ghostlight.chat' + path,
    )
    if (javaScriptEnabled) {
      for (const width of [320, 1440]) {
        await page.setViewportSize({ width, height: 844 })
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), id)
        if (id === 'host') {
          await checkAccessibility(page, title)
          await page.screenshot({
            path: 'test-results/site-explainer-' + width + '.png',
            fullPage: true,
          })
        }
      }
      if (id === 'restore') await checkReflow(page)
    }
    await page.getByRole('link', { name: 'Open the step-by-step guide' }).click()
    assert.equal(page.url(), origin + '/guides.html#' + guide)
    const companion = page.locator('#' + guide + ' a[href="' + path + '"]')
    await companion.click()
    assert.equal(page.url(), origin + path)
    await page.getByRole('link', { name: 'All explainers' }).click()
    assert.equal(page.url(), origin + '/guides.html#explainers')
    await page.locator('.explainer-list[open] #explainers').waitFor()
  }
  for (const path of ['/explainers.html', '/explainers.html#first-run']) {
    await page.goto(origin + path)
    await page.waitForURL(origin + '/guides.html#explainers')
    await page.locator('.explainer-list[open] #explainers').waitFor()
  }
  await page.goto(origin + '/guides.html#first-run')
  await page.locator('#first-run').waitFor()
  await page.goto(origin)
}

async function checkGuides(page: Page, javaScriptEnabled: boolean, commands: string) {
  const lan = 'https://github.com/wjrus/ghostlight/blob/main/docs/lan.md'
  await page.locator(`#install a[href="${lan}"]`).waitFor()
  const home = await page.locator('[id]').evaluateAll((elements) => elements.map((el) => el.id))
  const links = await page
    .locator('a[href^="/guides.html#"]')
    .evaluateAll((items) => items.map((a) => a.getAttribute('href')!.split('#')[1]))
  const topics = [
    'chat',
    'mobile',
    'install',
    'join',
    'restore',
    'media',
    'scripts',
    'host',
    'direct',
    'friends',
  ]
  assert.deepEqual(new Set(links), new Set(topics))
  assert.deepEqual(new Set(stories.map(({ guide }) => guide)), new Set(topics))
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Guides' }).click()
  assert.equal(page.url(), origin + '/guides.html')
  await page.locator(`#install a[href="${lan}"]`).waitFor()
  await page.locator('#install a[href="/install.html"]').waitFor()
  await page.locator('#install a[href="/install.html#upgrade"]').waitFor()
  assert.equal((await page.locator('#install pre code').allTextContents()).join('\n'), commands)
  const host = page.locator('#host details')
  await host.locator('summary').press('Enter')
  const reference = readFileSync(new URL('../demo/README.md', import.meta.url), 'utf8')
  for (const command of await host.locator('pre code').allTextContents()) {
    assert.ok(reference.replaceAll('\n   ', '\n').includes(command))
  }
  for (const href of await page.evaluate(() => Array.from(document.links, (link) => link.href))) {
    const url = new URL(href)
    if (url.origin !== origin) continue
    if (url.pathname === '/') assert.ok(!url.hash || home.includes(url.hash.slice(1)), href)
    else if (url.pathname === '/guides.html')
      assert.equal(await page.locator(url.hash).count(), 1, href)
    else
      assert.ok(
        [
          '/chat',
          '/chat?signin=1',
          '/install.html',
          ...stories.map((story) => '/explainers/' + story.id + '.html'),
        ].includes(url.pathname + url.search),
        href,
      )
  }
  const index = page.getByRole('navigation', { name: 'Guide topics' })
  for (const id of topics) {
    const link = index.locator('a[href="#' + id + '"]')
    const guide = page.getByRole('article', { name: await link.innerText(), exact: true })
    await link.press('Enter')
    assert.equal(new URL(page.url()).hash, '#' + id)
    assert.equal(await guide.getAttribute('id'), id)
    assert.ok(
      await guide.getByRole('heading', { level: 2 }).evaluate((el) => {
        const { top, bottom } = el.getBoundingClientRect()
        return top >= 0 && bottom <= innerHeight
      }),
      id,
    )
    await guide.getByRole('link', { name: 'All guides' }).click()
    assert.equal(new URL(page.url()).hash, '#topics')
  }
  assert.equal(
    await page.getByRole('link', { name: 'managed server setup' }).getAttribute('href'),
    'https://github.com/wjrus/ghostlight/blob/main/demo/README.md#start-a-server-from-your-settings',
  )
  assert.equal(
    await page.getByRole('link', { name: 'Friends host configuration' }).getAttribute('href'),
    'https://github.com/wjrus/ghostlight/blob/main/demo/friends.md#manage-friends-in-settings',
  )
  if (javaScriptEnabled) {
    await checkReflow(page)
    mkdirSync('test-results', { recursive: true })
    for (const width of [320, 390, 1440]) {
      await page.setViewportSize({ width, height: 844 })
      await page.goto(origin + '/guides.html')
      if (width !== 390) await checkAccessibility(page, 'Guides at ' + width)
      if (width !== 320) {
        await page.screenshot({ path: 'test-results/site-guides-' + width + '.png' })
        await page.goto(origin + '/guides.html#install')
        await page.screenshot({ path: 'test-results/site-install-' + width + '.png' })
      }
    }
  }
  await page.getByRole('link', { name: 'Open the chat entrance' }).click()
  assert.equal(page.url(), origin + '/chat')
  await page.goto(origin)
  await page.getByRole('link', { name: 'Installation guide' }).click()
  assert.equal(page.url(), origin + '/guides.html#install')
  await page.getByRole('link', { name: 'Other installation options' }).click()
  assert.equal(page.url(), origin + '/#install')
}

test('static site works on phones and desktops with and without scripting', async (t) => {
  // Keep Cloudflare from treating the IRC user and host as an email address.
  const userHost = 'hazel@fm.example'
  assert.ok(!readFileSync(new URL('index.html', site), 'utf8').includes(userHost))
  const assets = new Map(
    readdirSync(site, { recursive: true, encoding: 'utf8' }).map((file) => [
      '/' + file,
      new URL(file, site),
    ]),
  )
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
      else if (link.startsWith('/'))
        assert.ok(
          [...routes.values(), '/guides.html', '/install.html'].includes(link.split('#')[0]),
          link,
        )
      else if (!link.includes('://')) assert.ok(assets.has('/' + link), link)
    }
    await page.setViewportSize({ width: 390, height: 844 })
    for (const [name, path] of routes) {
      if (path.endsWith('signup=1')) await page.getByText('How do I stay connected?').click()
      await page.getByRole('link', { name, exact: true }).click()
      assert.equal(page.url(), origin + path)
      await page.goto(origin)
    }
    const install = page.getByRole('link', { name: 'Install Ghostlight', exact: true })
    assert.equal(await install.getAttribute('href'), '/install.html')
    assert.equal(
      await page.getByRole('link', { name: 'Upgrade', exact: true }).getAttribute('href'),
      '/install.html#upgrade',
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
      '/guides.html#friends',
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
    await checkGuides(page, javaScriptEnabled, commands)
    await page.goto(origin)
    await checkExplainers(page, javaScriptEnabled)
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
    await page.waitForURL(origin + '/install.html')
    await page.locator('#wizard').waitFor()
    await page.goto(origin)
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
