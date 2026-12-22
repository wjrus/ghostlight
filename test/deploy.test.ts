import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

test('deploy requires a clean checkout before SSH and pins both helpers to the archive', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'ghostlight deploy-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const cwd = join(home, 'source')
  mkdirSync(join(cwd, 'scripts'), { recursive: true })
  const env = { HOME: home, PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: '1' }
  const git = (...args: string[]) => execFileSync('git', args, { cwd, env, encoding: 'utf8' })
  git('init', '--quiet')
  for (const name of ['deploy', 'release-plan.ts', 'activate-release'])
    copyFileSync(new URL('../scripts/' + name, import.meta.url), join(cwd, 'scripts', name))
  git('add', 'scripts')
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.org', 'commit', '-qm', 'Test')

  // Simulate a concurrent edit during the first round trip. No sockets or containers.
  const mock = join(home, 'mock.sh')
  writeFileSync(
    mock,
    `ssh() {
  echo "$4" >> "$HOME/calls"
  case "$4" in
    *'test -f app.env'*)
      echo 'throw new Error("Working copy used")' > "$HOME/source/scripts/release-plan.ts"
      echo 'Working copy used' > "$HOME/source/scripts/activate-release"
      echo none ;;
    *'cat > .upload-'*)
      cat > "$HOME/upload.tar"
      git get-tar-commit-id < "$HOME/upload.tar" > "$HOME/archive" ;;
    *'bash -s --'*) cat > "$HOME/activation" ;;
    *) return 1 ;;
  esac
}`,
  )
  const deploy = () =>
    spawnSync('bash', ['scripts/deploy', 'fixture.invalid'], {
      cwd,
      env: { ...env, BASH_ENV: mock },
      encoding: 'utf8',
    })
  const dirty = () => {
    const result = deploy()
    assert.equal(existsSync(join(home, 'calls')), false)
    assert.notEqual(result.status, 0)
    assert.match(result.stderr, /clean checkout/)
  }
  const file = join(cwd, 'change')
  writeFileSync(file, 'Untracked')
  dirty()
  rmSync(file)
  const helper = join(cwd, 'scripts', 'activate-release')
  const original = readFileSync(helper)
  writeFileSync(helper, 'Modified')
  dirty()
  git('add', 'scripts')
  dirty()
  writeFileSync(helper, original)
  git('add', 'scripts')

  const result = deploy()
  assert.equal(result.status, 0, result.stderr)
  const output = (file: string) => readFileSync(join(home, file), 'utf8')
  assert.equal(output('archive').trim(), git('rev-parse', 'HEAD').trim())
  assert.equal(output('activation'), original.toString())
  assert.match(output('calls'), /none lab,engine,irc,web,frontend\n$/)
})
