import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { affected } from '../scripts/release-plan.ts'

test('browser, API and preview releases leave both IRC processes alone', () => {
  for (const path of [
    'client/src/components/Transcript.vue',
    'client/src/stage/Stage.vue',
    'client/src/themePresets.ts',
    'client/src/preferences.ts',
    'site/brand.css',
    'client/public/ghostlight.svg',
    'client/public/stage.webp',
    'client/package-lock.json',
    'previews.ts',
    'server/frontend-main.ts',
    'server/frontend.ts',
    'server/previews.ts',
    'server/link-card.ts',
    'server/preview-fetch.ts',
  ])
    assert.deepEqual(affected(path), ['frontend'], path)
  for (const path of [
    'server/app.ts',
    'server/hosting.ts',
    'server/auth.ts',
    'server/access.ts',
    'server/passkeys.ts',
    'server/events.ts',
    'server/main.ts',
    'server/session-client.ts',
    'server/uploads.ts',
    'server/pastes.ts',
    'server/health.ts',
    'server/history.ts',
    'server/history-query.ts',
    'server/history-stats.ts',
    'server/history-worker.ts',
    'server/reading-list.ts',
    'server/watches.ts',
    'server/watch-service.ts',
    'server/push.ts',
    'server/backup.ts',
    'server/backup-data.ts',
    'server/backup-file.ts',
    'server/owner.ts',
    'server/setup.ts',
    'server/password.ts',
  ])
    assert.deepEqual(affected(path), ['web'], path)
  for (const path of [
    'server/http.ts',
    'server/http-site.ts',
    'server/origin.ts',
    'server/raster.ts',
    'roster.ts',
  ])
    assert.deepEqual(affected(path), ['web', 'frontend'], path)
  for (const path of [
    'demo/gateway.ts',
    'engine/README.md',
    'engine/verify.mjs',
    'test/integration.ts',
    'client/test/input.test.mjs',
    'epic/custom.epic',
    'scripts/deploy',
    'deploy/README.md',
  ])
    assert.deepEqual(affected(path), [], path)
})

test('native, supervisor and shared runtime inputs select the affected services', () => {
  assert.deepEqual(affected('signoffs.ts'), ['irc', 'frontend'])
  for (const path of [
    'engine/build.sh',
    'engine/epic5.patch',
    'engine/member.c',
    'engine/web.c',
    'engine/web.h',
    'runner/main.ts',
  ])
    assert.deepEqual(affected(path), ['lab', 'engine'], path)
  for (const path of [
    'server/session-main.ts',
    'server/portable.ts',
    'server/trial.ts',
    'server/session-server.ts',
    'server/session-events.ts',
    'server/local-irc.ts',
    'server/network.ts',
    'server/bridge.ts',
    'server/ident-window.ts',
    'server/pending-history.ts',
    'server/history-policy.ts',
    'server/epic-runtime.ts',
    'server/certificates.ts',
    'server/store.ts',
    'server/preferences.ts',
  ])
    assert.deepEqual(affected(path), ['irc'], path)
  for (const path of [
    'compat.ts',
    'server/json.ts',
    'server/irc.ts',
    'server/epic-colors.ts',
    'server/transport.ts',
  ])
    assert.deepEqual(affected(path), ['irc', 'web', 'frontend'], path)
  assert.deepEqual(affected('server/seal.ts'), ['irc', 'web'])
  assert.deepEqual(affected('server/database.ts'), ['irc', 'web'])
  assert.deepEqual(affected('protocol.ts'), ['lab', 'engine', 'irc'])
  assert.deepEqual(affected('themes.ts'), ['irc', 'frontend'])
  for (const path of ['server/validation.ts', 'irc-rules.ts'])
    assert.deepEqual(affected(path), ['lab', 'engine', 'irc', 'web', 'frontend'], path)
})

test('changes to web API types and upload limits preserve both session services', () => {
  const runtime = 'export const MAX_UPLOAD_BYTES = 8192\n'
  const before = runtime + 'export interface State { name: string }'
  const after = runtime + 'export interface State { name: string; settings: boolean }'
  assert.deepEqual(affected('contract.ts', before, after), [])
  assert.deepEqual(
    affected('contract.ts', before, after + '\nexport const displayDefaults = { seconds: true }'),
    ['web', 'frontend'],
  )
  assert.deepEqual(affected('contract.ts', before, after.replace('8192', '4096')), [
    'web',
    'frontend',
  ])
})

test('Dockerfile changes are scoped to the stages used at runtime', () => {
  const file = (stage: string, value: string) =>
    'FROM base AS ' + stage + '\nCOPY ' + value + ' .\n'
  const services = (stage: string) => affected('Dockerfile', file(stage, 'a'), file(stage, 'b'))
  assert.deepEqual(services('verify'), [])
  assert.deepEqual(services('epic-build'), ['lab', 'engine'])
  assert.deepEqual(services('engine'), ['lab', 'engine'])
  assert.deepEqual(services('irc'), ['irc'])
  assert.deepEqual(services('server-deps'), ['web', 'frontend'])
  assert.deepEqual(services('client-build'), ['frontend'])
  assert.deepEqual(services('frontend'), ['frontend'])
  assert.deepEqual(services('web'), ['web', 'frontend'])
  assert.deepEqual(affected('Dockerfile', 'ARG NODE_IMAGE=a', 'ARG NODE_IMAGE=b'), [
    'lab',
    'engine',
    'irc',
    'web',
    'frontend',
  ])
})

test('every module copied into the IRC image participates in session release selection', () => {
  const dockerfile = readFileSync(new URL('../Dockerfile', import.meta.url), 'utf8')
  const stage = dockerfile.split(' AS irc\n')[1]?.split('\nFROM ')[0]
  assert.ok(stage?.includes('server/session-main.ts'))
  for (const [, copy] of stage.matchAll(/^COPY (.+)$/gm)) {
    for (const path of copy.split(/\s+/).slice(0, -1)) {
      if (path === 'package.json' || path === 'licenses/') continue
      assert.ok(affected(path).includes('irc'), path)
    }
  }
})

test('the trial runner follows every shared engine input', () => {
  const dockerfile = readFileSync(new URL('../Dockerfile', import.meta.url), 'utf8')
  const engine = dockerfile.split(' AS engine\n')[1]?.split('\nFROM ')[0]
  assert.ok(engine?.includes('runner/main.ts'))
  for (const [, copy] of engine.matchAll(/^COPY (.+)$/gm)) {
    if (copy.startsWith('--from=')) continue
    for (const path of copy.split(/\s+/).slice(0, -1)) {
      if (path === 'package.json' || path === 'licenses/') continue
      const file = path === 'runner/' ? 'runner/main.ts' : path
      const affectedServices = affected(file)
      assert.ok(affectedServices.includes('engine') && affectedServices.includes('lab'), file)
    }
  }
})

test('browser and runtime images include the project and upstream notices', () => {
  const read = (path: string) => readFileSync(new URL('../' + path, import.meta.url), 'utf8')
  const license = read('LICENSE')
  assert.equal(read('licenses/ghostlight.txt'), license)
  assert.equal(read('client/public/ghostlight-license.txt'), license)
  assert.equal(read('client/public/the-lounge-license.txt'), read('licenses/the-lounge.txt'))
  const dockerfile = read('Dockerfile')
  for (const name of ['engine', 'irc', 'web']) {
    const stage = dockerfile.split(' AS ' + name + '\n')[1]?.split('\nFROM ')[0]
    assert.ok(stage?.includes('COPY licenses/ licenses/'), name)
  }
  assert.ok(dockerfile.includes('FROM web AS frontend'))
})

test('development dependencies, license metadata and package scripts do not cause server restarts', () => {
  const before = { type: 'module', scripts: { test: 'node --test' } }
  const changed = (fields: object) =>
    affected('package.json', JSON.stringify(before), JSON.stringify({ ...before, ...fields }))
  assert.deepEqual(changed({ devDependencies: { linter: '1' }, scripts: {} }), [])
  assert.deepEqual(changed({ license: 'MIT' }), [])
  assert.deepEqual(changed({ dependencies: { parser: '1' } }), ['web', 'frontend'])
  assert.deepEqual(changed({ type: 'commonjs' }), ['lab', 'engine', 'irc', 'web', 'frontend'])
  const lock = (version: string, dev: boolean) =>
    JSON.stringify({ packages: { '': {}, 'node_modules/example': { version, dev } } })
  assert.deepEqual(affected('package-lock.json', lock('1', true), lock('2', true)), [])
  assert.deepEqual(affected('package-lock.json', lock('1', false), lock('2', false)), [
    'web',
    'frontend',
  ])
})
