/// <reference lib="dom" />

import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Page } from 'playwright-core'
import { pastePage } from '../server/pastes.ts'
import { makeSetup } from '../server/setup.ts'
import { presetNames } from '../themes.ts'
import { checkAccessibility } from './accessibility.ts'
import { browserFixture } from './browser-fixture.ts'
import { network } from './fixture.ts'
import { openSettingsSection, selectSettingsSection } from './settings.ts'

const desktop = { width: 1280, height: 880 }
const narrow = { width: 320, height: 640 }

async function checkBothWidths(page: Page, state: string) {
  await checkAccessibility(page, state)
  await page.setViewportSize(narrow)
  await page.evaluate(async () => {
    // Simulate the WCAG 1.4.12 user stylesheet under the production CSP.
    const sheet = new CSSStyleSheet()
    sheet.replaceSync(`* { letter-spacing: .12em !important; word-spacing: .16em !important;
      line-height: 1.5 !important } p { margin-bottom: 2em !important }`)
    document.adoptedStyleSheets.push(sheet)
    // Let matchMedia listeners and ResizeObserver finish the change to phone layout.
    await new Promise<void>((done) =>
      requestAnimationFrame(() => requestAnimationFrame(() => done())),
    )
  })
  try {
    await checkAccessibility(page, state + ' at 320px with text spacing')
    const overflow = await page
      .locator(
        'html, .gateway, .auth, .workspace, .chat, .chat-heading, .transcript .scroll, .composer, dialog[open], dialog[open] .modal-body, dialog[open] .stack, .settings-content, .editor, .library, .tabs, .options, .filters button',
      )
      .evaluateAll((items) =>
        items
          .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 1)
          .map((el) => el.className || el.tagName),
      )
    assert.deepEqual(overflow, [], state + ' horizontal overflow at 320px: ' + overflow.join(', '))
  } finally {
    await page.evaluate(() => {
      document.adoptedStyleSheets.pop()
    })
    await page.setViewportSize(desktop)
  }
}

async function checkSettings(page: Page) {
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true })
  const current = dialog.getByRole('tab', { selected: true })
  const menu = dialog.getByRole('combobox', { name: 'Settings section' })
  await page.getByRole('button', { name: 'Settings', exact: true }).press('Enter')
  await dialog.getByRole('button', { name: 'Close dialog' }).press('Tab')
  for (const name of [
    'Appearance',
    'Chat & presence',
    'Previews',
    'Notifications',
    'Keyboard shortcuts',
    'Shared files',
    'System',
    'Account',
  ]) {
    assert.equal((await current.innerText()).trim(), name)
    assert.ok(await current.evaluate((el) => el === document.activeElement))
    const panel = dialog.getByRole('tabpanel', { name, exact: true })
    assert.equal(await current.getAttribute('aria-controls'), await panel.getAttribute('id'))
    for (const summary of await panel.locator('details > summary').all()) await summary.click()
    await checkBothWidths(page, 'Settings · ' + name)
    await current.press('ArrowDown')
  }
  assert.equal(await current.innerText(), 'Appearance')
  await current.press('End')
  await current.press('ArrowUp')
  assert.equal(await current.innerText(), 'System')
  await current.press('Home')
  await current.press('Tab')
  assert.ok(
    await dialog
      .getByRole('button', { name: /^Themes/ })
      .evaluate((el) => el === document.activeElement),
  )

  // A form draft and section selection survive changing sections and rotating the screen.
  await selectSettingsSection(page, 'Chat & presence')
  const names = dialog.getByLabel('Preferred nicknames')
  await names.fill('Alice, Alice_')
  await page.setViewportSize(narrow)
  assert.equal(await menu.locator('option:checked').innerText(), 'Chat & presence')
  await selectSettingsSection(page, 'Previews')
  assert.ok(!(await names.isVisible()))
  await selectSettingsSection(page, 'Chat & presence')
  assert.equal(await names.inputValue(), 'Alice, Alice_')
  await page.setViewportSize(desktop)

  // Tools share one dialog and support nested Back, Escape and direct section changes.
  const settings = page.getByRole('dialog')
  const button = (name: string) => settings.getByRole('button', { name, exact: true })
  await selectSettingsSection(page, 'System')
  const shell = await dialog.elementHandle()
  await button('System health').click()
  assert.equal(await settings.count(), 1)
  assert.ok(await settings.evaluate((node, original) => node === original, shell))
  assert.equal(await settings.getByRole('tab', { selected: true }).innerText(), 'System')
  const manage = button('Manage uploaded media')
  await manage.click()
  const refreshed = page.waitForResponse('**/api/health')
  await button('Back to System health').click()
  assert.ok((await refreshed).ok())
  assert.ok(await manage.evaluate((el) => el === document.activeElement))
  await page.keyboard.press('Escape')
  await dialog.waitFor()
  assert.ok(await button('System health').evaluate((el) => el === document.activeElement))
  await selectSettingsSection(page, 'Shared files')
  await button('Uploaded media').click()
  await settings.getByRole('tab', { name: 'Account' }).click()
  await button('Account security').click()
  await button('Back to Settings').click()
  assert.equal(await current.innerText(), 'Account')
  await page.setViewportSize(narrow)
  await selectSettingsSection(page, 'Shared files')
  await button('Shared pastes').click()
  await button('Back to Settings').click()
  assert.equal(await menu.locator('option:checked').innerText(), 'Shared files')
  await selectSettingsSection(page, 'System')
  await button('Backup and restore').click()
  await settings
    .getByRole('combobox', { name: 'Settings section' })
    .selectOption({ label: 'Chat & presence' })
  assert.equal(await names.inputValue(), 'Alice, Alice_')
  await page.setViewportSize(desktop)
  await selectSettingsSection(page, 'Appearance')
  const themes = dialog.getByRole('button', { name: /^Themes/ })
  await themes.click()
  await button('Back to Settings').click()
  assert.ok(await themes.evaluate((el) => el === document.activeElement))

  // A failed sync still offers recovery after switching to a different section.
  await selectSettingsSection(page, 'Appearance')
  const seconds = dialog.getByRole('checkbox', { name: 'Show seconds in timestamps' })
  const before = await seconds.isChecked()
  const unsaved = dialog.getByRole('alert').filter({ hasText: 'Settings not saved' })
  await page.route('**/api/preferences', (route) => route.abort(), { times: 2 })
  await seconds.setChecked(!before)
  await unsaved.waitFor()
  await selectSettingsSection(page, 'Notifications')
  await dialog.getByRole('button', { name: 'Discard changes' }).click()
  await selectSettingsSection(page, 'Appearance')
  assert.equal(await seconds.isChecked(), before)
  await seconds.setChecked(!before)
  await unsaved.waitFor()
  const saved = page.waitForResponse('**/api/preferences')
  await dialog.getByRole('button', { name: 'Retry' }).click()
  assert.ok((await saved).ok())
  await unsaved.waitFor({ state: 'hidden' })
  assert.equal(await seconds.isChecked(), !before)
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
}

test(
  'WCAG A and AA checks for setup, the workspace, dialogs and every supplied palette',
  { timeout: 120000 },
  async (t) => {
    const { browser, origin, password, setup } = await browserFixture(t, (store) => {
      store.saveNetwork('n', network)
      const messages = [
        'Welcome to #fixture',
        'Alice, see https://example.org',
        '\x0301Black\x0f and \x0300white\x0f',
        '\x0304,04Red on red\x0f and \x04101010,111111RGB\x0f',
      ]
      for (const [index, text] of messages.entries())
        store.append({
          networkId: 'n',
          target: '#fixture',
          nick: 'bob',
          text,
          self: false,
          highlight: index === 1,
          kind: 'message',
        })
      for (const text of [
        '*** Nova is user@cloak.example.org (Nova Example)',
        '*** on channels: @#radio +#music #fixture',
        '*** Nova has been idle 17 minutes, signed on at Thu Jan 01 12:34:56 2026',
        '*** Nova is using modes +ioxz bcd',
        '*** Nova is an IRC Operator (admin) [example-admin]',
        '*** Nova is in security-groups: unknown-users,webirc-users,tls-users',
        '*** Nova 192.0.2.1 192.0.2.1 is connecting via WebIRC gateway example',
        '*** Nova is connecting from *@192.0.2.58 192.0.2.58',
        '*** Nova is using a Secure Connection [TLSv1.3/TLS_AES_256_GCM_SHA384]',
        '*** nova End of /WHOIS list.',
      ])
        store.append({
          networkId: 'n',
          target: '#fixture',
          nick: '',
          text,
          self: false,
          highlight: false,
          kind: 'output',
          lookup: { type: 'whois', id: 'one' },
        })
      const output = {
        networkId: 'n',
        nick: '',
        self: false,
        highlight: false,
        kind: 'output' as const,
      }
      for (const text of [
        '#fixture        Nova      H@  user@cloak.example.org (Nova Example)',
        '#fixture        Sage      G+  away@studio.example.org (Sage)',
        '*** irc.example.org #fixture End of /WHO list.',
      ])
        store.append({ ...output, target: '#fixture', text })
      for (const text of [
        '*** Channel Users Topic',
        '*** #studio\t12     On the air',
        '*** #radio\t4      ' + 'x'.repeat(130),
        '*** End of /LIST ',
      ])
        store.append({ ...output, target: '*', text })
      for (const text of [
        '*** irc.example.org      irc.example.org      0 Example IRC',
        '*** relay.example.org    irc.example.org      1 Relay',
        '*** * End of LINKS ',
      ])
        store.append({ ...output, target: '*', text, lookup: { type: 'links', id: 'two' } })
    })
    // Standalone documents also need to work with a long origin or unbroken text.
    const standalone = await browser.newPage({ viewport: desktop })
    await standalone.setContent(makeSetup('https://' + 'a'.repeat(50) + '.example.org').html)
    await standalone.locator('summary').click()
    await checkBothWidths(standalone, 'Private setup file')
    const paste = pastePage('a'.repeat(32) + '.txt', Buffer.from('x'.repeat(300)), Date.now())
    for (const colorScheme of ['light', 'dark'] as const) {
      await standalone.emulateMedia({ colorScheme })
      await standalone.setContent(paste.toString())
      await checkBothWidths(standalone, 'Paste in ' + colorScheme)
    }
    await standalone.close()

    const page = await browser.newPage({ viewport: desktop, reducedMotion: 'reduce' })
    page.setDefaultTimeout(7500)
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    const close = async () => {
      await button('Close dialog').click()
      await page.getByRole('dialog').waitFor({ state: 'hidden' })
    }
    await page.goto(origin)
    await page.getByRole('heading', { name: 'Set up Ghostlight' }).waitFor()
    await checkBothWidths(page, 'Terminal setup')
    await button('Use a setup code').press('Enter')
    assert.ok(
      await page
        .getByLabel('Setup code', { exact: true })
        .evaluate((el) => el === document.activeElement),
    )
    await checkBothWidths(page, 'Setup code')
    await button('Set up in the terminal').press('Enter')
    assert.ok(await button('Check again').evaluate((el) => el === document.activeElement))
    await button('Use a setup code').press('Enter')
    await page.getByLabel('Setup code', { exact: true }).fill(setup)
    await page.getByLabel('New password', { exact: true }).fill(password)
    await page.getByLabel('Confirm password', { exact: true }).fill(password)
    await button('Create password').click()
    await page
      .getByTitle(/#fixture/)
      .first()
      .click()
    const log = page.getByRole('log', { name: '#fixture' })
    await log.getByText('Welcome to', { exact: false }).waitFor()
    assert.equal(
      await log.getByRole('link').evaluate((el) => getComputedStyle(el).textDecorationLine),
      'underline',
    )
    const replies = log.locator('.whois')
    assert.deepEqual(await replies.locator('dt').allTextContents(), [
      'User',
      'Name',
      'Channels',
      'Idle',
      'Signed on',
      'Modes',
      'Snomask',
      'Operator',
      'Groups',
      'Gateway',
      'Via',
      'IP',
      'Security',
    ])
    assert.deepEqual((await replies.locator('dd').allTextContents()).slice(-8), [
      '+ioxz',
      'bcd',
      'IRC Operator (admin) [example-admin]',
      'unknown-users, webirc-users, tls-users',
      'example (WEBIRC)',
      '192.0.2.1',
      '192.0.2.58',
      'Secure connection [TLSv1.3/TLS_AES_256_GCM_SHA384]',
    ])
    assert.equal(await replies.locator('time').count(), 1)
    const columns = await replies
      .locator('dd')
      .evaluateAll((items) => items.map((item) => item.getBoundingClientRect().left))
    assert.equal(new Set(columns).size, 1, 'WHOIS values share a column across messages')
    assert.equal(await replies.getByRole('button', { name: 'Message actions' }).count(), 10)
    assert.equal(await button('@#radio').getAttribute('title'), 'Open #radio')
    await log.screenshot({ path: 'test-results/operator-whois.png' })
    await page.setViewportSize(narrow)
    await t.waitFor(async () => {
      assert.ok(
        await replies.evaluateAll(
          (items) => items.length === 10 && items.every((el) => el.scrollWidth <= el.clientWidth),
        ),
      )
    })
    await replies
      .getByText('Groups', { exact: true })
      .evaluate((el) => el.scrollIntoView({ block: 'center' }))
    await log.screenshot({ path: 'test-results/operator-whois-phone.png' })
    // Keep this a non-scrolling transcript for the keyboard test, including the operator rows.
    await page.setViewportSize({ ...desktop, height: 1080 })
    await t.waitFor(async () =>
      assert.ok(await log.evaluate((el) => el.scrollHeight <= el.clientHeight)),
    )
    await button('Hide WHOIS output').press('Enter')
    await button('Show WHOIS output').waitFor()
    assert.equal(await replies.locator('dt').count(), 0)
    await button('Show WHOIS output').press('Space')
    await button('@#radio').waitFor()
    await page.setViewportSize(desktop)
    await button('Hide WHO output').click()
    await button('Search messages').click()
    await page.getByLabel('Search this chat').fill('away@studio')
    await button('Search').click()
    await button('Show in context').waitFor()
    assert.equal(await log.locator('.reply-frame').count(), 0)
    await button('Show in context').click()
    const selected = log.locator('[aria-current=location] .reply-frame.who')
    await selected.getByText('Sage', { exact: true }).first().waitFor()
    await selected.getByRole('button', { name: 'Message actions' }).click()
    await page
      .getByRole('dialog')
      .getByText(/G\+\s+away@studio/)
      .waitFor()
    await close()
    await button('Return to reading').click()
    await button('Hide WHO output').waitFor()
    await page.locator('.network-name').click()
    await button('Hide LIST output').waitFor()
    await button('Hide LINKS output').waitFor()
    const consoleLog = page.getByRole('log', { name: 'Test' })
    assert.equal(await consoleLog.locator('time').count(), 2)
    assert.equal(await consoleLog.getByRole('button', { name: 'Message actions' }).count(), 7)
    assert.equal(await button('#studio').getAttribute('title'), 'Open #studio')
    await checkBothWidths(page, 'Channel list and server links')
    await button('Hide LIST output').press('Enter')
    await button('Show LIST output').waitFor()
    assert.equal(await consoleLog.locator('.list button[title="Open #studio"]').count(), 0)
    await button('Show LIST output').press('Space')
    await button('#studio').waitFor()
    await page
      .getByTitle(/#fixture/)
      .first()
      .click()
    await button('Hide WHO output').waitFor()

    if (browser.browserType().name() === 'chromium') {
      // Forced colors are applied at paint time. Check the actual focus and
      // platform colors here, then scan each author-supplied palette below.
      await page.emulateMedia({ forcedColors: 'active', reducedMotion: 'reduce' })
      await button('Skip to composer').press('Enter')
      const composer = page.getByRole('textbox', { name: 'Compose as Alice' })
      assert.ok(
        await composer.evaluate((el) => {
          const box = el.closest('.compose-box')!
          const style = getComputedStyle(box)
          return (
            matchMedia('(forced-colors: active)').matches &&
            el === document.activeElement &&
            el.checkVisibility() &&
            style.outlineStyle !== 'none' &&
            style.outlineColor !== style.backgroundColor
          )
        }),
      )
      await page.emulateMedia({ forcedColors: 'none', reducedMotion: 'reduce' })
    }

    await checkSettings(page)
    const settingsPages = new Map([
      ['Workspace layouts', 'Appearance'],
      ['Account security', 'Account'],
      ['System health', 'System'],
      ['Backup and restore', 'System'],
      ['Uploaded media', 'Shared files'],
      ['Shared pastes', 'Shared files'],
    ])
    for (const name of [
      'Add network',
      'Edit Test',
      'Switch chats',
      'Search all chats',
      'EPIC5 scripts',
      'Chat options',
      ...settingsPages.keys(),
      'Themes',
    ]) {
      const section = settingsPages.get(name)
      if (section) await openSettingsSection(page, section)
      await button(name).click()
      const dialog = page.getByRole('dialog')
      await dialog.waitFor()
      if (name === 'Add network' || name === 'Workspace layouts') {
        for (const summary of await dialog.locator('details > summary').all()) {
          if (
            (await summary.isVisible()) &&
            !(await summary.evaluate((el) => el.parentElement?.hasAttribute('open')))
          )
            await summary.click()
        }
      }
      await checkBothWidths(page, name)
      await close()
    }
    for (const name of [...presetNames, 'Add GoldenEye']) {
      await button('Themes').click()
      await button(name).click()
      await checkAccessibility(page, 'Preview ' + name)
      await button('Save & apply').click()
      await page.getByRole('dialog').waitFor({ state: 'hidden' })
      await checkBothWidths(page, name)
      await button('Settings').click()
      await checkAccessibility(page, 'Settings ' + name)
      await close()
    }
    await openSettingsSection(page, 'Account')
    await button('Sign out').click()
    await button('Sign in').waitFor()
    await checkBothWidths(page, 'Sign in')
  },
)
