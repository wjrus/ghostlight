import { execFileSync } from 'node:child_process'
import { stripTypeScriptTypes } from 'node:module'

const services = ['lab', 'engine', 'irc', 'web', 'frontend'] as const
type Service = (typeof services)[number]

// Compare the stages that build each runtime. The verify stage also copies
// development fixtures and the owner's sample script into its test image.
function stages(dockerfile: string) {
  const result = new Map<string, string>()
  let stage = 'global'
  for (const line of dockerfile.split('\n')) {
    const instruction = line.trim()
    if (!instruction || /^#(?!\s*syntax=)/.test(instruction)) continue
    if (/^FROM /i.test(instruction)) stage = instruction.match(/ AS (\S+)$/i)?.[1] ?? 'global'
    result.set(stage, (result.get(stage) ?? '') + instruction + '\n')
  }
  return result
}

function productionPackages(lock: string) {
  const packages = JSON.parse(lock).packages as Record<string, { dev?: boolean }>
  return JSON.stringify(Object.entries(packages).filter(([path, pkg]) => path && !pkg.dev))
}

// The persistent irc service owns the live IRC and engine connections.
// In production, only frontend serves browser assets and preview endpoints.
export function affected(path: string, before = '', after = ''): readonly Service[] {
  if (path === 'Dockerfile') {
    const old = stages(before)
    const next = stages(after)
    const changed = (name: string) => old.get(name) !== next.get(name)
    if (changed('global')) return services
    return services.filter((service) => {
      if (service === 'lab' || service === 'engine')
        return changed('epic-build') || changed('engine')
      if (service === 'irc') return changed('irc')
      if (changed('server-deps') || changed('web')) return true
      return service === 'frontend' && (changed('client-build') || changed('frontend'))
    })
  }
  if (path === 'package.json') {
    const previous = JSON.parse(before)
    const current = JSON.parse(after)
    const changed = (key: string) => JSON.stringify(previous[key]) !== JSON.stringify(current[key])
    if (['type', 'imports', 'exports'].some(changed)) return services
    return ['dependencies', 'optionalDependencies', 'overrides'].some(changed)
      ? ['web', 'frontend']
      : []
  }
  if (path === 'package-lock.json')
    return productionPackages(before) === productionPackages(after) ? [] : ['web', 'frontend']
  // The browser API is type-only in both session images. Their runtime
  // validators come from irc-rules.ts. A type-only change needs no restart.
  if (path === 'contract.ts' && before && after) {
    const runtime = (source: string) => stripTypeScriptTypes(source, { mode: 'transform' })
    if (runtime(before) === runtime(after)) return []
  }
  if (path === 'contract.ts' || path === 'roster.ts') return ['web', 'frontend']
  if (path === 'compat.ts') return ['irc', 'web', 'frontend']
  if (path === 'irc-rules.ts' || path === 'server/validation.ts') return services
  if (path === 'protocol.ts') return ['lab', 'engine', 'irc']
  if (path === 'themes.ts' || path === 'signoffs.ts') return ['irc', 'frontend']
  if (/^engine\/(?:build\.sh|.*\.(?:c|h|patch))$|^runner\/.*\.ts$/.test(path))
    return ['lab', 'engine']
  if (path === 'site/brand.css') return ['frontend']
  if (/^client\/(?!test\/)(?!.*\.md$)|^previews\.ts$/.test(path)) return ['frontend']
  if (/^server\/(?:frontend[^/]*|previews|link-card|preview-fetch)\.ts$/.test(path))
    return ['frontend']
  if (/^server\/(?:http|http-site|origin|raster)\.ts$/.test(path)) return ['web', 'frontend']
  if (/^server\/(?:json|transport|irc|epic-colors)\.ts$/.test(path))
    return ['irc', 'web', 'frontend']
  if (path === 'server/database.ts' || path === 'server/seal.ts') return ['irc', 'web']
  if (
    /^server\/(?:local-irc|ident-window|session-main|session-server|session-events|portable|epic-runtime|history-policy|pending-history|network|bridge|certificates|store|preferences)\.ts$/.test(
      path,
    )
  )
    return ['irc']
  if (path === 'server/trial.ts') return ['irc']
  if (/^server\/.*\.ts$/.test(path)) return ['web']
  // Compose service settings are compared on the target with its own env.
  return []
}

if (import.meta.main) {
  const [previous, revision] = process.argv.slice(2)
  if (previous === 'none') console.log(services.join(','))
  else {
    const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' })
    const files = git('diff', '--no-renames', '--name-only', '-z', previous, revision, '--')
    const changed = new Set<Service>()
    for (const path of files.split('\0')) {
      const diff = ['Dockerfile', 'package.json', 'package-lock.json', 'contract.ts'].includes(path)
      const read = (ref: string) => (diff ? git('show', ref + ':' + path) : '')
      for (const service of affected(path, read(previous), read(revision))) changed.add(service)
    }
    console.log(services.filter((name) => changed.has(name)).join(',') || 'none')
  }
}
