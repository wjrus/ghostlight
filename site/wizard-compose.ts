// This module also runs in the browser. The release and proxy templates are
// bundled with the site. Only WizardOptions comes from the form.
export interface WizardRelease {
  version: string
  sha: string
  compose: string
  cloudflare: string
  caddyfile: string
}

const accessModes = ['local', 'ssh', 'proxy', 'lan', 'docker', 'cloudflare'] as const
const storage = ['data', 'keys', 'notifications']
export interface WizardOptions {
  access: (typeof accessModes)[number]
  port: string
  origin: string
  lanIp: string
  network: string
  appdata: string
  tokenFile: string
  project: string
}

function validOrigin(value: string, tunnel: boolean) {
  // Match the canonical origin enforced by the web service. Restrict host
  // labels as well because the wizard also shows copyable shell commands.
  if (!/^https:\/\/[a-z0-9.-]+(?::[1-9]\d{0,4})?$/.test(value)) return false
  try {
    const { hostname, port, origin } = new URL(value)
    const labels = hostname.split('.')
    return (
      origin === value &&
      hostname.length <= 253 &&
      labels.every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) &&
      (!tunnel || (!port && labels.length >= 2 && /[a-z]/.test(labels.at(-1)!)))
    )
  } catch {
    return false
  }
}

function privateIp(value: string) {
  if (typeof value !== 'string') return false
  const parts = value.split('.')
  if (
    parts.length !== 4 ||
    !parts.every((part) => /^(0|[1-9]\d{0,2})$/.test(part) && Number(part) < 256)
  )
    return false
  const [a, b] = parts.map(Number)
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
}

function safePath(path: string) {
  // These paths can be used by both Compose and the install instructions.
  // No expansions, quoting, traversal or host system directories.
  if (typeof path !== 'string' || path.length > 1024) return false
  const [first, root, ...rest] = path.split('/')
  return (
    first === '' &&
    rest.length > 0 &&
    /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,254}$/.test(root) &&
    !/^(bin|boot|dev|etc|lib\d*|proc|run|sbin|sys|tmp|usr|private|System|Library)$/.test(root) &&
    !/^\/var\/(?:run|tmp|lib\/docker)(?:\/|$)/.test(path) &&
    rest.every((part) => /^\.?[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,253}$/.test(part))
  )
}

export function validateOptions(
  options: WizardOptions,
): Partial<Record<keyof WizardOptions, string>> {
  const { access, project, origin, port, lanIp, network, appdata, tokenFile } = options
  const errors: Partial<Record<keyof WizardOptions, string>> = {}
  if (!accessModes.includes(access)) errors.access = 'Choose how to reach Ghostlight.'
  if (typeof project !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,62}$/.test(project))
    errors.project =
      'Start with a lowercase letter or digit. Use up to 63 lowercase letters, digits, hyphens or underscores.'
  if (
    access !== 'cloudflare' &&
    access !== 'docker' &&
    (typeof port !== 'string' || !/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535)
  )
    errors.port = 'Enter a port from 1 to 65535 without leading zeroes.'
  if (access !== 'local' && access !== 'ssh' && !validOrigin(origin, access === 'cloudflare'))
    errors.origin =
      access === 'cloudflare'
        ? 'Use your HTTPS tunnel hostname without a port, path or trailing slash.'
        : 'Use the exact HTTPS address in lowercase, without a path, trailing slash or default port.'
  if (access === 'lan' && !privateIp(lanIp))
    errors.lanIp = 'Use the Ghostlight machine’s private IPv4 address, such as 192.168.1.20.'
  if (
    access === 'docker' &&
    (typeof network !== 'string' ||
      !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,62}$/.test(network) ||
      ['host', 'none', 'bridge', project + '_default'].includes(network))
  )
    errors.network =
      'Use a dedicated proxy network. Start with a letter or digit and use up to 63 letters, digits, dots, hyphens or underscores.'
  if (appdata !== '' && (!safePath(appdata) || appdata.startsWith('/root/')))
    errors.appdata =
      'Use an absolute path to a dedicated data folder without spaces or a trailing slash.'
  if (access === 'cloudflare') {
    if (!safePath(tokenFile))
      errors.tokenFile =
        'Enter the absolute path to the tunnel token file without spaces. Keep the token itself private.'
    else if (
      appdata &&
      (tokenFile === appdata ||
        appdata.startsWith(tokenFile + '/') ||
        (tokenFile.startsWith(appdata + '/') &&
          storage.includes(tokenFile.slice(appdata.length + 1).split('/')[0])))
    )
      errors.tokenFile =
        'Keep the token file outside Ghostlight’s data, keys and notifications folders.'
  }
  return errors
}

// Fail closed if a release changes a setting the wizard is meant to replace.
function replaceSetting(source: string, setting: string, value: string, count = 1) {
  const sections = source.split(setting)
  if (sections.length !== count + 1) throw new Error('Unexpected Compose template.')
  return sections.join(value)
}

function bindStorage(source: string, root: string) {
  for (const name of storage) {
    const target = name === 'notifications' ? '/run/notifications' : '/' + name
    source = replaceSetting(
      source,
      '      - ' + name + ':' + target + '\n',
      `      - type: bind
        source: "${root}/${name}"
        target: ${target}
        bind:
          create_host_path: false
`,
      name === 'data' ? 2 : 1,
    )
    source = replaceSetting(source, '\n  ' + name + ':\n', '\n')
  }
  return source
}

function tunnelConfig(source: string, release: WizardRelease, tokenFile: string) {
  const { cloudflare, caddyfile } = release
  const limits = cloudflare.match(/^x-tunnel-service:[\s\S]+?(?=^services:)/m)?.[0]
  const services = cloudflare.match(/^  gateway:\n[\s\S]+?(?=^networks:)/m)?.[0]
  const resources = cloudflare.match(/^networks:\n[\s\S]+/m)?.[0]
  if (!limits || !services || !resources || !caddyfile.trim() || /^CADDYFILE$|\$/m.test(caddyfile))
    throw new Error('Unexpected tunnel template.')
  // Compose cannot materialize configs.content in a read-only container.
  // Feed only the release's static Caddyfile to Caddy on stdin. The quoted
  // delimiter disables shell expansion. No install settings enter this command.
  const config = caddyfile
    .trimEnd()
    .split('\n')
    .map((line) => (line ? '        ' + line : ''))
    .join('\n')
  const proxy = replaceSetting(
    services,
    `    volumes:
      - type: bind
        source: ./docs/Caddyfile.cloudflare
        target: /etc/caddy/Caddyfile
        read_only: true
        bind:
          create_host_path: false`,
    `    command:
      - /bin/sh
      - -ec
      - |
        exec caddy run --config - --adapter caddyfile <<'CADDYFILE'
${config}
        CADDYFILE`,
  )
  const network = replaceSetting(
    resources,
    '${GHOSTLIGHT_TUNNEL_TOKEN_FILE:?Set the absolute path to the Cloudflare Tunnel token file}',
    '"' + tokenFile + '"',
  )
  source = replaceSetting(source, '\nservices:\n', '\n' + limits + 'services:\n')
  source = replaceSetting(source, '\nvolumes:\n', '\n' + proxy + 'volumes:\n')
  return source + '\n' + network
}

export function renderCompose(release: WizardRelease, options: WizardOptions): string {
  const [error] = Object.values(validateOptions(options))
  if (error) throw new Error(error)
  const { access, project, port, appdata } = options
  const origin =
    access === 'local' || access === 'ssh'
      ? new URL('http://localhost:' + port).origin
      : options.origin
  let source = replaceSetting(
    release.compose,
    'name: ghostlight-selfhost\n',
    `name: "${project}"\n`,
  )
  source = replaceSetting(source, '${HOSTING:-0}', '"0"', 2)
  source = replaceSetting(source, '${COMMUNITY_ORIGIN:-}', '""')
  source = replaceSetting(
    source,
    '${ORIGIN:-http://localhost:${WEB_PORT:-8787}}',
    '"' + origin + '"',
  )
  if (appdata) source = bindStorage(source, appdata)

  const ports = '    ports:\n      - "127.0.0.1:${WEB_PORT:-8787}:8080"\n'
  if (access === 'cloudflare') {
    source = replaceSetting(source, ports, '    networks: [default, origin]\n')
    source = tunnelConfig(source, release, options.tokenFile)
  } else if (access === 'docker') {
    source = replaceSetting(
      source,
      ports,
      `    expose: ["8080"]
    networks:
      default: {}
      proxy:
        aliases: [ghostlight-owner]
`,
    )
    source += `
networks:
  proxy:
    external: true
    name: "${options.network}"
`
  } else {
    const ip = access === 'lan' ? options.lanIp : '127.0.0.1'
    source = replaceSetting(
      source,
      ports,
      `    ports:
      - "${ip}:${port}:8080"
`,
    )
  }
  if (source.includes('${')) throw new Error('Unexpected Compose variable.')
  return '# Ghostlight v' + release.version + '\n' + source
}

export const maxComposeBytes = 65536

function normalizeCompose(source: string) {
  if (
    typeof source !== 'string' ||
    source.length > maxComposeBytes ||
    new TextEncoder().encode(source).byteLength > maxComposeBytes
  )
    throw new Error('Choose a Compose file no larger than 64 KiB.')

  // Ignore only transport differences. Preserve indentation, comments and
  // spaces on every nonblank line, including the first and last ones.
  const lines = source
    .replace(/^\uFEFF/, '')
    .replaceAll('\r\n', '\n')
    .split('\n')
  let start = 0
  let end = lines.length
  while (start < end && /^[ \t]*$/.test(lines[start])) start++
  while (end > start && /^[ \t]*$/.test(lines[end - 1])) end--
  return lines.slice(start, end).join('\n') + '\n'
}

// Read only the fields written by the wizard. Verify the entire file against
// a trusted snapshot before displaying or reusing any of these values.
function readOptions(source: string): WizardOptions {
  const project = source.match(/^name: "([^"\r\n]{1,63})"$/m)?.[1] ?? ''
  const origin = source.match(/^      ORIGIN: "([^"\r\n]{1,267})"$/m)?.[1] ?? ''
  const appdata = source.match(/^        source: "([^"\r\n]{1,1024})\/data"$/m)?.[1] ?? ''
  const network = source.match(/^    name: "([^"\r\n]{1,63})"$/m)?.[1] ?? ''
  const tokenFile = source.match(/^    file: "([^"\r\n]{1,1024})"$/m)?.[1] ?? ''
  const binding = source.match(/^      - "([\d.]{7,15}):(\d{1,5}):8080"$/m)
  const port = binding?.[2] ?? ''
  const lanIp = binding && binding[1] !== '127.0.0.1' ? binding[1] : ''
  // SSH forwarding and local access generate the same loopback binding.
  let access: WizardOptions['access'] = 'local'
  if (tokenFile) access = 'cloudflare'
  else if (network) access = 'docker'
  else if (lanIp) access = 'lan'
  else if (origin.startsWith('https://')) access = 'proxy'
  return { project, origin, appdata, network, tokenFile, port, lanIp, access }
}

function hasLab(release: WizardRelease) {
  return release.compose.split('\nvolumes:\n', 1)[0].includes('\n  lab:\n')
}

export function upgradeCompose(
  source: string,
  release: WizardRelease,
  previous: readonly WizardRelease[] = [],
) {
  const canonical = normalizeCompose(source)
  const header = canonical.split('\n', 1)[0]
  const from = [release, ...previous].find((item) => header === '# Ghostlight v' + item.version)
  const options = readOptions(canonical)
  if (
    !from ||
    Object.keys(validateOptions(options)).length ||
    renderCompose(from, options) !== canonical
  )
    throw new Error('Choose an unmodified compose.yaml from a supported version of this wizard.')

  return {
    from,
    options,
    yaml: from === release ? null : renderCompose(release, options),
    retireLab: hasLab(from) && !hasLab(release),
  }
}
