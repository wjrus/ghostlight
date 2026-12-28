import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { standaloneCompose } from '../scripts/release-compose.ts'

const source = readFileSync(new URL('../compose.yaml', import.meta.url), 'utf8')
const sha = 'a'.repeat(40)

test('the single-file release pins every build and keeps sandboxing, loopback and storage', () => {
  const compose = standaloneCompose(source, sha)
  const contexts = [...compose.matchAll(/^      context: (.*)$/gm)].map((match) => match[1])
  assert.deepEqual(contexts, Array(4).fill('https://github.com/wjrus/ghostlight.git#' + sha))
  assert.deepEqual(
    [...compose.matchAll(/^        GHOSTLIGHT_COMMIT: "(.*)"$/gm)].map((match) => match[1]),
    [sha],
  )
  assert.deepEqual(
    [...compose.matchAll(/^      target: (.*)$/gm)].map((match) => match[1]),
    ['engine', 'irc', 'web', 'frontend'],
  )
  assert.doesNotMatch(compose, /^    image:|GHOSTLIGHT_RELEASE/m)
  assert.match(compose, /^name: ghostlight-selfhost$/m)
  assert.ok(compose.includes('ORIGIN: ${ORIGIN:-http://localhost:${WEB_PORT:-8787}}'))
  assert.ok(compose.includes('127.0.0.1:${WEB_PORT:-8787}:8080'))
  for (const text of [
    'network_mode: none',
    'read_only: true',
    'data:/data',
    'keys:/keys',
    'control:/run/ghostlight:ro',
  ])
    assert.ok(compose.includes(text))
  assert.throws(() => standaloneCompose(source, 'main'))
  assert.throws(() => standaloneCompose(source.replace('context: .', 'context: ./app'), sha))
})

test('the IRC socket is private and only the session service mounts the engine socket and key together', () => {
  const compose = standaloneCompose(source, sha)
  const irc = compose.slice(compose.indexOf('\n  irc:'), compose.indexOf('\n  web:'))
  const web = compose.slice(compose.indexOf('\n  web:'), compose.indexOf('\n  frontend:'))
  const frontend = compose.slice(compose.indexOf('\n  frontend:'), compose.indexOf('\nvolumes:'))
  for (const mount of [
    'control:/run/ghostlight:ro',
    'sessions:/run/sessions',
    'keys:/keys',
    'data:/data',
  ])
    assert.ok(irc.includes(mount + '\n'), mount)
  assert.doesNotMatch(irc, /ports:/)
  assert.ok(web.includes('sessions:/run/sessions:ro'))
  assert.ok(web.includes('data:/data'))
  assert.doesNotMatch(web, /control:|keys:/)
  assert.doesNotMatch(frontend, /volumes:/)
})

test('the sole EPIC5 service is networkless and mounts only its control volume', () => {
  const compose = standaloneCompose(source, sha)
  const engine = compose.slice(compose.indexOf('\n  engine:'), compose.indexOf('\n  irc:'))
  assert.doesNotMatch(compose, /lab:|\/run\/lab|GHOSTLIGHT_LAB/)
  assert.match(engine, /<<: \*restricted/)
  assert.match(engine, /network_mode: none/)
  assert.match(engine, /target: engine/)
  assert.match(engine, /mem_limit: 384m/)
  assert.match(engine, /pids_limit: 96/)
  assert.match(engine, /cpus: 1/)
  assert.match(engine, /\/run\/ghostlight\/engine\.sock/)
  assert.deepEqual(
    [...engine.matchAll(/^      - (.+)$/gm)].map((match) => match[1]),
    ['control:/run/ghostlight', '/tmp:rw,noexec,nosuid,nodev,size=64m,mode=1777'],
  )
  assert.doesNotMatch(engine, /ports:|networks?:|environment:|depends_on:/)
})
