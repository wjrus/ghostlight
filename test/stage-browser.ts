/// <reference lib="dom" />
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import type { Page } from 'playwright-core'
import type { Session, State } from '../contract.ts'
import { checkAccessibility, launchBrowser } from './accessibility.ts'
import { savePreference } from './link-browser.ts'
import { openSettingsSection } from './settings.ts'

const url = 'http://127.0.0.1:' + (process.env.STAGE_TEST_PORT ?? '8788')
const isolated =
  !!process.env.STAGE_TEST_PORT &&
  /^ghostlight-stage-check-[a-f0-9]{16}$/.test(process.env.COMPOSE_PROJECT_NAME ?? '')

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const join = (page: Page) => button(page, 'Join #stage')
const input = (page: Page) => page.getByRole('textbox', { name: /^Compose as / })
const log = (page: Page, name: string) => page.getByRole('log', { name, exact: true })
const member = (page: Page, name: string) =>
  page.getByRole('complementary', { name: 'Channel members' }).getByText(name, { exact: true })

async function nick(page: Page) {
  await log(page, '#stage').waitFor()
  const label = await input(page).getAttribute('aria-label')
  const match = /^Compose as (Ghost[0-9a-f]{8})$/.exec(label ?? '')
  assert.ok(match, 'Expected a temporary guest nickname')
  return match[1]
}

async function send(page: Page, text: string) {
  await input(page).fill(text)
  await input(page).press('Enter')
}

async function localOnly(page: Page) {
  assert.equal(await button(page, 'Add network').count(), 0)
  assert.equal(await button(page, 'Network settings').count(), 0)
  const session: Session = await (await page.request.get(url + '/api/session')).json()
  assert.ok(session.authenticated && session.stage?.localOnly && session.stage.identity)
  assert.equal(!!session.stage.scripts, !!session.stage.account)
  assert.equal(await button(page, 'EPIC5 scripts').count(), session.stage.account ? 1 : 0)
  const headers = { Origin: url, 'X-Ghostlight-Identity': session.stage.identity }
  const external = await page.request.post(url + '/api/network', {
    headers,
    data: {
      name: 'Outside',
      host: 'irc.example.org',
      port: 6697,
      tls: true,
      nick: 'Rehearsal',
      username: 'test',
      realname: 'Rehearsal',
      channels: [],
      autoConnect: false,
      saslUsername: '',
    },
  })
  assert.equal(external.status(), 403)
  const alias = await page.request.post(url + '/api/input', {
    headers,
    data: {
      networkId: session.stage.networkId,
      target: '#stage',
      text: '/alias hello {echo ignored}',
    },
  })
  assert.equal(alias.status(), session.stage.account ? 200 : 400)
}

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
    await t.waitFor(() => assert.equal(interpreters(), 0, 'Use an empty local stage'), {
      timeout: 36000,
      interval: 1000,
    })
    mkdirSync('test-results', { recursive: true })
    for (const asset of ['/site.css', '/site.js', '/chat.png', '/guides.html', '/guides.css']) {
      assert.equal((await desktop.request.get(url + asset)).status(), 404)
    }
    for (const page of pages) {
      await page.goto(url)
      await page.waitForURL(url + '/chat')
      await join(page).waitFor()
      await checkAccessibility(page, 'Guest entry')
      await page.screenshot({
        path: 'test-results/stage-join-' + page.viewportSize()?.width + '.png',
      })
      await button(page, '/quit').click()
      const sample = page.locator('.line code')
      const example = await sample.innerText()
      await button(page, 'Another signoff').click()
      assert.notEqual(await sample.innerText(), example)
      const session: Session = await (await page.request.get(url + '/api/session')).json()
      assert.equal(session.authenticated, false)
      assert.ok(session.stage && !session.stage.website)
      await button(page, 'Suggest a nickname').click()
      const suggestion = page.getByLabel('Guest nickname')
      assert.ok(await suggestion.inputValue())
      await suggestion.fill('Admin')
      await join(page).click()
      await page
        .getByRole('alert')
        .filter({ hasText: /reserved/ })
        .waitFor()
      await suggestion.fill('')
      await join(page).focus()
      await page.keyboard.press('Enter')
      await nick(page)
    }
    const first = await nick(desktop),
      second = await nick(phone)
    assert.notEqual(first, second)
    assert.equal(interpreters(), 2)
    await member(desktop, second).waitFor()
    await localOnly(desktop)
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
    await send(desktop, '/whois ' + second)
    const replies = log(desktop, '#stage').locator('.whois')
    await replies.locator('.heading').getByText(second, { exact: true }).waitFor()
    await replies.locator('.reply-end').waitFor({ state: 'attached' })
    await desktop.reload()
    assert.equal(await nick(desktop), first)
    await desktop.getByText('waves from the wings', { exact: true }).waitFor()
    const extra = await desktop.context().newPage()
    await extra.goto(url + '/chat')
    assert.equal(await nick(extra), first)
    assert.equal(interpreters(), 2)
    await button(desktop, 'Leave').click()
    await join(extra).waitFor()
    await join(desktop).waitFor()
    await t.waitFor(() => assert.equal(interpreters(), 1), {
      timeout: 4000,
      interval: 300,
    })
    const request = phone.context().request
    await phone.goto('about:blank')
    const active = async () =>
      (await (await request.get(url + '/api/session')).json()).authenticated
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
    type Guest = { cookie: string; identity: string }
    const guests: Guest[] = []
    const post = (path: string, guest?: Guest) =>
      fetch(url + '/api/' + path, {
        method: 'POST',
        headers: {
          Origin: url,
          'Content-Type': 'application/json',
          ...(guest && { Cookie: guest.cookie, 'X-Ghostlight-Identity': guest.identity }),
        },
        body: '{}',
        signal: AbortSignal.timeout(15000),
      })
    t.after(async () => {
      await Promise.all(guests.map((guest) => post('logout', guest)))
      await t.waitFor(() => assert.equal(interpreters(), 0), { timeout: 8000, interval: 300 })
    })
    async function enter() {
      const res = await post('guest')
      if (res.ok) {
        const cookie = res.headers.get('set-cookie')?.split(';')[0]
        const session: Session = await res.json()
        assert.ok(cookie && session.stage?.identity)
        guests.push({ cookie, identity: session.stage.identity })
      }
      return res.status
    }
    const statuses = await Promise.all(Array.from({ length: 16 }, enter))
    assert.ok(
      statuses.every((status) => status === 200),
      'Use a fresh stage with no recent joins',
    )
    assert.equal(new Set(guests.map((guest) => guest.cookie)).size, 16)
    assert.equal(new Set(guests.map((guest) => guest.identity)).size, 16)
    assert.equal(await enter(), 429)
    async function seeRoom({ cookie, identity }: Guest) {
      const res = await fetch(url + '/api/events?identity=' + encodeURIComponent(identity), {
        headers: { Origin: url, Cookie: cookie },
        signal: AbortSignal.timeout(15000),
      })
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
            const state: Partial<State> = JSON.parse(line.slice(6))
            const network = state.networks?.[0]
            if (network?.status !== 'online') continue
            const room = network.chats.find((chat) => chat.target === '#stage')
            if (room?.members.length === 16) return network.currentNick
          }
        }
      } finally {
        await reader.cancel()
      }
    }
    const nicks = await Promise.all(guests.map(seeRoom))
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
    const nickname = 'Rehearsal' + randomBytes(3).toString('hex')
    const password = randomBytes(18).toString('hex')
    for (const page of [alice, bob]) {
      page.setDefaultTimeout(8000)
      await page.goto(url + '/chat')
      await join(page).click()
      await nick(page)
    }
    const other = await nick(bob)
    await member(alice, other).waitFor()
    await send(alice, '/nick ' + nickname)
    await alice.getByLabel('Compose as ' + nickname, { exact: true }).waitFor()
    await member(bob, nickname).waitFor()
    await send(alice, '/join #backstage')
    const backstage = log(alice, '#backstage')
    await backstage.waitFor()
    await send(alice, 'Remember this room')
    await backstage.getByText('Remember this room', { exact: true }).waitFor()
    await input(alice).fill('Unsent draft')
    await button(alice, 'Sign up').click()
    const dialog = alice.getByRole('dialog')
    await dialog.waitFor()
    await checkAccessibility(alice, 'Guest signup')
    await alice.screenshot({ path: 'test-results/stage-signup.png' })
    assert.equal(await dialog.locator('[autocomplete=username]').inputValue(), nickname)
    for (const field of await dialog.locator('input[type=password]').all())
      await field.fill(password)
    await dialog.getByRole('checkbox').check()
    await button(alice, 'Create account').click()
    await button(alice, 'Sign out options').waitFor()
    await alice.getByLabel('Compose as ' + nickname, { exact: true }).waitFor()
    await backstage.waitFor()
    assert.equal(await input(alice).inputValue(), 'Unsent draft')
    await localOnly(alice)
    await button(alice, 'EPIC5 scripts').click()
    await button(alice, 'Try an example').click()
    await alice.getByLabel(/Autoload/).check()
    await button(alice, 'Test draft').click()
    const trial = alice.getByRole('dialog', { name: 'Test draft' })
    await trial.getByLabel(/Optional test inputs/).fill('/webhello')
    await button(alice, 'Run in lab').click()
    await trial
      .getByRole('log')
      .getByText(/Hello from EPIC5/)
      .waitFor()
    await trial.getByRole('button', { name: 'Close dialog' }).click()
    await button(alice, 'Save & load').click()
    await alice.locator('.report').filter({ hasText: 'No loader errors reported' }).waitFor()
    await alice.screenshot({ path: 'test-results/member-scripts.png' })
    await button(alice, 'Close dialog').click()
    await backstage.waitFor()
    assert.equal(interpreters(), 2)
    await alice.screenshot({ path: 'test-results/stage-account.png' })
    await button(alice, 'Chat options').click()
    await button(alice, 'History & privacy').click()
    await alice.getByText(/about 1,000 lines across your chats/).waitFor()
    await button(alice, 'Close dialog').click()
    await openSettingsSection(alice, 'Appearance')
    await checkAccessibility(alice, 'Stage settings')
    const seconds = dialog.getByRole('checkbox', { name: 'Show seconds in timestamps' })
    await savePreference(alice, () => seconds.check())
    await alice.keyboard.press('Escape')
    await button(alice, 'Themes').click()
    await button(alice, 'Daylight').click()
    await button(alice, 'Save & apply').click()
    await dialog.waitFor({ state: 'hidden' })
    await alice.locator('.workspace[data-theme="daylight"]').waitFor()
    await backstage.and(alice.locator('.seconds')).waitFor()
    await button(alice, 'Sign out options').click()
    await dialog.getByRole('button', { name: 'Sign out', exact: true }).click()
    await join(alice).waitFor()
    assert.equal(interpreters(), 2)
    // The account must keep its presence and accept messages after the
    // 30-second expiry that applies to anonymous guests.
    await delay(31000)
    assert.equal(interpreters(), 2)
    await member(bob, nickname).waitFor()
    await send(bob, '/msg ' + nickname + ' Kept while signed out')
    await bob.getByRole('navigation').getByTitle(nickname, { exact: true }).click()
    await log(bob, nickname).getByText('Kept while signed out', { exact: true }).waitFor()
    await bob.getByRole('navigation').getByTitle('#stage', { exact: true }).click()
    // A clean profile proves the account has the theme and display settings.
    const returning = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    returning.setDefaultTimeout(8000)
    await returning.goto(url + '/?signin=1')
    await returning.waitForURL(url + '/chat?signin=1')
    const signin = returning.getByRole('dialog', { name: 'Sign in' })
    await signin.locator('[autocomplete=username]').fill(nickname)
    await signin.locator('input[type=password]').fill(password)
    await signin.getByRole('button', { name: 'Sign in', exact: true }).click()
    await returning.waitForURL(url + '/chat')
    await returning.locator('.workspace[data-theme="daylight"]').waitFor()
    const chats = returning.getByRole('navigation')
    await chats.getByTitle(other, { exact: true }).click()
    await log(returning, other).getByText('Kept while signed out', { exact: true }).waitFor()
    await chats.getByTitle('#backstage', { exact: true }).click()
    const restored = log(returning, '#backstage')
    await restored.and(returning.locator('.seconds')).waitFor()
    await restored.getByText('Remember this room', { exact: true }).waitFor()
    assert.equal(await input(returning).inputValue(), '')
    await localOnly(returning)
    await send(returning, '/webhello')
    await restored.getByText(/Hello from EPIC5/).waitFor()
    // Sign back in from the original, separately authenticated browser.
    // Both contexts must keep receiving live messages on the same IRC seat.
    await alice.goto(url + '/chat?signin=1')
    const again = alice.getByRole('dialog', { name: 'Sign in' })
    await again.locator('[autocomplete=username]').fill(nickname)
    await again.locator('input[type=password]').fill(password)
    await again.getByRole('button', { name: 'Sign in', exact: true }).click()
    await alice.getByRole('navigation').getByTitle('#backstage', { exact: true }).click()
    await backstage.waitFor()
    await send(alice, 'Both screens')
    await restored.getByText('Both screens', { exact: true }).waitFor()
    await send(returning, 'Still one nickname')
    await backstage.getByText('Still one nickname', { exact: true }).waitFor()
    assert.equal(interpreters(), 2)
    await openSettingsSection(returning, 'Account')
    await button(returning, 'Account security').click()
    await button(returning, 'Revoke').waitFor()
    await button(alice, 'Sign out options').click()
    await button(alice, 'Sign out').click()
    await join(alice).waitFor()
    await button(returning, 'Revoke').waitFor({ state: 'hidden' })
    await button(returning, 'Close dialog').click()
    await button(returning, 'Sign out options').click()
    await button(returning, 'Sign out').click()
    const guestNick = 'OtherGuest'
    await returning.getByLabel('Guest nickname').fill(guestNick)
    await join(returning).click()
    await returning.getByLabel('Compose as ' + guestNick, { exact: true }).waitFor()
    await member(bob, guestNick).waitFor()
    await input(returning).fill('Guest draft')
    await button(returning, 'Sign in').click()
    await signin.getByText(/discards its chat history/).waitFor()
    await signin.locator('[autocomplete=username]').fill(nickname)
    await signin.locator('input[type=password]').fill('incorrect password')
    await signin.getByRole('button', { name: 'Sign in', exact: true }).click()
    await signin.getByRole('alert').waitFor()
    await button(returning, 'Close dialog').click()
    await returning.getByLabel('Compose as ' + guestNick, { exact: true }).waitFor()
    assert.equal(await input(returning).inputValue(), 'Guest draft')
    await button(returning, 'Sign in').click()
    await signin.locator('[autocomplete=username]').fill(nickname)
    await signin.locator('input[type=password]').fill(password)
    await signin.getByRole('button', { name: 'Sign in', exact: true }).click()
    await returning.getByLabel('Compose as ' + nickname, { exact: true }).waitFor()
    await returning.locator('.workspace[data-theme="daylight"]').waitFor()
    assert.equal(await input(returning).inputValue(), '')
    await member(bob, guestNick).waitFor({ state: 'hidden' })
    await button(returning, 'Edit Ghostlight').click()
    const network = returning.getByRole('dialog', { name: 'Network settings' })
    const changed = nickname + 'Away'
    await network.getByLabel('Nickname', { exact: true }).fill(changed)
    await button(returning, 'Change nickname').click()
    await member(bob, changed).waitFor()
    await button(returning, 'Done').click()
    await returning.getByLabel('Compose as ' + changed, { exact: true }).waitFor()
    await button(returning, 'Sign out options').click()
    await button(returning, 'Disconnect & sign out').click()
    await button(bob, 'Leave').click()
    await t.waitFor(() => assert.equal(interpreters(), 0), { timeout: 5000, interval: 300 })
  },
)

test(
  'The public sign-in dialog also creates an account without first joining as a guest',
  { skip: !isolated, timeout: 30000 },
  async (t) => {
    const browser = await launchBrowser()
    t.after(() => browser.close())
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
    page.setDefaultTimeout(8000)
    const account = 'Encore' + randomBytes(3).toString('hex')
    const password = randomBytes(24).toString('hex')
    const login = page.getByRole('dialog', { name: 'Sign in' })
    const signup = page.getByRole('dialog', { name: 'Sign up' })
    await page.goto(url + '/chat?signin=1')
    await login.waitFor()
    await checkAccessibility(page, 'Public sign-in')
    await login.locator('input[type=password]').fill(password)
    await login.getByRole('button', { name: 'Sign up' }).click()
    await signup.waitFor()
    assert.equal(await signup.locator('input[type=password]').first().inputValue(), '')
    await signup.getByRole('button', { name: 'Sign in' }).click()
    await login.waitFor()
    await page.goto(url + '/chat?signup=1')
    await signup.waitFor()
    await checkAccessibility(page, 'Public registration')
    assert.equal(interpreters(), 0)
    await signup.locator('[autocomplete=username]').fill(account)
    for (const field of await signup.locator('input[type=password]').all())
      await field.fill(password)
    await signup.getByRole('checkbox').check()
    await signup.getByRole('button', { name: 'Create account' }).click()
    await log(page, '#stage').waitFor()
    await page.getByLabel('Compose as ' + account, { exact: true }).waitFor()
    assert.equal(interpreters(), 1)
    const session = await (await page.request.get(url + '/api/session')).json()
    assert.equal(session.stage.account, account)
    const end = await page.request.post(url + '/api/logout', {
      data: { disconnect: true },
      headers: { Origin: url, 'X-Ghostlight-Identity': session.stage.identity },
    })
    assert.equal(end.status(), 200)
  },
)
