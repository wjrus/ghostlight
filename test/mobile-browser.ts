/// <reference lib="dom" />
import assert from 'node:assert/strict'
import type { Page } from 'playwright-core'
import { openSettingsSection } from './settings.ts'

export async function exerciseMobile(
  page: Page,
  capture: (name: string) => Promise<void>,
  receive: (line: string) => void,
) {
  const viewport = page.viewportSize()
  assert.ok(viewport)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const radio = page.getByRole('log', { name: '#radio' })
  const coffee = page.getByRole('log', { name: '#coffee' })
  const sidebar = page.locator('#pane-sidebar')
  const composer = page.getByLabel('Compose as Alice')
  const touch = await page.context().newCDPSession(page)
  async function checkPrefixes(nickSize: number) {
    await page.locator('.members .member').first().waitFor()
    const rows = await page.locator('.members .member').evaluateAll((members) =>
      members.map((member) => {
        const role = member.querySelector('.role')!
        const nick = member.querySelector('.nick')!
        return {
          prefix: role.textContent,
          size: parseFloat(getComputedStyle(role).fontSize),
          nickSize: parseFloat(getComputedStyle(nick).fontSize),
          left: nick.getBoundingClientRect().left,
          right: role.getBoundingClientRect().right,
        }
      }),
    )
    for (const prefix of ['@', '+', '']) assert.ok(rows.some((row) => row.prefix === prefix))
    for (const row of rows) {
      assert.ok(Math.abs(row.size / 14 - 4 / 3) < 0.01)
      assert.equal(row.nickSize, nickSize)
      assert.ok(row.right < row.left)
      assert.equal(row.left, rows[0]!.left)
    }
  }
  async function setSwipe(enabled: boolean) {
    await button('Open networks').click()
    await openSettingsSection(page, 'Chat & presence')
    await page
      .getByRole('checkbox', { name: 'Swipe to open and close networks' })
      .setChecked(enabled)
    await button('Close dialog').click()
    await sidebar.waitFor({ state: 'hidden' })
    await page.getByRole('log').focus()
  }
  async function waitForMenu() {
    await button('Close networks').waitFor()
    await sidebar.evaluate(async (node) => {
      await Promise.all(node.getAnimations().map((motion) => motion.finished))
    })
  }
  async function swipeOnChannel() {
    await waitForMenu()
    const row = await sidebar.getByTitle('#coffee', { exact: true }).boundingBox()
    assert.ok(row)
    await gesture(row.x + row.width - 30, row.y + row.height / 2, -150, 0)
  }
  async function swipe(x = 104, distance = 180, dy = 0) {
    await page.locator('[role="log"][aria-busy="false"]').waitFor()
    const y = await page.getByRole('log').evaluate((node, x) => {
      const rect = node.getBoundingClientRect()
      // Touch hit testing can target a nearby link even where a mouse would miss it.
      const controls = [...node.querySelectorAll('button,a,video,img')].map((n) =>
        n.getBoundingClientRect(),
      )
      // In a keyboard-sized pane a fixed 110px inset can leave only a summary button.
      const start = rect.bottom - Math.min(110, rect.height / 3)
      for (let y = start; y > rect.top + 40; y -= 15) {
        if (
          controls.some(
            (r) => x >= r.left - 26 && x <= r.right + 26 && y >= r.top - 26 && y <= r.bottom + 26,
          )
        )
          continue
        const item = document.elementFromPoint(x, y)
        if (item && node.contains(item) && !item.closest('button,a,video,img')) return y
      }
      throw Error('No open touch target')
    }, x)
    await gesture(x, y, distance, dy)
  }
  async function gesture(x: number, y: number, distance: number, dy: number) {
    function point(fraction: number) {
      return [{ x: x + distance * fraction, y: y + dy * fraction, id: 1 }]
    }
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: point(0) })
    for (const step of [0.3, 0.6, 1])
      await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: point(step) })
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await page.evaluate(
      () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
    )
  }
  async function keyboard(show: boolean, height = 390) {
    await page.evaluate(
      ({ show, height }) => {
        const viewport = window.visualViewport!
        if (show)
          Object.defineProperties(viewport, {
            height: { configurable: true, value: height },
            offsetTop: { configurable: true, value: 90 },
          })
        else {
          Reflect.deleteProperty(viewport, 'height')
          Reflect.deleteProperty(viewport, 'offsetTop')
        }
        viewport.dispatchEvent(new Event('resize'))
      },
      { show, height },
    )
  }
  try {
    // The notification scenario leaves a previous document in the tab.
    // Reserve edge swipes for the browser without letting native Back on
    // Linux unload the fixture while we check the app's gesture handling.
    await touch.send('Page.resetNavigationHistory')
    await checkPrefixes(14)
    await capture('member-prefixes')
    await page.setViewportSize({ width: 320, height: 640 })
    await touch.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
    await button('Open networks').waitFor()
    const heading = page.locator('.chat-heading')
    assert.ok(
      await heading.locator('h1 .truncate').evaluate((el) => el.scrollWidth <= el.clientWidth),
    )
    await button('Open networks').click()
    await waitForMenu()
    assert.ok(await sidebar.evaluate((el) => el.scrollWidth <= el.clientWidth))
    const watch = (await sidebar.locator('.watch-sidebar .lucide').first().boundingBox())!
    const room = (await sidebar.locator('.room .lucide').first().boundingBox())!
    assert.ok(Math.abs(watch.x - room.x) <= 1)
    await capture('networks-narrow')
    const openNetworks = button('Open networks')
    assert.ok(await button('Close networks').evaluate((el) => document.activeElement === el))
    await page.keyboard.press('Escape')
    assert.ok(await openNetworks.evaluate((el) => document.activeElement === el))
    await openNetworks.press('Enter')
    await button('Settings').press('Enter')
    await button('Close dialog').press('Enter')
    assert.ok(await openNetworks.evaluate((el) => document.activeElement === el))
    await openNetworks.click()
    await page.mouse.click(310, 250)
    const membersToggle = page.getByRole('button', { name: /^Show members · \d+$/ })
    await membersToggle.click()
    await checkPrefixes(15)
    await capture('member-prefixes-phone')
    await page.getByLabel('Filter members').fill('Alice')
    await keyboard(true, 260)
    await page.waitForFunction(
      () => document.querySelector('.workspace')?.getBoundingClientRect().height === 260,
    )
    const drawer = (await page.locator('.members').boundingBox())!
    assert.ok(drawer.y >= 90 && drawer.y + drawer.height <= 350)
    assert.ok((await page.locator('.member').first().boundingBox())!.height >= 42)
    await capture('members-keyboard')
    await keyboard(false)
    await button('Close members').click()
    assert.ok(await membersToggle.evaluate((el) => document.activeElement === el))
    await composer.fill('An unsent draft\nwith two lines')
    await button('Formatting and templates').click()
    await button('Text color').click()
    await composer.focus()
    await keyboard(true, 260)
    await page.waitForFunction(
      () => document.querySelector('.workspace')?.getBoundingClientRect().height === 260,
    )
    const editor = (await composer.boundingBox())!
    const tools = (await page.getByRole('group', { name: 'Message formatting' }).boundingBox())!
    assert.ok(editor.width > 250 && tools.y >= 90 && tools.y + tools.height <= editor.y)
    await capture('formatting-keyboard')
    await keyboard(false)
    await composer.press('Escape')
    await composer.clear()
    await page.setViewportSize({ width: 390, height: 844 })
    await radio.focus()
    await swipe(285, -176)
    assert.ok((await sidebar.isHidden()) && (await radio.isVisible()), 'left keeps the same chat')
    await swipe()
    await waitForMenu()
    assert.ok(await button('Close networks').evaluate((el) => document.activeElement === el))
    assert.equal(await sidebar.locator('.room[aria-current=page]').getAttribute('title'), '#radio')
    await swipeOnChannel()
    await sidebar.waitFor({ state: 'hidden' })
    assert.ok(await radio.isVisible(), 'swiping over a channel must not select it')
    assert.ok(await radio.evaluate((el) => document.activeElement === el))
    await setSwipe(false)
    await swipe()
    assert.ok(await sidebar.isHidden(), 'honor this browser’s opt-out')
    await openNetworks.click()
    await swipeOnChannel()
    assert.ok(await button('Close networks').isVisible(), 'opt-out also disables swipe to close')
    await button('Close networks').click()
    await sidebar.waitFor({ state: 'hidden' })
    await setSwipe(true)
    await swipe(24, 150)
    assert.ok(await sidebar.isHidden(), 'browser edge reserved')
    await radio.locator('.messages').evaluate((node) => {
      node.style.minWidth = '600px'
    })
    assert.ok(await radio.evaluate((node) => node.scrollWidth > node.clientWidth))
    await swipe()
    assert.ok(await sidebar.isHidden(), 'horizontal scrolling stays in the log')
    await radio.locator('.messages').evaluate((node) => node.style.removeProperty('min-width'))
    await swipe(104, 180, 100)
    assert.ok(await sidebar.isHidden(), 'diagonal scrolling stays in the log')
    await composer.fill('Unsent mobile draft')
    await keyboard(true)
    await page.waitForFunction(
      () => document.querySelector('.workspace')?.getBoundingClientRect().height === 390,
    )
    const box = await composer.boundingBox()
    assert.ok(box && box.y >= 90 && box.y + box.height <= 480)
    assert.ok((await radio.boundingBox())!.height >= 160, 'Leave space for chat while typing')
    await capture('typing-mobile')
    await swipe()
    assert.ok(await sidebar.isHidden(), 'typing guards navigation')
    await keyboard(false)
    await radio.focus()
    await page.waitForFunction(
      () => document.querySelector('.workspace')?.getBoundingClientRect().height === 844,
    )
    await radio.evaluate((node) => window.getSelection()?.selectAllChildren(node))
    await swipe()
    assert.ok(await sidebar.isHidden(), 'selection guards navigation')
    await page.evaluate(() => window.getSelection()?.removeAllRanges())
    await radio.focus()
    const next = button('Next chat with alerts · 1 remaining')
    receive(':bob!fixture@example.org PRIVMSG #coffee :Mobile unread fixture')
    // Ordinary traffic is still available by manual unread navigation.
    await page.keyboard.press('Control+k')
    const palette = page.getByLabel('Filter chats')
    await palette.press('Alt+u')
    await page.getByRole('option').filter({ hasText: '#coffee' }).waitFor()
    await palette.press('Escape')
    await palette.waitFor({ state: 'hidden' })
    assert.equal(await next.count(), 0)
    assert.match(await page.title(), /^#radio/)
    receive(':bob!fixture@example.org PRIVMSG #coffee :Alice, mobile alert fixture')
    await next.waitFor()
    assert.match(await page.title(), /^\(1\) #radio/)
    assert.match(
      (await page.locator('link[rel="icon"]').getAttribute('href')) ?? '',
      /^data:image\/svg\+xml,/,
    )
    await capture('mobile-unread')
    await next.click()
    await coffee.getByText('Mobile unread fixture', { exact: true }).waitFor()
    await coffee.getByText('Alice, mobile alert fixture', { exact: true }).waitFor()
    await coffee.locator('[aria-current=location]').waitFor()
    await button('Mark read').click()
    await button('Mark read').waitFor({ state: 'hidden' })
    await page.waitForFunction(() => document.title.startsWith('#coffee'))
    assert.equal(await next.count(), 0)
    await coffee.focus()
    await swipe()
    await waitForMenu()
    await sidebar.getByTitle('#radio', { exact: true }).click()
    await radio.waitFor()
    await sidebar.waitFor({ state: 'hidden' })
    assert.equal(await composer.inputValue(), 'Unsent mobile draft')
    await radio.focus()
    await swipe()
    await swipeOnChannel()
    await sidebar.waitFor({ state: 'hidden' })
    assert.equal(await composer.inputValue(), 'Unsent mobile draft')
    await composer.clear()
  } finally {
    // Each keyboard simulation restores the viewport in the page. Avoid
    // evaluating another script during cleanup that could mask a failure.
    await touch.send('Emulation.setTouchEmulationEnabled', { enabled: false })
    await touch.detach()
    await page.setViewportSize(viewport)
  }
}
