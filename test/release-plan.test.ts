import assert from 'node:assert/strict'
import { test } from 'node:test'
import { affected } from '../scripts/release-plan.ts'

test('browser and preview releases leave both IRC processes alone', () => {
  for (const path of [
    'client/src/components/Transcript.vue',
    'client/public/favicon.svg',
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
  for (const path of [
    'engine/build.sh',
    'engine/epic5.patch',
    'engine/web.c',
    'engine/web.h',
    'runner/main.ts',
  ])
    assert.deepEqual(affected(path), ['engine'], path)
  assert.deepEqual(affected('server/network.ts'), ['web'])
  assert.deepEqual(affected('server/http.ts'), ['web', 'frontend'])
  assert.deepEqual(affected('protocol.ts'), ['engine', 'web'])
  for (const path of ['server/validation.ts', 'contract.ts'])
    assert.deepEqual(affected(path), ['engine', 'web', 'frontend'], path)
})

test('changes to API types preserve the engine while runtime contract changes still deploy', () => {
  const runtime = 'export const ports = [6697]\n'
  const before = runtime + 'export interface State { name: string }'
  const after = runtime + 'export interface State { name: string; settings: boolean }'
  assert.deepEqual(affected('contract.ts', before, after), [])
  assert.deepEqual(affected('contract.ts', before, after.replace('6697', '7000')), [
    'engine',
    'web',
    'frontend',
  ])
})

test('Dockerfile changes are scoped to the stages used at runtime', () => {
  const file = (stage: string, value: string) =>
    'FROM base AS ' + stage + '\nCOPY ' + value + ' .\n'
  const services = (stage: string) => affected('Dockerfile', file(stage, 'a'), file(stage, 'b'))
  assert.deepEqual(services('verify'), [])
  assert.deepEqual(services('epic-build'), ['engine'])
  assert.deepEqual(services('engine'), ['engine'])
  assert.deepEqual(services('server-deps'), ['web', 'frontend'])
  assert.deepEqual(services('client-build'), ['frontend'])
  assert.deepEqual(services('frontend'), ['frontend'])
  assert.deepEqual(services('web'), ['web', 'frontend'])
  assert.deepEqual(affected('Dockerfile', 'ARG NODE_IMAGE=a', 'ARG NODE_IMAGE=b'), [
    'engine',
    'web',
    'frontend',
  ])
})

test('development dependencies and package scripts do not cause restarts', () => {
  const before = { type: 'module', scripts: { test: 'node --test' } }
  const changed = (fields: object) =>
    affected('package.json', JSON.stringify(before), JSON.stringify({ ...before, ...fields }))
  assert.deepEqual(changed({ devDependencies: { linter: '1' }, scripts: {} }), [])
  assert.deepEqual(changed({ dependencies: { parser: '1' } }), ['web', 'frontend'])
  assert.deepEqual(changed({ type: 'commonjs' }), ['engine', 'web', 'frontend'])
  const lock = (version: string, dev: boolean) =>
    JSON.stringify({ packages: { '': {}, 'node_modules/example': { version, dev } } })
  assert.deepEqual(affected('package-lock.json', lock('1', true), lock('2', true)), [])
  assert.deepEqual(affected('package-lock.json', lock('1', false), lock('2', false)), [
    'web',
    'frontend',
  ])
})
