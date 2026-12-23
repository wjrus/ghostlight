import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { test, type TestContext } from 'node:test'
import type { FriendChange, Friends, Moderation } from '../contract.ts'
import { createStage } from '../demo/gateway.ts'
import { checkAccessibility } from './accessibility.ts'
import { browserFixture } from './browser-fixture.ts'
import { openSettingsSection } from './settings.ts'

async function managed(t: TestContext, provisioned = false) {
  // Exercise the real control socket. The optional TLS listener uses loopback only.
  const control = mkdtempSync('/tmp/ghostlight-hosting-')
  const publicOrigin = 'https://ghostlight.example.org'
  const directHost = 'irc.example.org'
  if (provisioned) {
    execFileSync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'ec',
        '-pkeyopt',
        'ec_paramgen_curve:P-256',
        '-nodes',
        '-days',
        '1',
        '-subj',
        '/CN=' + directHost,
        '-addext',
        'subjectAltName=DNS:' + directHost,
        '-keyout',
        control + '/privkey.pem',
        '-out',
        control + '/fullchain.pem',
      ],
      { stdio: 'ignore' },
    )
  }
  const stage = createStage(publicOrigin, undefined, '127.0.0.1', {
    control,
    directListen: { host: '127.0.0.1', port: 0 },
    ...(provisioned && { direct: control, directHost, directPort: 7000 }),
  })
  t.after(async () => {
    await stage.close()
    rmSync(control, { recursive: true, force: true })
  })
  await stage.ready
  const { browser, origin, password, setup, store } = await browserFixture(
    t,
    undefined,
    control + '/hosting.sock',
  )
  const page = await browser.newPage()
  page.setDefaultTimeout(5000)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const dialog = page.getByRole('dialog')
  await page.goto(origin + '/#setup=' + setup)
  await page.getByLabel('New password', { exact: true }).fill(password)
  await page.getByLabel('Confirm password', { exact: true }).fill(password)
  await button('Create password').click()
  return { page, button, dialog, password, publicOrigin, control, store, listener: stage.direct }
}

test('Owner settings start and stop public IRC before switching daemons', async (t) => {
  const { page, button, dialog, password, publicOrigin, control } = await managed(t)
  const daemon = dialog.getByRole('combobox', { name: 'IRC daemon' })
  const enable = dialog.getByRole('checkbox', { name: 'Enable local IRC' })
  const signup = dialog.getByRole('checkbox', { name: 'Allow public signups' })
  const secret = dialog.getByLabel('Password', { exact: true })
  async function open() {
    await openSettingsSection(page, 'Server hosting')
    await enable.waitFor()
  }
  async function save() {
    await secret.fill(password)
    await button('Save changes').click()
    await dialog.getByText('Server settings saved.').waitFor()
    assert.equal(await secret.inputValue(), '')
  }
  await open()
  assert.ok(!(await enable.isChecked()) && (await signup.isDisabled()))
  assert.equal(await daemon.inputValue(), 'unrealircd')
  assert.deepEqual(await daemon.locator('option').allTextContents(), [
    'UnrealIRCd',
    'InspIRCd',
    'Ergo',
  ])
  assert.equal(
    await dialog.getByRole('link', { name: publicOrigin + '/chat' }).getAttribute('href'),
    publicOrigin + '/chat',
  )
  await checkAccessibility(page, 'Owner server settings')
  const memberAccess = dialog.getByRole('group', { name: 'Member access' })
  assert.equal(await memberAccess.getByRole('checkbox', { checked: true }).count(), 4)
  const backgrounds = memberAccess.getByRole('checkbox', { name: 'Background notifications' })
  await backgrounds.uncheck()
  await save()
  assert.ok(!(await backgrounds.isChecked()))

  await daemon.selectOption('inspircd')
  await enable.check()
  const direct = dialog.getByRole('checkbox', { name: 'Allow direct IRC over TLS' })
  assert.ok((await direct.isDisabled()) && !(await direct.isChecked()))
  await dialog.getByText(/Configure a TLS certificate/).waitFor()
  await signup.check()
  await secret.fill('incorrect password')
  await button('Save changes').click()
  await dialog.getByRole('alert').waitFor()
  assert.equal(await dialog.getByText('Server settings saved.').count(), 0)
  assert.ok(!existsSync(control + '/active'))
  await save()
  assert.ok(await daemon.isDisabled())
  assert.equal(readFileSync(control + '/active', 'utf8').trim(), 'inspircd')
  await page.reload()
  await open()
  assert.equal(await daemon.inputValue(), 'inspircd')
  assert.ok(!(await backgrounds.isChecked()))
  assert.ok((await enable.isChecked()) && (await signup.isChecked()))
  await signup.uncheck()
  await save()
  assert.ok(existsSync(control + '/active'))
  await signup.check()
  await save()
  await enable.uncheck()
  // An unsaved change to the switch must not unlock the running daemon.
  assert.ok(await daemon.isDisabled())
  await dialog
    .getByRole('alert')
    .filter({ hasText: /disconnects all clients/ })
    .waitFor()
  await page.setViewportSize({ width: 320, height: 640 })
  await checkAccessibility(page, 'Stopping public IRC on mobile')
  await save()
  assert.ok(!existsSync(control + '/active'))
  assert.ok(await daemon.isEnabled())
  assert.ok(await signup.isChecked())
  await daemon.selectOption('ergo')
  await save()
  assert.ok(!existsSync(control + '/active'))
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.reload()
  await open()
  assert.equal(await daemon.inputValue(), 'ergo')
  assert.ok(await signup.isChecked())
  await enable.check()
  await save()
  assert.equal(readFileSync(control + '/active', 'utf8').trim(), 'ergo')
})

test('The owner can enable and revoke direct IRC independently of public signups', async (t) => {
  const { page, button, dialog, password, listener } = await managed(t, true)
  assert.ok(listener)
  const enable = dialog.getByRole('checkbox', { name: 'Enable local IRC' })
  const signup = dialog.getByRole('checkbox', { name: 'Allow public signups' })
  const direct = dialog.getByRole('checkbox', { name: 'Allow direct IRC over TLS' })
  async function save() {
    await dialog.getByLabel('Password', { exact: true }).fill(password)
    await button('Save changes').click()
    await dialog.getByText('Server settings saved.').waitFor()
  }
  await openSettingsSection(page, 'Server hosting')
  await dialog.getByText('irc.example.org:7000').waitFor()
  assert.equal(listener.address(), null)
  assert.ok((await direct.isDisabled()) && !(await direct.isChecked()))
  await enable.check()
  await signup.check()
  await direct.press('Space')
  assert.ok(await direct.isChecked())
  assert.equal(listener.address(), null)
  await save()
  assert.ok(listener.address())

  await page.reload()
  await openSettingsSection(page, 'Server hosting')
  await direct.waitFor()
  assert.ok((await direct.isChecked()) && (await signup.isChecked()))
  await checkAccessibility(page, 'Direct IRC settings')
  mkdirSync('test-results', { recursive: true })
  await page.screenshot({ path: 'test-results/direct-irc.png' })
  await page.setViewportSize({ width: 320, height: 640 })
  await direct.uncheck()
  await dialog
    .getByRole('alert')
    .filter({ hasText: /disconnects native IRC guests/ })
    .waitFor()
  await button('Save changes').scrollIntoViewIfNeeded()
  await checkAccessibility(page, 'Disabling direct IRC on mobile')
  await page.screenshot({ path: 'test-results/direct-irc-phone.png' })
  await save()
  assert.equal(listener.address(), null)
  assert.ok((await enable.isChecked()) && (await signup.isChecked()) && !(await direct.isChecked()))
})

test('Friends explains missing host setup without offering an unusable action', async (t) => {
  const { page, button, dialog } = await managed(t)
  await openSettingsSection(page, 'Friends')
  assert.equal(
    await dialog.getByRole('link', { name: 'Set up server linking' }).getAttribute('href'),
    'https://ghostlight.chat/guides.html#friends',
  )
  assert.equal(await button('Enable server linking').count(), 0)
  await checkAccessibility(page, 'Friends without linking')
})

// Model the other owners' votes and the independent IRC topology. No friend
// request or measurement in the browser fixture reaches a real server.
async function friendsFixture(t: TestContext) {
  const { page, button, password } = await managed(t)
  const self = {
    name: 'west.example.org',
    sid: '1AA',
    pin: 'A'.repeat(43) + '=',
    linkHost: 'irc.west.example.org',
  }
  const east = { name: 'east.example.org', sid: '2BB', pin: 'B'.repeat(43) + '=' }
  const peer = { name: 'north.example.org', sid: '3CC', pin: 'C'.repeat(43) + '=' }
  const data: Friends = { mode: 'disabled', serverName: self.name, members: [], proposals: [] }
  const actions: FriendChange[] = []
  await page.route('**/api/friends', (route) => {
    const request = route.request()
    if (request.method() === 'GET') return route.fulfill({ json: data })
    const { password: entered, ...change } = request.postDataJSON()
    if (entered !== password)
      return route.fulfill({ status: 401, json: { error: 'Incorrect owner password.' } })
    actions.push(change)
    switch (change.action) {
      case 'enable':
        data.mode = 'alone'
        data.self = self
        data.coordinator = self.name
        break
      case 'request':
        data.mode = 'pending'
        data.coordinator = change.name
        break
      case 'cancel':
        data.mode = 'alone'
        data.coordinator = self.name
        break
      case 'disable':
        data.mode = 'disabled'
        break
      case 'remove':
        data.proposals = [
          {
            ...peer,
            kind: 'remove',
            id: '3'.repeat(64),
            yes: 0,
            no: 0,
            voted: false,
            expires: Date.now() + 86400000,
          },
        ]
        break
      case 'vote': {
        const proposal = data.proposals.find((p) => p.id === change.id)
        assert.ok(proposal && !proposal.voted)
        proposal.voted = true
        if (change.yes) proposal.yes++
        else proposal.no++
        break
      }
      default:
        assert.fail('Unknown Friends action')
    }
    return route.fulfill({ json: data })
  })
  const secret = page.getByLabel('Owner password', { exact: true })
  const confirm = async (label: string) => {
    const dialog = page.getByRole('dialog', { name: label, exact: true })
    await secret.fill(password)
    await dialog.getByRole('button', { name: label, exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
  }
  const capture = async (name: string) => {
    await checkAccessibility(page, name)
    const overflow = await page
      .locator('dialog[open] .modal-body, .friends, .friends .stack, .settings-content')
      .evaluateAll((nodes) =>
        nodes.some((node) => node.clientWidth && node.scrollWidth > node.clientWidth + 1),
      )
    assert.equal(overflow, false)
    mkdirSync('test-results', { recursive: true })
    await page.screenshot({ path: 'test-results/' + name + '.png' })
  }
  return { page, button, secret, confirm, capture, data, self, east, peer, actions }
}

test('Friends explains how to switch IRC daemons before asking for a password', async (t) => {
  const { page, button, data } = await friendsFixture(t)
  data.needsUnreal = true
  await openSettingsSection(page, 'Friends')
  await page.getByText(/Friends requires UnrealIRCd/).waitFor()
  assert.equal(await button('Enable server linking').count(), 0)
  data.needsUnreal = false
  await button('Refresh friends').click()
  await button('Enable server linking').waitFor()
})

test('Friends lets the owner enable linking, request a network by name, cancel and pause', async (t) => {
  const { page, button, secret, confirm, capture, self, east, actions } = await friendsFixture(t)
  await openSettingsSection(page, 'Friends')
  const enable = button('Enable server linking')
  await enable.press('Enter')
  await page.getByText(/operators you trust/).waitFor()
  assert.equal(await secret.evaluate((node) => node === document.activeElement), true)
  await secret.fill('wrong password')
  await secret.press('Enter')
  await page.getByRole('alert').getByText('Incorrect owner password.').waitFor()
  assert.equal(await secret.inputValue(), '')
  assert.deepEqual(actions, [])
  await confirm('Enable server linking')
  await button('Copy name').waitFor()
  await capture('friends-start')
  const host = page.getByLabel('Friend’s server', { exact: true })
  for (const invalid of [
    '127.0.0.1',
    self.name,
    self.linkHost,
    'private.local',
    'https://chat.example.org/other',
  ]) {
    await host.fill(invalid)
    await host.press('Enter')
    await page.getByText(/Enter another server/).waitFor()
    assert.equal(await secret.count(), 0)
  }
  await host.fill('https://EAST.example.org/')
  await button('Send request').press('Enter')
  await secret.fill('unsent')
  await page.keyboard.press('Escape')
  await secret.waitFor({ state: 'hidden' })
  assert.ok(await button('Send request').evaluate((node) => node === document.activeElement))
  await button('Send request').click()
  assert.equal(await secret.inputValue(), '')
  await confirm('Send request')
  await page.getByText('Waiting for approval').waitFor()
  assert.equal(await host.count(), 0)
  await button('Cancel request').click()
  await confirm('Cancel request')
  await host.waitFor()
  await button('Disable linking').click()
  await page.getByText(/membership is saved/).waitFor()
  await confirm('Disable linking')
  await enable.waitFor()
  assert.deepEqual(actions, [
    { action: 'enable' },
    { action: 'request', name: east.name },
    { action: 'cancel' },
    { action: 'disable' },
  ])
})

test('Friends handles an incoming first request and a closed outgoing request', async (t) => {
  const { page, button, confirm, data, self, east } = await friendsFixture(t)
  data.mode = 'alone'
  data.self = self
  data.coordinator = self.name
  data.needed = 1
  data.proposals = [
    {
      ...east,
      kind: 'add',
      id: '4'.repeat(64),
      yes: 0,
      no: 0,
      voted: false,
      expires: Date.now() + 86400000,
    },
  ]
  await openSettingsSection(page, 'Friends')
  await button('Vote yes to add ' + east.name).waitFor()
  await page.getByText(/1 yes required/).waitFor()
  assert.equal(await button('Send request').count(), 0)
  data.proposals = []
  data.mode = 'outside'
  data.coordinator = east.name
  await button('Refresh friends').click()
  await button('Reset request').click()
  await confirm('Reset request')
  await button('Send request').waitFor()
})

test('Friends distinguishes live links, verifies votes, handles missing topology and proposes removal', async (t) => {
  const { page, button, confirm, capture, data, actions, self, east, peer } =
    await friendsFixture(t)
  const candidate = {
    name: 'south.example.org',
    sid: '4DD',
    pin: 'D'.repeat(43) + '=',
    kind: 'add',
    id: '2'.repeat(64),
    yes: 1,
    no: 0,
    voted: false,
    expires: Date.now() + 21600000,
  } as const
  Object.assign(data, {
    mode: 'member',
    self,
    coordinator: east.name,
    needed: 2,
    updatedAt: Date.now(),
    members: [
      { ...east, route: 'preferred' },
      { ...peer, route: 'backup' },
    ],
    proposals: [candidate],
    live: [east.name],
  })
  await openSettingsSection(page, 'Friends')
  await page.getByText('1 of 2 linked').waitFor()
  await page.getByText('Not linked', { exact: true }).waitFor()
  await capture('friends-network')
  await page.setViewportSize({ width: 320, height: 640 })
  await capture('friends-network-phone')
  const yes = button('Vote yes to add ' + candidate.name)
  await yes.click()
  await page.getByText(candidate.pin, { exact: true }).last().waitFor()
  await capture('friends-vote-phone')
  await confirm('Vote yes')
  await page.getByText('You voted').waitFor()
  assert.equal(await yes.count(), 0)
  data.live = undefined
  await button('Refresh friends').click()
  await page.getByText('Live status unavailable').waitFor()
  assert.equal(await page.getByText('Unknown', { exact: true }).count(), 2)
  await page.locator('summary').filter({ hasText: peer.name }).click()
  await page.getByText('Backup route').waitFor()
  await button('Propose removal of ' + peer.name).click()
  await confirm('Propose removal')
  await button('Vote no to remove ' + peer.name).click()
  await confirm('Vote no')
  assert.deepEqual(actions, [
    { action: 'vote', id: candidate.id, yes: true },
    { action: 'remove', name: peer.name },
    { action: 'vote', id: '3'.repeat(64), yes: false },
  ])
  data.stale = true
  data.proposals[0].voted = false
  await button('Refresh friends').click()
  await page
    .getByRole('alert')
    .filter({ hasText: /updates paused/ })
    .waitFor()
  assert.ok(await button('Vote yes to remove ' + peer.name).isDisabled())
})

test('The owner can find public sessions and confirm server kicks, bans and unbans', async (t) => {
  const { page, button, password } = await managed(t)
  const data: Moderation = {
    people: [
      {
        id: 'a',
        account: 'Robin',
        nick: 'Redwing',
        status: 'online',
        signedIn: false,
        banned: false,
      },
      { id: 'b', account: 'Quill', status: 'offline', signedIn: true, banned: false },
      { id: 'c', account: 'Piper', status: 'offline', signedIn: false, banned: false },
      { id: 'd', nick: 'Moonbeam', status: 'online', signedIn: true, banned: false },
    ],
    bans: [],
  }
  const changes: string[] = []
  // Start with the real, empty public service. The simulated clients below
  // let the browser exercise every control without connecting to IRC.
  await openSettingsSection(page, 'Public accounts')
  const list = page.getByRole('tabpanel', { name: 'Public accounts' })
  await list.getByText('No accounts yet.').waitFor()
  let reads = 0
  await page.route('**/api/moderation', (route) => {
    const request = route.request()
    if (request.method() === 'GET') {
      reads++
      return route.fulfill({ json: data })
    }
    const payload = request.postDataJSON()
    assert.deepEqual(Object.keys(payload).sort(), ['action', 'id', 'password'])
    if (payload.password !== password)
      return route.fulfill({ status: 401, json: { error: 'Incorrect owner password.' } })
    const { action, id } = payload
    // The service has no such session. Verify that a stale target fails
    // safely and that the password is cleared before returning to the list.
    if (id === 'a') return route.continue()
    changes.push(action + ' ' + id)
    if (action === 'unban') {
      data.bans = data.bans.filter((ban) => ban.id !== id)
    } else {
      const person = data.people.find((person) => person.id === id)!
      person.status = 'offline'
      person.signedIn = false
      if (action === 'ban') {
        person.banned = true
        data.bans.push({
          id: 'ban-' + id,
          kind: person.account ? 'account' : 'address',
          name: person.account || person.nick!,
          createdAt: Date.now(),
        })
        if (!person.account) data.people = data.people.filter((item) => item !== person)
      }
    }
    return route.fulfill({ json: data })
  })
  await button('Refresh public accounts').click()
  const search = list.getByRole('searchbox')
  const secret = page.getByLabel('Owner password', { exact: true })
  const capture = async (name: string) => {
    await checkAccessibility(page, name)
    mkdirSync('test-results', { recursive: true })
    await page.screenshot({ path: 'test-results/' + name + '.png' })
  }
  async function apply(action: string) {
    await secret.fill(password)
    await button(action).click()
    await secret.waitFor({ state: 'hidden' })
  }
  await button('Kick Robin').waitFor()
  await capture('public-accounts')
  assert.equal(await button('Kick Piper').count(), 0)
  await search.fill('redWING')
  assert.equal(await list.getByRole('listitem').count(), 1)
  await button('Kick Robin').press('Enter')
  await page.getByText(/entire IRC server/).waitFor()
  assert.ok(await secret.evaluate((el) => el === document.activeElement))
  await secret.fill('wrong password')
  await page.keyboard.press('Escape')
  assert.ok(await button('Kick Robin').evaluate((el) => el === document.activeElement))
  assert.deepEqual(changes, [])
  await button('Kick Robin').click()
  await secret.fill(password)
  await button('Kick').click()
  await page
    .getByRole('alert')
    .filter({ hasText: /Refresh the list/ })
    .waitFor()
  assert.equal(await secret.inputValue(), '')
  await button('Cancel').click()
  await search.clear()
  await button('Kick Quill').click()
  assert.equal(await secret.inputValue(), '')
  await secret.fill('wrong password')
  await button('Kick').click()
  await page.getByRole('alert').getByText('Incorrect owner password.').waitFor()
  assert.equal(await secret.inputValue(), '')
  assert.deepEqual(changes, [])
  await apply('Kick')
  assert.equal(await button('Kick Quill').count(), 0)
  await button('Ban account Piper').click()
  await page.getByText(/Other accounts and guest access are unaffected/).waitFor()
  await apply('Ban account')
  await list.getByText('Banned', { exact: true }).waitFor()

  await page.setViewportSize({ width: 320, height: 640 })
  await list.getByRole('button', { name: /^Guests/ }).click()
  await capture('public-guests-phone')
  await button('Ban address for Moonbeam').click()
  await page.getByText(/everyone sharing this guest’s IP address/).waitFor()
  await capture('public-ban-phone')
  await apply('Ban address')
  await list.getByText('No guests yet.').waitFor()
  await list.getByRole('button', { name: /^Bans/ }).click()
  await capture('public-bans-phone')
  await button('Unban address for Moonbeam').click()
  await apply('Unban')
  assert.equal(await list.getByRole('listitem').count(), 1)
  await button('Refresh public accounts').click()
  await list.getByRole('status').getByText('List refreshed.').waitFor()
  assert.equal(reads, 2)
  assert.deepEqual(changes, ['kick b', 'ban c', 'ban d', 'unban ban-d'])
})

test('Older hosts default to UnrealIRCd and cannot confirm a daemon switch', async (t) => {
  const { page, button, dialog, password, publicOrigin } = await managed(t)
  await page.route('**/api/hosting', (route) =>
    route.fulfill({
      json: { enabled: false, signup: false, clients: 0, url: publicOrigin + '/chat' },
    }),
  )
  await openSettingsSection(page, 'Server hosting')
  const daemon = dialog.getByRole('combobox', { name: 'IRC daemon' })
  assert.equal(await daemon.inputValue(), 'unrealircd')
  await daemon.selectOption('ergo')
  await dialog.getByLabel('Password', { exact: true }).fill(password)
  await button('Save changes').click()
  await dialog.getByRole('alert').filter({ hasText: 'did not confirm' }).waitFor()
  assert.equal(await daemon.inputValue(), 'unrealircd')
  assert.equal(await dialog.getByText('Server settings saved.').count(), 0)
})

test('Linked hosting shows operator trust, guest access and locks the IRC daemon', async (t) => {
  const { page, dialog, publicOrigin } = await managed(t)
  await page.route('**/api/hosting', (route) =>
    route.fulfill({
      json: {
        enabled: false,
        signup: false,
        clients: 0,
        url: publicOrigin + '/chat',
        friends: true,
        direct: true,
        serverName: 'west.example.org',
        daemon: 'unrealircd',
      },
    }),
  )
  await openSettingsSection(page, 'Server hosting')
  await dialog.getByText(/Direct TLS access is configured/).waitFor()
  await dialog.getByText(/Server name west.example.org/).waitFor()
  assert.ok(await dialog.getByRole('checkbox', { name: 'Allow direct IRC over TLS' }).isDisabled())
  await dialog.getByText(/operators can see user IP addresses/).waitFor()
  assert.ok(await dialog.getByRole('combobox', { name: 'IRC daemon' }).isDisabled())
  await checkAccessibility(page, 'Linked server controls')
})

test('The owner sees no success message for an unconfirmed direct IRC change', async (t) => {
  const { page, button, dialog, password, publicOrigin } = await managed(t)
  await page.route('**/api/hosting', (route) =>
    route.fulfill({
      json: {
        enabled: true,
        signup: false,
        clients: 0,
        url: publicOrigin + '/chat',
        directAvailable: true,
        directHost: 'irc.example.org',
        daemon: 'unrealircd',
      },
    }),
  )
  await openSettingsSection(page, 'Server hosting')
  await dialog.getByText('irc.example.org:6697').waitFor()
  const direct = dialog.getByRole('checkbox', { name: 'Allow direct IRC over TLS' })
  await direct.check()
  await dialog.getByLabel('Password', { exact: true }).fill(password)
  await button('Save changes').click()
  await dialog
    .getByRole('alert')
    .filter({ hasText: /did not confirm direct IRC/ })
    .waitFor()
  assert.ok(!(await direct.isChecked()))
  assert.equal(await dialog.getByText('Server settings saved.').count(), 0)
})

test('First run checks the server before connecting and returns from hosting settings', async (t) => {
  const { page, button, dialog, password, store } = await managed(t)
  await page.setViewportSize({ width: 390, height: 844 })
  await button('Join an IRC network').click()
  await page.getByLabel('IRC server', { exact: true }).waitFor()
  await button('Back to options').click()
  await page.route('**/api/hosting', (route) => route.abort(), { times: 1 })
  await button('Host a community').click()
  await button('Check again').waitFor()
  assert.equal(await page.getByLabel('Nickname').count(), 0)
  await button('Check again').click()
  await button('Open Server hosting').waitFor()
  assert.equal(await page.getByLabel('Nickname').count(), 0)
  await checkAccessibility(page, 'Host first-run with Local IRC off')
  await button('Open Server hosting').click()
  await dialog.getByLabel('Enable local IRC').check()
  await dialog.getByLabel('Password', { exact: true }).fill(password)
  await button('Save changes').click()
  await button('Choose a nickname').click()
  await page.getByText(/Local IRC is enabled/).waitFor()
  assert.equal(await page.getByLabel('Autojoin channels').inputValue(), '#stage')
  assert.ok(await page.getByLabel('Connect now and after restarts').isChecked())
  assert.equal(store.networks().length, 0)
  await checkAccessibility(page, 'Local IRC ready for the owner')
})

test('Disabled Local IRC allows saving offline and saved profiles keep their IDs and secrets', async (t) => {
  const { page, button, dialog, store } = await managed(t)
  const initial = page.locator('.setup-form')
  const profile = dialog.getByRole('combobox', { name: 'Profile' })
  const connect = 'Connect now and after restarts'
  await button('Host a community').click()
  await button('Save a profile for later').click()
  assert.equal(await initial.getByLabel('Autojoin channels').inputValue(), '#stage')
  await initial.getByLabel('Nickname').fill('Owner')
  assert.equal(await initial.getByLabel(connect).count(), 0)
  await initial.getByRole('button', { name: 'Add network' }).click()
  await button('Edit Local IRC').waitFor()
  assert.deepEqual(
    store.networks().map(({ id }) => id),
    ['stage'],
  )
  assert.equal(store.networks()[0]!.config.autoConnect, false)

  await button('Add network').click()
  assert.equal(await profile.inputValue(), 'stage')
  assert.equal(await dialog.getByLabel('IRC server', { exact: true }).count(), 0)
  assert.equal(await dialog.getByLabel('Server password', { exact: true }).count(), 0)
  await checkAccessibility(page, 'Saved local IRC profile')
  await dialog.getByLabel('Network name').fill('Studio')
  await button('Save changes').click()
  await button('Edit Studio').waitFor()

  await button('Add network').click()
  await profile.selectOption({ label: 'Custom network' })
  await dialog.getByLabel('IRC server', { exact: true }).fill('irc.example.org')
  await dialog.getByLabel('Nickname', { exact: true }).fill('Alice')
  await dialog.locator('details.advanced summary').click()
  const secret = dialog.getByLabel('Server password', { exact: true })
  await secret.fill('synthetic-example')
  await dialog.getByLabel(connect).uncheck()
  await dialog.getByRole('button', { name: 'Add network' }).click()
  await button('Edit irc.example.org').waitFor()
  const id = store.networks()[1]!.id

  await button('Add network').click()
  assert.equal(await profile.inputValue(), 'stage')
  await profile.selectOption(id)
  assert.equal(await secret.inputValue(), '')
  assert.ok(await dialog.getByRole('button', { name: 'Connect', exact: true }).isVisible())
  await dialog.getByLabel('Network name').fill('Saved profile')
  await button('Save changes').click()
  await button('Edit Saved profile').waitFor()
  const saved = store.networks()
  assert.deepEqual(
    saved.map(({ id }) => id),
    ['stage', id],
  )
  assert.equal(saved[1]!.config.serverPassword, 'synthetic-example')
})
