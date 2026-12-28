import { execFileSync } from 'node:child_process'

const commit = /^[a-f0-9]{40}$/

// Keep the release's YAML and Compose variables verbatim for the browser.
// Beta 10's extra draft service uses the same published image as engine.
export function wizardRelease(source: string, version: string, sha: string) {
  if (!commit.test(sha)) throw new Error('Use the full public release commit SHA.')
  if (!/^\d+\.\d+\.\d+(-[a-z0-9.-]+)?$/.test(version)) throw new Error('Invalid release version.')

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
  process.stdout.write(JSON.stringify(release, null, 2) + '\n')
}
