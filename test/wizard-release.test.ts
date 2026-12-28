import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { refreshWizard, wizardRelease } from '../scripts/wizard-release.ts'

const source = readFileSync(new URL('../compose.yaml', import.meta.url), 'utf8')
const sha = 'a'.repeat(40)
const version = '1.2.3-beta.4'

test('wizard pins the personal stack without interpolating the install settings', () => {
  const release = wizardRelease(source, version, sha)
  assert.equal(release.version, version)
  assert.equal(release.sha, sha)
  const { compose } = release
  assert.match(compose, /^name: ghostlight-selfhost\n/)
  assert.doesNotMatch(compose, /frontend|lab:|build:|GHOSTLIGHT_/)
  assert.deepEqual(
    Array.from(compose.matchAll(/^    image: (.+)$/gm), ([, image]) => image),
    ['engine', 'irc', 'web'].map((target) => `ghcr.io/wjrus/ghostlight-${target}:sha-${sha}`),
  )
  const web = source.slice(
    source.indexOf('    environment:\n', source.indexOf('\n  web:')),
    source.indexOf('\n  frontend:'),
  )
  assert.ok(compose.includes(web))
  assert.ok(compose.endsWith(source.slice(source.indexOf('\nvolumes:\n'))))
})

test('the published snapshot pins every image to its release including any shared engine', () => {
  const release: ReturnType<typeof wizardRelease> = JSON.parse(
    readFileSync(new URL('../site/wizard-release.json', import.meta.url), 'utf8'),
  )
  assert.match(release.sha, /^[a-f0-9]{40}$/)
  assert.doesNotMatch(release.compose, /frontend|build:|GHOSTLIGHT_/)
  const targets =
    release.version === '0.1.0-beta.10'
      ? ['engine', 'engine', 'irc', 'web']
      : ['engine', 'irc', 'web']
  assert.deepEqual(
    Array.from(release.compose.matchAll(/^    image: (.+)$/gm), ([, image]) => image),
    targets.map((target) => `ghcr.io/wjrus/ghostlight-${target}:sha-${release.sha}`),
  )
})

test('the wizard refuses ambiguous releases or unexpected Docker builds', () => {
  assert.throws(() => wizardRelease(source, version, 'main'))
  assert.throws(() => wizardRelease(source, 'latest', sha))
  for (const changed of [
    source.replace('target: engine', 'target: web'),
    source.replace('context: .', 'context: ./src'),
    source.replace('  frontend:', '  additional:\n  frontend:'),
  ])
    assert.throws(() => wizardRelease(changed, version, sha), /Compose layout/)
})

function snapshot(version: string, digit: string) {
  return {
    ...wizardRelease(source, version, digit.repeat(40)),
    cloudflare: 'cloudflare ' + version,
    caddyfile: 'caddyfile ' + version,
  }
}

test('refresh retains the original templates once each in descending release order', () => {
  const nine = snapshot('0.1.0-beta.9', '9')
  const ten = snapshot('0.1.0-beta.10', 'a')
  const stable = snapshot('0.1.0', 'b')
  const beta = snapshot('0.1.1-beta.1', 'c')
  assert.deepEqual(refreshWizard(nine, nine), nine)
  const first = refreshWizard(nine, ten)
  assert.deepEqual(first, { ...ten, previous: [nine] })
  assert.deepEqual(refreshWizard(first, ten), first)
  const second = refreshWizard(first, stable)
  assert.deepEqual(refreshWizard(second, beta), { ...beta, previous: [stable, ten, nine] })
  const candidate = snapshot('0.1.0-rc.1', 'd')
  assert.equal(refreshWizard(first, candidate).version, candidate.version)
  assert.throws(() => refreshWizard(candidate, ten))
  assert.throws(() => refreshWizard(stable, candidate))
})

test('refresh refuses downgrades, conflicting release pins and malformed history', () => {
  const nine = snapshot('0.1.0-beta.9', '9')
  const ten = snapshot('0.1.0-beta.10', 'a')
  const eleven = snapshot('0.1.0-beta.11', 'b')
  const current = refreshWizard(nine, ten)
  assert.throws(() => refreshWizard(ten, nine))
  assert.throws(() => refreshWizard(current, { ...ten, sha: eleven.sha }))
  assert.throws(() => refreshWizard(current, { ...eleven, sha: nine.sha }))
  assert.throws(() => refreshWizard(current, { ...ten, compose: 'changed' }))
  assert.throws(() => refreshWizard({ ...eleven, previous: [current] }, eleven))
  assert.throws(() => refreshWizard({ ...ten, previous: [nine, nine] }, eleven))
})
