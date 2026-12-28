import { execFileSync } from 'node:child_process'

// Derive the single-file download from the same sandbox, health checks and
// volumes as the source checkout. Never render a release with host .env values.
export function standaloneCompose(source: string, sha: string): string {
  if (!/^[a-f0-9]{40}$/.test(sha)) throw new Error('Use the full public release commit SHA.')
  const context = 'https://github.com/wjrus/ghostlight.git#' + sha
  if (
    !source.startsWith('name: ghostlight\n') ||
    source.match(/^      context: \.$/gm)?.length !== 4 ||
    source.match(/^    image: .+$/gm)?.length !== 4
  )
    throw new Error('Review the changed Compose layout before packaging a release.')

  const yaml = source
    .replace('name: ghostlight\n', 'name: ghostlight-selfhost\n')
    .replace(/^    image: .+\n/gm, '')
    .replace(/^      context: \.$/gm, '      context: ' + context)
    .replace(/^        GHOSTLIGHT_COMMIT: .*$/gm, `        GHOSTLIGHT_COMMIT: "${sha}"`)
    // Older release commits predate WEB_PORT interpolation in the source file.
    .replaceAll('http://localhost:8787}', 'http://localhost:${WEB_PORT:-8787}}')
  return `# Ghostlight · single-owner installation
# See https://github.com/wjrus/ghostlight/tree/${sha} for source and instructions.
# In an empty directory, save this file as docker-compose.yml and run
#   docker compose up --build --detach --wait
# Before replacing an existing installation, record the running project name
# with docker compose ls. Pin that name using COMPOSE_PROJECT_NAME in .env
# to keep using the original volumes, even if the new default differs.
# When upgrading from a release without the irc service, first build the new
# images, then stop the old web service before starting the new IRC owner.
#   docker compose build
#   docker compose stop web
#   docker compose up --no-build --detach --wait
# If the old project includes lab, run docker compose rm --stop --force lab
# with its old Compose file before switching to this one. Keep the volumes.
# For a new installation only, create the owner in a private terminal
#   docker compose exec web node server/owner.ts --create
# Or create a private one-time setup page
#   private=$(mktemp -d)
#   (umask 077; docker compose exec -T web node server/owner.ts --setup-html > "$private/start.html")
# Open "$private/start.html" locally, then delete it after choosing a password.
# Open http://localhost:8787 by default. For a reverse proxy set ORIGIN to
# the exact public HTTPS origin without a trailing slash before starting.
# Keep all named volumes on upgrade. Back up data,
# keys and notifications, even on HTTP installations.
${yaml}`
}

if (import.meta.main) {
  const sha = process.argv[2]
  if (!/^[a-f0-9]{40}$/.test(sha))
    throw new Error('Usage: node scripts/release-compose.ts <public-sha>')
  const source = execFileSync('git', ['show', sha + ':compose.yaml'], { encoding: 'utf8' })
  process.stdout.write(standaloneCompose(source, sha))
}
