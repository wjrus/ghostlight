/// <reference lib="dom" />
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import type { Page } from 'playwright-core'
import { checkAccessibility, launchBrowser } from './accessibility.ts'

const url = 'http://127.0.0.1:' + (process.env.STAGE_TEST_PORT ?? '8788')
const isolated =
  !!process.env.STAGE_TEST_PORT &&
  /^ghostlight-stage-check-[a-f0-9]{16}$/.test(process.env.COMPOSE_PROJECT_NAME ?? '')

// Run against the otherwise empty local demo stack only. Count names without
// collecting argv, credentials or any user's IRC traffic.
function interpreters() {
  const program = `
    const fs = require('node:fs')
    console.log(fs.readdirSync('/proc').filter(entry => {
      if (!/^\\d+$/.test(entry)) return false
      try {return fs.readFileSync('/proc/'+entry+'/comm','utf8').trim() === 'epic5'} catch {return false}
    }).length)
  `
  return Number(
    execFileSync(
      'docker',
      ['compose', '-f', 'demo/compose.yaml', 'exec', '-T', 'engine', 'node', '-e', program],
      { encoding: 'utf8' },
    ),
  )
}

test(
  'separate guest sessions share IRC, resume across tabs and release their EPIC5 processes',
  { timeout: 90000 },
  async (t) => {
    const browser = await launchBrowser()
    t.after(() => browser.close())
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
    const desktop = await context.newPage()
    const phone = await browser.newPage({ viewport: { width: 390, height: 844 } })
    const pages = [desktop, phone]
    const failures: string[] = []
    for (const page of pages) {
      page.setDefaultTimeout(8000)
      page.on('pageerror', () => failures.push('uncaught browser error'))
    }
    const join = (page: Page) => page.getByRole('button', { name: 'Join #stage' })
    const input = (page: Page) => page.getByRole('textbox', { name: 'Message #stage' })
    const nick = async (page: Page) => {
      await page.getByText('Live', { exact: true }).waitFor()
      const name = await page.locator('.welcome .self').innerText()
      assert.match(name, /^Ghost[0-9a-f]{8}$/)
      return name
    }
    await t.waitFor(() => assert.equal(interpreters(), 0, 'Use an empty local stage'), {
      timeout: 36000,
      interval: 1000,
    })
    mkdirSync('test-results', { recursive: true })
    for (const page of pages) {
      await page.goto(url)
      await join(page).waitFor()
      await checkAccessibility(page, 'Guest entry')
      await page.screenshot({
        path: 'test-results/stage-join-' + page.viewportSize()?.width + '.png',
      })
      await join(page).focus()
      await page.keyboard.press('Enter')
      await nick(page)
    }
    const first = await nick(desktop),
      second = await nick(phone)
    assert.notEqual(first, second)
    assert.equal(interpreters(), 2)
    await desktop.getByRole('list', { name: 'Members' }).getByText(second).waitFor()
    async function send(page: Page, text: string) {
      await input(page).fill(text)
      await input(page).press('Enter')
    }
    await send(desktop, 'Hello from the balcony!')
    await phone.getByText('Hello from the balcony!', { exact: true }).waitFor()
    await send(phone, '/me waves from the wings')
    await desktop.locator('.action').getByText('waves from the wings', { exact: true }).waitFor()
    await send(desktop, '/me keeps $N and ; /quit literal')
    await phone
      .locator('.action')
      .getByText('keeps $N and ; /quit literal', { exact: true })
      .waitFor()
    for (const page of pages) {
      await checkAccessibility(page, 'Guest chat')
      await page.screenshot({
        path: 'test-results/stage-chat-' + page.viewportSize()?.width + '.png',
      })
      assert.equal(
        await page.locator('html').evaluate((el) => el.scrollWidth <= el.clientWidth),
        true,
      )
    }
    await desktop.reload()
    assert.equal(await nick(desktop), first)
    await desktop.getByText('waves from the wings', { exact: true }).waitFor()
    const extra = await desktop.context().newPage()
    await extra.goto(url)
    assert.equal(await nick(extra), first)
    assert.equal(interpreters(), 2)
    const rejected = await desktop.request.post(url + '/api/input', {
      headers: { Origin: url },
      data: { text: '/alias hello {echo ignored}' },
    })
    assert.equal(rejected.status(), 400)
    await desktop.getByRole('button', { name: 'Leave' }).click()
    await join(extra).waitFor()
    await join(desktop).waitFor()
    await t.waitFor(() => assert.equal(interpreters(), 1), {
      timeout: 4000,
      interval: 300,
    })
    const request = phone.context().request
    await phone.goto('about:blank')
    const active = async () => (await (await request.get(url + '/api/session')).json()).active
    assert.equal(await active(), true)
    await t.waitFor(async () => assert.equal(await active(), false), {
      timeout: 36000,
      interval: 1000,
    })
    await t.waitFor(() => assert.equal(interpreters(), 0), { timeout: 4000, interval: 300 })
    assert.deepEqual(failures, [])
  },
)

test(
  'a burst of 16 guests fills the room and the next join is refused',
  { timeout: 30000 },
  async (t) => {
    assert.equal(interpreters(), 0, 'Use an empty local stage')
    const cookies: string[] = []
    const api = (path: string, cookie = '') =>
      fetch(url + '/api/' + path, {
        method: path === 'events' ? 'GET' : 'POST',
        headers: { Origin: url, Cookie: cookie, 'Content-Type': 'application/json' },
        body: path === 'events' ? undefined : '{}',
        signal: AbortSignal.timeout(15000),
      })
    t.after(async () => {
      await Promise.all(cookies.map((cookie) => api('leave', cookie)))
      await t.waitFor(() => assert.equal(interpreters(), 0), { timeout: 4000, interval: 300 })
    })
    async function join() {
      const res = await api('join')
      const key = res.headers.get('set-cookie')?.split(';')[0]
      if (key) cookies.push(key)
      return res.status
    }
    const statuses = await Promise.all(Array.from({ length: 16 }, join))
    assert.ok(
      statuses.every((status) => status === 200),
      'Use a fresh stage with no recent joins',
    )
    assert.equal(new Set(cookies).size, 16)
    assert.equal(await join(), 429)
    async function seeRoom(cookie: string) {
      const res = await api('events', cookie)
      assert.equal(res.status, 200)
      const reader = res.body!.getReader()
      const decoder = new TextDecoder()
      let pending = ''
      try {
        for (;;) {
          const { value, done } = await reader.read()
          assert.ok(!done, 'A guest disconnected during registration')
          const lines = (pending + decoder.decode(value, { stream: true })).split('\n')
          pending = lines.pop()!
          for (const line of lines) {
            if (!line.startsWith('data: ')) continue
            const state = JSON.parse(line.slice(6))
            if (state.online && state.members.length === 16) return state.nick
          }
        }
      } finally {
        await reader.cancel()
      }
    }
    const nicks = await Promise.all(cookies.map(seeRoom))
    assert.equal(new Set(nicks).size, 16)
    assert.equal(interpreters(), 16)
  },
)

// Only create accounts in the isolated scripts/verify-stage fixture.
test(
  'a guest can save an active chat, sign out, receive DMs and resume',
  { skip: !isolated, timeout: 90000 },
  async (t) => {
    const browser = await launchBrowser()
    t.after(() => browser.close())
    const alice = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    const bob = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
    const input = (page: Page, name: string) =>
      page.getByRole('textbox', { name: 'Message ' + name, exact: true })
    const nickname = 'Rehearsal' + randomBytes(3).toString('hex')
    const password = randomBytes(18).toString('hex')
    const send = async (page: Page, chat: string, message: string) => {
      await input(page, chat).fill(message)
      await input(page, chat).press('Enter')
    }
    for (const page of [alice, bob]) {
      page.setDefaultTimeout(8000)
      await page.goto(url)
      await button(page, 'Join #stage').click()
      await page.getByText('Live', { exact: true }).waitFor()
    }
    const other = await bob.locator('.welcome .self').innerText()
    await send(alice, '#stage', '/join #backstage')
    await send(alice, '#backstage', 'Remember this room')
    await alice.getByText('Remember this room', { exact: true }).waitFor()
    await input(alice, '#backstage').fill('Unsent draft')
    await button(alice, 'Sign up').click()
    const dialog = alice.getByRole('dialog')
    await dialog.waitFor()
    await checkAccessibility(alice, 'Guest signup')
    await alice.screenshot({ path: 'test-results/stage-signup.png' })
    await dialog.locator('[autocomplete=username]').fill(nickname)
    for (const field of await dialog.locator('input[type=password]').all())
      await field.fill(password)
    await dialog.getByRole('checkbox').check()
    await button(alice, 'Create account').click()
    await button(alice, 'Add network').waitFor()
    await alice.locator('.welcome .self').getByText(nickname, { exact: true }).waitFor()
    assert.equal(await input(alice, '#backstage').inputValue(), 'Unsent draft')
    assert.equal(interpreters(), 2)
    await alice.screenshot({ path: 'test-results/stage-account.png' })
    await button(alice, 'Add network').click()
    await dialog.getByText('Server hostname').waitFor()
    await checkAccessibility(alice, 'Add a network')
    await alice.keyboard.press('Escape')
    await button(alice, 'Sign out options').click()
    await dialog.getByRole('button', { name: 'Sign out', exact: true }).click()
    await button(alice, 'Join #stage').waitFor()
    assert.equal(interpreters(), 2)
    // The account must keep its presence and accept messages after the
    // 30-second expiry that applies to anonymous guests.
    await delay(31000)
    assert.equal(interpreters(), 2)
    await bob.getByRole('list', { name: 'Members' }).getByText(nickname).waitFor()
    await send(bob, '#stage', '/msg ' + nickname + ' Kept while signed out')
    await bob.getByText('Kept while signed out', { exact: true }).waitFor()
    await button(alice, 'Sign in').click()
    await dialog.locator('[autocomplete=username]').fill(nickname)
    await dialog.locator('input[type=password]').fill(password)
    await dialog.getByRole('button', { name: 'Sign in', exact: true }).click()
    await alice.getByRole('navigation').getByTitle(other, { exact: true }).click()
    await alice.getByText('Kept while signed out', { exact: true }).waitFor()
    await button(alice, '#backstage').click()
    await alice.getByText('Remember this room', { exact: true }).waitFor()
    await button(alice, 'Sign out options').click()
    await button(alice, 'Disconnect & sign out').click()
    await button(bob, 'Leave').click()
    await t.waitFor(() => assert.equal(interpreters(), 0), { timeout: 5000, interval: 300 })
  },
)
