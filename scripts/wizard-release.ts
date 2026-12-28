import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import type { WizardRelease } from '../site/wizard-compose.ts'

const commit = /^[a-f0-9]{40}$/
type Snapshot = WizardRelease & { previous?: WizardRelease[] }

// Keep the prerelease names supported by the image workflow. Compare
// numeric identifiers as numbers and sort a final version after prereleases.
function versionOrder(version: string) {
  const match = /^(\d+\.\d+\.\d+)(?:-([a-z0-9-]+(?:\.[a-z0-9-]+)*))?$/.exec(version)
  if (!match) throw new Error('Invalid release version.')
  const parts = match[1].split('.')
  if (match[2]) parts.push('0', ...match[2].split('.'))
  else parts.push('1')
  return parts.map((part) => (/^\d+$/.test(part) ? BigInt(part) : part))
}

function follows(newer: (bigint | string)[], older: (bigint | string)[]) {
  for (const [i, part] of newer.entries()) {
    if (older[i] === undefined) return true
    if (typeof part !== typeof older[i]) return typeof part === 'string'
    if (part !== older[i]) return part > older[i]
  }
  return false
}

export function refreshWizard(snapshot: Snapshot, next: WizardRelease): Snapshot {
  const { previous = [], ...current } = snapshot
  if (!Array.isArray(previous)) throw new Error('Invalid wizard history.')
  const history = [current, ...previous]
  const unchanged = isDeepStrictEqual(current, next)
  const commits = new Set<string>()
  let newer: ReturnType<typeof versionOrder> | undefined
  for (const release of unchanged ? history : [next, ...history]) {
    if ('previous' in release || !commit.test(release.sha) || commits.has(release.sha))
      throw new Error('Invalid or duplicate wizard release.')
    commits.add(release.sha)
    const parts = versionOrder(release.version)
    if (newer && !follows(newer, parts))
      throw new Error('Wizard releases must be strictly newest first.')
    newer = parts
  }
  return unchanged ? snapshot : { ...next, previous: history }
}

// Keep the release's YAML and Compose variables verbatim for the browser.
// Beta 10's extra draft service uses the same published image as engine.
export function wizardRelease(source: string, version: string, sha: string) {
  if (!commit.test(sha)) throw new Error('Use the full public release commit SHA.')
  versionOrder(version)

  const layout = 'Review the changed Compose layout before updating the install wizard.'
  const services = source.match(/\nservices:\n([\s\S]+)\nvolumes:\n/)?.[1] ?? ''
  const names = Array.from(services.matchAll(/^  (\S+):$/gm), ([, name]) => name)
  if (
    !source.startsWith('name: ghostlight\n') ||
    !/^(lab,)?engine,irc,web,frontend$/.test(names.join(','))
  )
    throw new Error(layout)

  const targets = names.slice(0, -1).map((name) => (name === 'lab' ? 'engine' : name))
  const compose = source
    .replace('name: ghostlight\n', 'name: ghostlight-selfhost\n')
    .replace(/\n  frontend:\n[\s\S]+?\nvolumes:\n/, '\nvolumes:\n')
    .replace(
      /^    image: .+\n    build:\n      context: \.\n      target: (\w+)\n(?:      args:\n        GHOSTLIGHT_COMMIT: .+\n)?(?=    \S)/gm,
      (_, target: string) => {
        if (targets.shift() !== target) throw new Error(layout)
        return `    image: ghcr.io/wjrus/ghostlight-${target}:sha-${sha}\n`
      },
    )
  if (targets.length || /^    build:/m.test(compose)) throw new Error(layout)
  return { version, sha, compose }
}

if (import.meta.main) {
  const sha = process.argv[2]
  if (!commit.test(sha)) throw new Error('Usage: node scripts/wizard-release.ts <public-sha>')
  const read = (path: string) =>
    execFileSync('git', ['show', sha + ':' + path], { encoding: 'utf8' })
  const { version } = JSON.parse(read('package.json'))
  const release = {
    ...wizardRelease(read('compose.yaml'), version, sha),
    cloudflare: read('docs/compose.cloudflare.yaml'),
    caddyfile: read('docs/Caddyfile.cloudflare'),
  }
  const file = new URL('../site/wizard-release.json', import.meta.url)
  const snapshot = refreshWizard(JSON.parse(readFileSync(file, 'utf8')), release)
  process.stdout.write(JSON.stringify(snapshot, null, 2) + '\n')
}
