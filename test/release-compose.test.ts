import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { standaloneCompose } from '../scripts/release-compose.ts'

const source = readFileSync(new URL('../compose.yaml', import.meta.url), 'utf8')
const sha = 'a'.repeat(40)

test('the single-file release pins every build and keeps sandboxing, loopback and storage', () => {
  const compose = standaloneCompose(source, sha)
  const contexts = [...compose.matchAll(/^      context: (.*)$/gm)].map((match) => match[1])
  assert.deepEqual(contexts, Array(5).fill('https://github.com/wjrus/ghostlight.git#' + sha))
  assert.deepEqual(
    [...compose.matchAll(/^        GHOSTLIGHT_COMMIT: "(.*)"$/gm)].map((match) => match[1]),
    [sha, sha],
  )
  assert.deepEqual(
    [...compose.matchAll(/^      target: (.*)$/gm)].map((match) => match[1]),
    ['engine', 'engine', 'irc', 'web', 'frontend'],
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
    'lab:/run/lab:ro',
    'sessions:/run/sessions',
    'keys:/keys',
    'data:/data',
  ])
    assert.ok(irc.includes(mount + '\n'), mount)
  assert.doesNotMatch(irc, /ports:/)
  assert.ok(web.includes('sessions:/run/sessions:ro'))
  assert.ok(web.includes('data:/data'))
  assert.doesNotMatch(web, /control:|keys:|lab:/)
  assert.doesNotMatch(frontend, /volumes:/)
})

test('script trials use their own restricted runner and isolated read-only socket mount', () => {
  const compose = standaloneCompose(source, sha)
  const section = (name: string, next: string) =>
    compose.slice(compose.indexOf('\n  ' + name + ':'), compose.indexOf('\n  ' + next + ':'))
  const lab = section('lab', 'engine')
  const engine = section('engine', 'irc')
  const irc = section('irc', 'web')
  assert.match(source, /image: .*?-lab:\$\{GHOSTLIGHT_LAB_RELEASE:-/)
  assert.match(lab, /<<: \*restricted/)
  assert.match(lab, /network_mode: none/)
  assert.match(lab, /target: engine/)
  assert.match(lab, /mem_limit: 192m/)
  assert.match(lab, /pids_limit: 32/)
  assert.match(lab, /cpus: 0\.5/)
  assert.match(lab, /size=16m/)
  assert.match(lab, /\/run\/ghostlight\/engine\.sock/)
  assert.deepEqual(
    [...lab.matchAll(/^      - (.+)$/gm)].map((match) => match[1]),
    ['lab:/run/ghostlight', '/tmp:rw,noexec,nosuid,nodev,size=16m,mode=1777'],
  )
  assert.doesNotMatch(
    lab,
    /ports:|network[s]?:|environment:|depends_on:|control:|data:|keys:|sessions:|notifications:/,
  )
  assert.doesNotMatch(engine, /lab:/)
  assert.match(irc, /lab:\/run\/lab:ro/)
  assert.equal(compose.match(/ - lab:\//g)?.length, 2)
  assert.match(compose, /^  lab:$/m)
})
