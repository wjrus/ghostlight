import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import {
  renderCompose,
  validateOptions,
  type WizardOptions,
  type WizardRelease,
} from '../site/wizard-compose.ts'

const release: WizardRelease = JSON.parse(
  readFileSync(new URL('../site/wizard-release.json', import.meta.url), 'utf8'),
)
const options: WizardOptions = {
  access: 'local',
  port: '8787',
  origin: 'https://chat.example.org',
  lanIp: '192.168.1.20',
  network: 'private-edge',
  appdata: '',
  tokenFile: '/home/alice/.ghostlight-tunnel/token',
  project: 'ghostlight-selfhost',
}
const appdata = '/mnt/cache/appdata/ghostlight'

function render(changes: Partial<WizardOptions>) {
  return renderCompose(release, { ...options, ...changes })
}

function invalid(field: keyof WizardOptions, changes: Partial<WizardOptions>) {
  const next = { ...options, ...changes }
  assert.deepEqual(Object.keys(validateOptions(next)), [field])
  assert.throws(() => renderCompose(release, next))
}

test('local and SSH share a loopback-only stack with the exact browser origin', () => {
  const compose = render({ port: '8877', project: 'owner_2' })
  assert.ok(compose.startsWith('# Ghostlight v' + release.version + '\n'))
  assert.equal(compose, render({ access: 'ssh', port: '8877', project: 'owner_2' }))
  assert.match(compose, /^name: "owner_2"$/m)
  assert.match(compose, /ORIGIN: "http:\/\/localhost:8877"/)
  assert.match(compose, /"127\.0\.0\.1:8877:8080"/)
  assert.match(render({ port: '80' }), /ORIGIN: "http:\/\/localhost"/)
  assert.doesNotMatch(compose, /\$\{|type: bind|external: true|0\.0\.0\.0:/)
  assert.equal(compose.match(/HOSTING: "0"/g)?.length, 2)
})

test('disabled fields never affect validation or output', () => {
  const bad = '${UNEXPECTED}\n  other: true'
  assert.equal(render({ origin: bad, lanIp: bad, tokenFile: bad, network: bad }), render({}))
  for (const access of ['docker', 'cloudflare'] as const) {
    assert.equal(render({ access, port: bad, lanIp: bad }), render({ access }))
  }
  assert.equal(render({ access: 'lan', tokenFile: bad, network: bad }), render({ access: 'lan' }))
})

test('only a deliberate LAN selection publishes outside loopback', () => {
  const origin = 'https://chat.example.org:8443'
  const proxy = render({ access: 'proxy', origin })
  assert.ok(proxy.includes('ORIGIN: "' + origin + '"'))
  for (const lanIp of ['10.5.0.3', '172.16.0.2', '172.31.255.4', options.lanIp]) {
    assert.equal(
      render({ access: 'lan', origin, lanIp }),
      proxy.replace('127.0.0.1:8787:', lanIp + ':8787:'),
    )
  }
  for (const lanIp of [
    '0.0.0.0',
    '127.0.0.1',
    '169.254.1.1',
    '172.15.1.1',
    '172.32.1.1',
    '192.0.2.8',
    '192.168.2.256',
    '10.2.3',
    '10.0.0.01',
    '::1',
    '10.0.0.1:8080',
  ])
    invalid('lanIp', { access: 'lan', lanIp })
  const docker = render({ access: 'docker' })
  assert.doesNotMatch(docker, /ports:/)
  assert.match(docker, /aliases: \[ghostlight-owner\]/)
  assert.match(docker, /external: true\n    name: "private-edge"/)
})

test('custom storage changes only the persistent mounts and refuses missing paths', () => {
  const compose = render({ appdata })
  assert.equal(compose.match(/create_host_path: false/g)?.length, 4)
  for (const name of ['keys', 'data', 'notifications']) {
    assert.equal(
      compose.split('source: "' + appdata + '/' + name + '"').length - 1,
      name === 'data' ? 2 : 1,
    )
    assert.ok(!compose.includes('\n  ' + name + ':\n'))
  }
  assert.match(compose, /control:\/run\/ghostlight:ro/)
  assert.match(compose, /sessions:\/run\/sessions:ro/)
  assert.doesNotMatch(compose.slice(compose.indexOf('\n  web:\n')), /\/keys/)
})

test('the tunnel embeds the release gateway config and keeps the token external', () => {
  const compose = render({ access: 'cloudflare', appdata })
  assert.doesNotMatch(compose, /ports:|\.\/docs\/|\$\{|!reset/)
  assert.equal(compose.split(options.tokenFile).length - 1, 1)
  assert.ok(compose.includes('tunnel_token:\n    file: "' + options.tokenFile + '"'))
  assert.equal(compose.match(/secrets: \[tunnel_token\]/g)?.length, 1)
  const embedded = compose
    .split("<<'CADDYFILE'\n")[1]
    .split('        CADDYFILE\n')[0]
    .replace(/^        /gm, '')
  assert.equal(embedded, release.caddyfile)
  for (const caddyfile of ['CADDYFILE\nexit 1', '$SHELL']) {
    assert.throws(() =>
      renderCompose({ ...release, caddyfile }, { ...options, access: 'cloudflare' }),
    )
  }
  for (const name of ['data', 'keys', 'notifications']) {
    invalid('tokenFile', {
      access: 'cloudflare',
      appdata,
      tokenFile: appdata + '/' + name + '/token',
    })
  }
})

test('reject unsafe shell, YAML and Compose values before producing a file', () => {
  for (const suffix of [
    '\n',
    '"',
    ':',
    ' ',
    '\\',
    '\0',
    ';',
    '#',
    '`id`',
    '$(id)',
    '${VAR}',
    '&',
  ]) {
    invalid('appdata', { appdata: appdata + suffix })
    invalid('project', { project: options.project + suffix })
    invalid('origin', { access: 'proxy', origin: options.origin + suffix })
    invalid('network', { access: 'docker', network: options.network + suffix })
    invalid('tokenFile', { access: 'cloudflare', tokenFile: options.tokenFile + suffix })
  }
  for (const path of [
    '/',
    '/etc/passwd',
    '/var/run/docker.sock',
    '/proc/self',
    '/dev/shm',
    '/mnt/a/../b',
    '/srv/./a',
    '/srv//data',
    '/srv/data/',
    'data',
    '~/data',
  ]) {
    invalid('appdata', { appdata: path })
    invalid('tokenFile', { access: 'cloudflare', tokenFile: path })
  }
  for (const port of ['', '0', '080', '65536', '1.5', '1e3', '8080:80']) invalid('port', { port })
  for (const network of ['none', 'bridge', 'host', options.project + '_default', '-bad'])
    invalid('network', { access: 'docker', network })
  for (const project of ['', 'Chat', '_chat', 'x'.repeat(64)]) invalid('project', { project })
  for (const origin of [
    'http://chat.example.org',
    'https://user@example.org',
    'https://chat.example.org/',
    'https://chat.example.org:443',
    'https://a..example.org',
    'https://-chat.example.org',
    'https://chat.example.org:99999',
  ])
    invalid('origin', { access: 'proxy', origin })
  for (const origin of ['https://localhost', 'https://192.0.2.1', 'https://chat.example.org:8443'])
    invalid('origin', { access: 'cloudflare', origin })
})

test('a template change cannot silently keep an accidental binding or environment override', () => {
  for (const compose of [
    release.compose.replace('127.0.0.1:', '0.0.0.0:'),
    release.compose.replace('${HOSTING:-0}', '1'),
    release.compose + '\nunexpected: ${UNEXPECTED}\n',
  ])
    assert.throws(() => renderCompose({ ...release, compose }, options), /Unexpected Compose/)
})
