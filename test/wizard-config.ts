import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { wizardRelease } from '../scripts/wizard-release.ts'
import { renderCompose, type WizardOptions, type WizardRelease } from '../site/wizard-compose.ts'

const read = (path: string) => readFileSync(new URL('../' + path, import.meta.url), 'utf8')
const published: WizardRelease = JSON.parse(read('site/wizard-release.json'))
const current = {
  ...wizardRelease(read('compose.yaml'), '1.0.0', 'a'.repeat(40)),
  cloudflare: read('docs/compose.cloudflare.yaml'),
  caddyfile: read('docs/Caddyfile.cloudflare'),
}
const settings = {
  project: 'fixture-owner',
  port: '17887',
  origin: 'https://chat.example.org',
  lanIp: '192.168.1.20',
  network: 'fixture-proxy',
  tokenFile: '/home/alice/.ghostlight-tunnel/token',
}

// Render only. The downloaded YAML must work without any .env or checkout.
function config(input: string, appdata?: string) {
  const args = ['compose', '--env-file', '/dev/null', '--profile', '*', '-f', '-']
  const env: NodeJS.ProcessEnv = { PATH: process.env.PATH, HOME: process.env.HOME }
  if (appdata !== undefined) {
    // Compare the effective sandbox and mounts to the original release stack.
    args.push('-p', settings.project)
    if (appdata) args.push('-f', 'docs/compose.unraid.yaml')
    env.GHOSTLIGHT_APPDATA = appdata
  }
  return JSON.parse(
    execFileSync('docker', [...args, 'config', '--format', 'json'], {
      input,
      env,
      encoding: 'utf8',
    }),
  )
}

const modes: WizardOptions['access'][] = ['local', 'ssh', 'proxy', 'lan', 'docker', 'cloudflare']
for (const [name, release] of Object.entries({ published, current })) {
  for (const appdata of ['', '/mnt/cache/appdata/ghostlight']) {
    test(`${name} installer with ${appdata ? 'bind mounts' : 'named volumes'}`, () => {
      const base = config(release.compose, appdata)
      for (const access of modes) {
        const yaml = renderCompose(release, { ...settings, access, appdata })
        assert.doesNotMatch(yaml, /\$\{|^    (build|env_file):/m)
        const { name, services, networks, volumes, secrets } = config(yaml)
        assert.equal(name, settings.project)
        assert.deepEqual(volumes, base.volumes, access)
        const expected = Object.keys(base.services)
        if (access === 'cloudflare') expected.push('gateway', 'cloudflared')
        assert.deepEqual(Object.keys(services).sort(), expected.sort(), access)
        for (const service of ['engine', 'lab', 'irc'])
          assert.deepEqual(services[service], base.services[service], service)
        const { web, gateway, cloudflared } = services
        assert.equal(web.image, base.services.web.image)
        assert.deepEqual(web.volumes, base.services.web.volumes, access)
        const local = access === 'local' || access === 'ssh'
        assert.equal(
          web.environment.ORIGIN,
          local ? 'http://localhost:' + settings.port : settings.origin,
        )
        if (access === 'docker' || access === 'cloudflare') assert.equal(web.ports, undefined)
        else {
          assert.equal(web.ports.length, 1)
          assert.equal(web.ports[0].host_ip, access === 'lan' ? settings.lanIp : '127.0.0.1')
          assert.equal(web.ports[0].published, settings.port)
          assert.equal(web.ports[0].target, 8080)
        }
        if (access === 'docker') {
          assert.equal(networks.proxy.name, settings.network)
          assert.equal(networks.proxy.external, true)
          assert.deepEqual(web.networks.proxy.aliases, ['ghostlight-owner'])
        }
        if (access === 'cloudflare') {
          assert.ok(networks.origin.internal && networks.tunnel.internal)
          assert.deepEqual(Object.keys(web.networks).sort(), ['default', 'origin'])
          assert.deepEqual(Object.keys(gateway.networks).sort(), ['origin', 'tunnel'])
          assert.deepEqual(Object.keys(cloudflared.networks).sort(), ['egress', 'tunnel'])
          assert.equal(gateway.read_only, true)
          assert.ok(!gateway.configs && !gateway.volumes)
          assert.deepEqual(gateway.command, [
            '/bin/sh',
            '-ec',
            "exec caddy run --config - --adapter caddyfile <<'CADDYFILE'\n" +
              release.caddyfile +
              'CADDYFILE\n',
          ])
          assert.equal(secrets.tunnel_token.file, settings.tokenFile)
          assert.deepEqual(cloudflared.command.slice(-2), [
            '--token-file',
            '/run/secrets/tunnel_token',
          ])
          assert.equal(cloudflared.secrets[0].source, 'tunnel_token')
          assert.ok(!gateway.ports && !cloudflared.ports && !gateway.secrets && !web.secrets)
        }
      }
    })
  }
}
