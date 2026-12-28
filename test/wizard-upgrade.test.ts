import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { wizardRelease } from '../scripts/wizard-release.ts'
import {
  maxComposeBytes,
  renderCompose,
  upgradeCompose,
  type WizardOptions,
  type WizardRelease,
} from '../site/wizard-compose.ts'

const read = (path: string) => readFileSync(new URL('../' + path, import.meta.url), 'utf8')
const snapshot: WizardRelease & { previous?: WizardRelease[] } = JSON.parse(
  read('site/wizard-release.json'),
)
const beta = [snapshot, ...(snapshot.previous ?? [])].find(
  (item) => item.version === '0.1.0-beta.10',
)
assert.ok(beta)

// Simulate the first release without the draft runner and a subsequent update.
function fixture(version: string, digit: string): WizardRelease {
  return {
    ...wizardRelease(read('compose.yaml'), version, digit.repeat(40)),
    cloudflare: read('docs/compose.cloudflare.yaml'),
    caddyfile: read('docs/Caddyfile.cloudflare'),
  }
}
const current = fixture('1.0.0', 'a')
const next = fixture('1.0.1', 'b')
const settings: WizardOptions = {
  project: 'private_irc-2',
  access: 'local',
  origin: 'https://chat.example.org',
  port: '17887',
  network: 'private-edge',
  lanIp: '172.23.10.7',
  tokenFile: '/home/alice/.ghostlight-tunnel/token',
  appdata: '/mnt/cache/appdata/ghostlight',
}

test('upgrading from Beta 10 preserves every access and storage layout and retires only the old lab', () => {
  for (const access of ['local', 'ssh', 'proxy', 'lan', 'docker', 'cloudflare'] as const) {
    for (const appdata of ['', settings.appdata]) {
      const local = access === 'local' || access === 'ssh'
      const origin = access === 'cloudflare' ? settings.origin : 'https://chat.example.org:8443'
      const original = { ...settings, access, appdata, origin }
      const yaml = renderCompose(beta, original)
      const result = upgradeCompose(yaml, current, [beta])
      assert.equal(result.from, beta)
      assert.deepEqual(result.options, {
        project: settings.project,
        access: local ? 'local' : access,
        port: access === 'cloudflare' || access === 'docker' ? '' : settings.port,
        origin: local ? 'http://localhost:17887' : origin,
        lanIp: access === 'lan' ? settings.lanIp : '',
        network: access === 'docker' ? settings.network : '',
        tokenFile: access === 'cloudflare' ? settings.tokenFile : '',
        appdata,
      })
      assert.equal(result.retireLab, true)
      assert.equal(result.yaml, renderCompose(current, original))
      assert.doesNotMatch(result.yaml, /  lab:|\/run\/lab/)
      const same = upgradeCompose(result.yaml, current, [beta])
      assert.deepEqual(same, {
        from: current,
        options: result.options,
        yaml: null,
        retireLab: false,
      })
    }
  }
})

test('the current release needs no action, even when it includes the lab', () => {
  const yaml = renderCompose(beta, { ...settings, port: '80' })
  const result = upgradeCompose(yaml, beta)
  assert.equal(result.from, beta)
  assert.equal(result.options.origin, 'http://localhost')
  assert.equal(result.options.port, '80')
  assert.equal(result.yaml, null)
  assert.equal(result.retireLab, false)
})

test('only published snapshots provided to the wizard are eligible, including skipped releases', () => {
  const older = renderCompose(beta, settings)
  const newer = renderCompose(next, settings)
  assert.throws(() => upgradeCompose(older, next))
  assert.throws(() => upgradeCompose(newer, current, [beta]))
  const skipped = upgradeCompose(older, next, [current, beta])
  assert.equal(skipped.yaml, newer)
  assert.equal(skipped.retireLab, true)
  const recent = upgradeCompose(renderCompose(current, settings), next, [current, beta])
  assert.equal(recent.yaml, newer)
  assert.equal(recent.retireLab, false)
})

test('only a leading BOM, CRLF, outer blank lines and a missing final newline are ignored', () => {
  const yaml = renderCompose(current, settings)
  for (const sample of [
    yaml.trimEnd(),
    '\ufeff' + yaml,
    '\n\t\n' + yaml + '  \n\n',
    '\ufeff\r\n' + yaml.replaceAll('\n', '\r\n'),
  ])
    assert.equal(upgradeCompose(sample, current).yaml, null)
  for (const sample of [
    ' ' + yaml,
    yaml.trimEnd() + ' ',
    yaml.replace('\n', '\r'),
    yaml.replace('\n', '\n\n'),
  ])
    assert.throws(() => upgradeCompose(sample, current))
})

test('the byte limit is checked before normalization', () => {
  const yaml = renderCompose(current, settings)
  assert.equal(maxComposeBytes, 65536)
  const full = yaml.padEnd(maxComposeBytes, '\n')
  assert.equal(upgradeCompose(full, current).yaml, null)
  for (const sample of [full + '\n', '\ufeff' + full.slice(2), 'x'.repeat(maxComposeBytes + 1)])
    assert.throws(() => upgradeCompose(sample, current), /64 KiB/)
})

test('reject changes to the release, security settings, mounts or embedded commands without echoing file contents', () => {
  const yaml = renderCompose(beta, { ...settings, access: 'cloudflare' })
  const local = renderCompose(beta, settings)
  const docker = renderCompose(beta, { ...settings, access: 'docker' })
  const marker = 'synthetic-private-value'
  for (const sample of [
    '',
    'services:\n  other: {}\n',
    yaml.replace(beta.version, current.version),
    yaml.replace(beta.sha, current.sha),
    yaml.replaceAll(beta.sha, next.sha),
    yaml.replace('read_only: true', 'read_only: false'),
    yaml.replace('network_mode: none', 'network_mode: host'),
    yaml.replace('create_host_path: false', 'create_host_path: true'),
    yaml.replace(settings.appdata + '/keys', '/srv/changed/keys'),
    yaml.replaceAll(settings.appdata, '/srv/../' + marker),
    yaml.replace('exec caddy', 'echo ' + marker + '\n        exec caddy'),
    yaml.replace(settings.tokenFile, marker),
    yaml.replace(settings.tokenFile, settings.appdata + '/data/token'),
    local.replace('127.0.0.1:17887', '0.0.0.0:17887'),
    local.replace('http://localhost:17887', 'http://localhost:80'),
    docker.replace(settings.network, 'host'),
    docker.replace(settings.network, '$(echo ' + marker + ')'),
    yaml.replace(settings.project, '${' + marker + '}'),
    yaml.replace(settings.origin, 'https://' + marker + '@example.org'),
    yaml.replace('services:', 'services:\n  additional:\n    image: ' + marker),
    yaml + '# ' + marker + '\n',
    yaml + '---\n' + yaml,
  ]) {
    assert.notEqual(sample, yaml)
    assert.throws(() => upgradeCompose(sample, current, [beta]), {
      message: 'Choose an unmodified compose.yaml from a supported version of this wizard.',
    })
  }
})
