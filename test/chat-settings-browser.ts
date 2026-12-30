/// <reference lib="dom" />
import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { Page } from 'playwright-core'
import type { Store } from '../server/store.ts'
import { browserFixture } from './browser-fixture.ts'
import { network } from './fixture.ts'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const room = (page: Page) => page.locator('.sidebar button[title^="#fixture"]')

function seed(store: Store, target: string, text: string) {
  store.append({
    networkId: 'n',
    target,
    nick: 'bob',
    text,
    self: false,
    highlight: false,
    kind: 'message',
  })
}

async function openChat(
  { browser, origin, setup, password }: Awaited<ReturnType<typeof browserFixture>>,
  first = true,
) {
  // Every page has a separate browser context and an independent sign-in.
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  page.setDefaultTimeout(7500)
  const response = await page.request.post(origin + '/api/' + (first ? 'setup' : 'login'), {
    headers: { Origin: origin },
    data: first ? { code: setup, password } : { password },
  })
  assert.equal(response.status(), 200)
  await page.goto(origin)
  await room(page).click()
  await page.getByRole('log', { name: '#fixture' }).waitFor()
  return page
}

async function openOptions(t: TestContext) {
  const fixture = await browserFixture(t, (store) => {
    store.saveNetwork('n', network)
    seed(store, '#fixture', 'Channel line')
    seed(store, '*', 'Console line')
  })
  const page = await openChat(fixture)
  const other = await openChat(fixture, false)
  await button(page, 'Chat options').click()
  async function switchChat() {
    await button(other, 'Close chat').click()
    await room(page).waitFor({ state: 'detached' })
  }
  return { page, store: fixture.store, switchChat }
}

test('the mobile networks menu slides both ways and respects reduced motion', async (t) => {
  const fixture = await browserFixture(t, (store) => store.saveNetwork('n', network))
  const page = await openChat(fixture)
  await page.setViewportSize({ width: 390, height: 844 })
  const pane = page.locator('#pane-sidebar')
  await pane.waitFor({ state: 'hidden' })
  for (const reducedMotion of ['no-preference', 'reduce'] as const) {
    await page.emulateMedia({ reducedMotion })
    for (const opening of [true, false]) {
      const trigger = button(page, opening ? 'Open networks' : 'Close networks')
      const motionType = await trigger.evaluate(async (el: HTMLButtonElement) => {
        const menu = document.querySelector<HTMLElement>('#pane-sidebar')!
        el.click()
        await Promise.resolve()
        const motion = menu
          .getAnimations()
          .find((item) => item instanceof CSSTransition && item.transitionProperty === 'transform')
        if (!motion) return 'instant'
        motion.pause()
        motion.currentTime = Number(motion.effect!.getComputedTiming().duration) / 2
        const box = menu.getBoundingClientRect()
        const visible = getComputedStyle(menu).visibility === 'visible'
        motion.play()
        await motion.finished
        return box.left < 0 && box.right > 0 && visible ? 'slide' : 'missing intermediate frame'
      })
      assert.equal(motionType, reducedMotion === 'no-preference' ? 'slide' : 'instant')
      await pane.waitFor({ state: opening ? 'visible' : 'hidden' })
      assert.equal(await pane.evaluate((el: HTMLElement) => el.inert), !opening)
    }
  }
})

test('the mobile networks menu keeps its scroll position after selecting a channel', async (t) => {
  const channels = Array.from({ length: 40 }, (_, i) => '#room-' + i)
  const fixture = await browserFixture(t, (store) => {
    store.saveNetwork('n', { ...network, channels: ['#fixture', ...channels] })
  })
  const page = await openChat(fixture)
  await page.setViewportSize({ width: 390, height: 844 })
  const open = button(page, 'Open networks')
  const list = page.locator('.network-list')
  const channel = list.locator('button[title^="#room-28"]')
  await open.click()
  // Wait until the target row is fully on screen before scrolling to it.
  await page.locator('#pane-sidebar').evaluate(async (el) => {
    await Promise.all(el.getAnimations().map((motion) => motion.finished))
  })
  await channel.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  const top = await list.evaluate((el) => el.scrollTop)
  assert.ok(top > 0)
  await channel.click()
  await page.getByRole('log', { name: '#room-28' }).waitFor()
  await list.waitFor({ state: 'hidden' })
  await open.click()
  assert.equal(await channel.getAttribute('aria-current'), 'page')
  assert.equal(await list.evaluate((el) => el.scrollTop), top)
})

async function reviewDeletion(page: Page) {
  await button(page, 'History & privacy').click()
  await button(page, 'Review deletion').click()
  await page.getByText('Delete all retained history for #fixture?').waitFor()
}

test('closing a chat on another device dismisses its pending deletion review', async (t) => {
  const { page, switchChat } = await openOptions(t)
  const attempts: string[] = []
  await page.route('**/api/privacy', (route) => {
    attempts.push(route.request().postDataJSON().target)
    return route.abort()
  })
  await reviewDeletion(page)
  await switchChat()
  assert.equal(await page.getByRole('dialog').count(), 0)
  assert.deepEqual(attempts, [])
})

test('a deletion review cannot transfer between networks with the same target', async (t) => {
  const fixture = await browserFixture(t, (store) => {
    store.saveNetwork('n', network)
    store.saveNetwork('other', { ...network, name: 'Second', channels: [] })
  })
  const page = await openChat(fixture)
  const other = await openChat(fixture, false)
  await button(page, 'Test').click()
  await button(page, 'Chat options').click()
  await button(page, 'History & privacy').click()
  await button(page, 'Review deletion').click()
  await page.getByText('Delete all retained history for Server console?').waitFor()
  const removed = await other.request.post(fixture.origin + '/api/remove', {
    headers: { Origin: fixture.origin },
    data: { networkId: 'n' },
  })
  assert.equal(removed.status(), 200)
  await page
    .locator('.sidebar .network-name[aria-current="page"]')
    .filter({ hasText: 'Second' })
    .waitFor()
  assert.equal(await page.getByRole('dialog').count(), 0)
})

test('a new deletion review after fallback only erases the reviewed chat', async (t) => {
  const { page, store, switchChat } = await openOptions(t)
  await reviewDeletion(page)
  await switchChat()
  const confirm = button(page, 'Delete locally')
  assert.equal(await confirm.count(), 0)
  const keys = () => store.sql.all`SELECT key FROM messages ORDER BY id`.map((row) => row.key)
  assert.deepEqual(keys(), ['#fixture', '*'])
  await button(page, 'Chat options').click()
  await button(page, 'History & privacy').click()
  await button(page, 'Review deletion').click()
  await page.getByText('Delete all retained history for Server console?').waitFor()
  const erased = page.waitForResponse('**/api/privacy')
  await confirm.click()
  assert.equal((await erased).status(), 200)
  assert.deepEqual(keys(), ['#fixture'])
})

test('room edits cannot migrate to the fallback chat', async (t) => {
  const { page, store, switchChat } = await openOptions(t)
  await page.getByLabel('Sidebar group').fill('Synthetic Group')
  await switchChat()
  assert.equal(await button(page, 'Save options').count(), 0)
  assert.equal(store.preferences().rooms?.['n/*'], undefined)
  await button(page, 'Chat options').click()
  assert.equal(await page.getByLabel('Sidebar group').inputValue(), '')
  await page.getByLabel('Sidebar group').fill('Console')
  const saved = page.waitForResponse('**/api/preferences')
  await button(page, 'Save options').click()
  assert.ok((await saved).ok())
  assert.equal(store.preferences().rooms?.['n/*']?.group, 'Console')
})

for (const choice of ['Off', 'Click to expand']) {
  test('split view honors ' + choice + ' during and after a failed save', async (t) => {
    const article = 'https://example.org/article'
    const fixture = await browserFixture(t, (store) => {
      store.saveNetwork('n', { ...network, channels: ['#fixture', '#coffee'] })
      seed(store, '#fixture', article)
      for (let i = 1; i < 100; i++) seed(store, '#fixture', 'Test line ' + i)
    })
    const page = await openChat(fixture)
    let previews = 0
    await page.route('**/api/link-preview', (route) => {
      previews++
      return route.fulfill({ json: { title: 'Test card', description: '', thumbnail: false } })
    })
    await button(page, 'Chat options').click()
    await button(page, 'Open split view').click()
    await page.getByRole('dialog').getByText('#coffee', { exact: true }).click()
    await button(page, 'Link previews for #fixture').click()
    const save = Promise.withResolvers<void>()
    await page.route(
      '**/api/preferences',
      async (route) => {
        await save.promise
        return route.abort()
      },
      { times: 1 },
    )
    await page.getByRole('radio', { name: choice, exact: true }).check()
    await button(page, 'Done').click()
    await button(page, 'Swap chats').click()
    const watched = page.locator('#pane-split').getByRole('log', { name: '#fixture' })
    await watched.getByText(article).scrollIntoViewIfNeeded()
    const expand = watched.getByRole('button', { name: 'Show link preview' })
    async function checkChoice() {
      if (choice === 'Off') assert.equal(await watched.locator('.link-card').count(), 0)
      else await expand.waitFor()
      assert.equal(previews, 0)
    }
    try {
      await checkChoice()
    } finally {
      save.resolve()
    }
    await page.getByText('Settings not saved.', { exact: false }).waitFor()
    await checkChoice()
    if (choice === 'Off') await button(page, 'Discard').click()
    else {
      const retried = page.waitForResponse('**/api/preferences')
      await button(page, 'Retry').click()
      assert.ok((await retried).ok())
      await checkChoice()
      await expand.click()
    }
    await watched.getByText('Test card').waitFor()
    assert.equal(previews, 1)
  })
}
