import { execFileSync } from 'node:child_process'
import { stripTypeScriptTypes } from 'node:module'

const services = ['engine', 'web', 'frontend'] as const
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

// The persistent web service owns the live IRC and engine connections.
// In production, only frontend serves browser assets and preview endpoints.
export function affected(path: string, before = '', after = ''): readonly Service[] {
  if (path === 'Dockerfile') {
    const old = stages(before)
    const next = stages(after)
    const changed = (name: string) => old.get(name) !== next.get(name)
    if (changed('global')) return services
    return services.filter((service) => {
      if (service === 'engine') return changed('epic-build') || changed('engine')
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
  // Only the runtime helpers in the shared API ship executable changes to
  // the engine. A type-only addition to the browser API needs no restart.
  if (path === 'contract.ts' && before && after) {
    const runtime = (source: string) => stripTypeScriptTypes(source, { mode: 'transform' })
    if (runtime(before) === runtime(after)) return []
  }
  if (path === 'contract.ts' || path === 'server/validation.ts') return services
  if (path === 'protocol.ts') return ['engine', 'web']
  if (path === 'themes.ts') return ['web', 'frontend']
  if (/^engine\/(?:build\.sh|.*\.(?:c|h|patch))$|^runner\/.*\.ts$/.test(path)) return ['engine']
  if (/^client\/(?!test\/)(?!.*\.md$)|^previews\.ts$/.test(path)) return ['frontend']
  if (/^server\/(?:frontend[^/]*|previews|link-card|preview-fetch)\.ts$/.test(path))
    return ['frontend']
  if (/^server\/(?:http|origin|transport|irc|raster)\.ts$/.test(path)) return ['web', 'frontend']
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
