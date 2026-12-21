import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { standaloneCompose } from '../scripts/release-compose.ts'

const source = readFileSync(new URL('../compose.yaml', import.meta.url), 'utf8')
const sha = 'a'.repeat(40)

test('the single-file release pins every build and keeps sandboxing, loopback and storage', () => {
  const compose = standaloneCompose(source, sha)
  const contexts = [...compose.matchAll(/^      context: (.*)$/gm)].map((match) => match[1])
  assert.deepEqual(contexts, Array(3).fill('https://github.com/wjrus/epicweb.git#' + sha))
  assert.doesNotMatch(compose, /^    image:|EPIC_RELEASE/m)
  assert.match(compose, /^name: epicweb-selfhost$/m)
  assert.ok(compose.includes('ORIGIN: ${ORIGIN:-http://localhost:${WEB_PORT:-8787}}'))
  assert.ok(compose.includes('127.0.0.1:${WEB_PORT:-8787}:8080'))
  for (const text of [
    'network_mode: none',
    'read_only: true',
    'data:/data',
    'keys:/keys',
    'control:/run/epicweb:ro',
  ])
    assert.ok(compose.includes(text))
  assert.throws(() => standaloneCompose(source, 'main'))
  assert.throws(() => standaloneCompose(source.replace('context: .', 'context: ./app'), sha))
})
