import { release, renderCompose, validateOptions } from './wizard.js'

const byId = (id) => document.getElementById(id)
const form = byId('wizard')
const sections = [...form.querySelectorAll('section')]
const steps = [...form.querySelectorAll('.progress li')]
const file = form.querySelector('textarea')
const download = byId('download')
const guides = 'https://github.com/wjrus/ghostlight/blob/main/docs/'
let step = 0

function showStep(index) {
  step = index
  sections.forEach((section, i) => {
    section.hidden = i !== step
    if (i === step) steps[i].setAttribute('aria-current', 'step')
    else steps[i].removeAttribute('aria-current')
  })
  sections[step].querySelector('h2').focus()
  steps[0].parentElement.scrollIntoView({ block: 'start' })
}

function options() {
  const host = form.elements.host.value
  const method = form.elements.method.value
  const access =
    method === 'private'
      ? host === 'desktop'
        ? 'local'
        : 'ssh'
      : method === 'https'
        ? byId('route').value
        : 'cloudflare'
  const bind = host === 'unraid' || byId('bind').checked
  return {
    host,
    access,
    bind,
    port: byId('port').value.trim(),
    // Accept a pasted browser address while keeping the service origin canonical.
    origin: byId('origin').value.trim().toLowerCase().replace(/\/$/, '').replace(/:443$/, ''),
    lanIp: byId('lanIp').value.trim(),
    network: byId('network').value.trim(),
    appdata: bind ? byId('appdata').value.trim() : '',
    tokenFile: byId('tokenFile').value.trim(),
    project: byId('project').value.trim(),
  }
}

function update() {
  const { host, access, bind, appdata, project } = options()
  const unraid = host === 'unraid'
  byId('bind-choice').hidden = unraid
  byId('folder').hidden = !bind
  byId('named-hint').hidden = bind
  byId('unraid-hint').hidden = !unraid
  const local = host === 'desktop'
  byId('private-title').textContent = local ? 'On this computer' : 'Private access over SSH'
  byId('private-hint').textContent = local
    ? 'Use localhost. No domain or public ports needed.'
    : 'Open a tunnel from your laptop to the server. No domain needed.'
  byId('proxy').hidden = form.elements.method.value !== 'https'
  byId('address').hidden = access === 'local' || access === 'ssh'
  byId('lan').hidden = access !== 'lan'
  byId('docker').hidden = access !== 'docker'
  byId('tunnel').hidden = access !== 'cloudflare'
  byId('binding').hidden = access === 'cloudflare' || access === 'docker'
  byId('summary-host').textContent = form.querySelector(
    '[name=host]:checked + svg + strong',
  ).textContent
  byId('summary-access').textContent = {
    local: 'Localhost',
    ssh: 'SSH tunnel',
    lan: 'LAN proxy',
    docker: 'Docker proxy',
    proxy: 'Local proxy',
    cloudflare: 'Cloudflare Tunnel',
  }[access]
  byId('summary-storage').textContent = bind ? appdata || 'Host folder' : 'Docker volumes'
  byId('summary-project').textContent = project || 'Choose a name'
}

function clearErrors() {
  for (const error of form.querySelectorAll('.error')) error.hidden = true
  for (const field of form.querySelectorAll('[aria-invalid]')) field.removeAttribute('aria-invalid')
}

function validate(settings) {
  const errors = validateOptions(settings)
  if (settings.bind && !settings.appdata)
    errors.appdata = 'Choose a new folder for your data and keys.'
  if (
    settings.host === 'unraid' &&
    !/^\/mnt\/(?!(?:user\d*|disk\d*|disks|remotes)\/)[^/]+\/.+\/.+/.test(settings.appdata)
  )
    errors.appdata = 'Use the full path on a storage pool, such as /mnt/cache/appdata/ghostlight.'
  let first
  for (const [id, message] of Object.entries(errors)) {
    const field = byId(id)
    if (!sections[step].contains(field)) continue
    if (step === 0) byId('storage').open = true
    field.setAttribute('aria-invalid', 'true')
    byId(id + '-error').textContent = message
    byId(id + '-error').hidden = false
    first ??= field
  }
  first?.focus()
  return !first
}

// Keep generated commands and addresses as text, including in the clipboard fallback.
function instructions({ host, access, port, origin, lanIp, network, tokenFile, project, appdata }) {
  const list = byId('instructions')
  list.replaceChildren()
  function item(text, command) {
    const li = document.createElement('li')
    li.textContent = text
    if (command) {
      const block = document.createElement('div')
      block.className = 'command'
      const pre = document.createElement('pre')
      const code = document.createElement('code')
      code.textContent = command
      pre.append(code)
      const copy = document.createElement('button')
      copy.type = 'button'
      copy.setAttribute('aria-live', 'polite')
      copy.textContent = 'Copy'
      copy.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(command)
          copy.textContent = 'Copied'
        } catch {
          window.getSelection().selectAllChildren(code)
          copy.textContent = 'Selected for copying'
        }
        setTimeout(() => (copy.textContent = 'Copy'), 2500)
      })
      block.append(pre, copy)
      li.append(block)
    }
    list.append(li)
    return li
  }
  function guide(li, path, label) {
    const link = document.createElement('a')
    link.href = guides + path
    link.textContent = label
    link.target = '_blank'
    link.rel = 'noreferrer'
    li.append(' ', link)
  }
  const stack = host === 'stack'
  const tunnel = access === 'cloudflare'
  const proxy = ['lan', 'docker', 'proxy'].includes(access)
  byId('file-hint').textContent = stack
    ? 'Copy the YAML into a new Compose stack. Save the download for your records.'
    : 'Save compose.yaml in a new, empty folder on your Docker host. No .env file is needed.'
  if (host === 'unraid') {
    // Match the guide's safeguards. Never change permissions on an existing install.
    const pool = appdata.split('/').slice(0, 3).join('/')
    const parent = appdata.slice(0, appdata.lastIndexOf('/'))
    guide(
      item(
        'In the Unraid terminal, prepare a new folder on your private, pool-only share. Stop if the pool is unavailable, the parent folder is missing or the installation already exists.',
        `mountpoint -q '${pool}' &&
  test -d '${parent}' &&
  mkdir -m 0700 '${appdata}' &&
  install -d -m 0700 -o 1000 -g 1000 '${appdata}/data' '${appdata}/keys' '${appdata}/notifications'`,
      ),
      'unraid.md#before-you-start',
      'Check your share settings',
    )
  } else if (appdata) {
    item(
      'On the host, create ' +
        appdata +
        ' with three private subfolders named data, keys and notifications. The container user (UID and GID 1000) needs write access to all three.',
    )
  }
  if (access === 'lan') {
    guide(
      item(
        'Before starting, allow only your proxy to reach ' +
          lanIp +
          ':' +
          port +
          '. The proxy hop uses HTTP. Keep it on a trusted network and never forward this port from the Internet.',
      ),
      'lan.md#npm-on-another-lan-machine',
      'Restrict access',
    )
  }
  if (access === 'docker') {
    guide(
      item(
        'If it doesn’t exist, create the network below. Attach only the proxy service to it in the proxy project. Ghostlight joins it on startup.',
        'docker network create ' + network,
      ),
      'lan.md#connect-the-two-compose-projects',
      'Connect the projects',
    )
  }
  if (tunnel) {
    guide(
      item(
        'Prepare a named tunnel. Save its token privately at ' +
          tokenFile +
          ' on the Docker host. Only the connector needs to read it. Leave the public route off until the owner account is ready.',
      ),
      'cloudflare.md#save-the-connector-token',
      'Save the token',
    )
  }
  if (stack) {
    item(
      'Create a new Docker Compose stack named ' +
        project +
        ' on a standalone Docker host with Compose support. Paste the YAML and start the stack. Wait for the services to be ready.',
    )
  } else {
    item(
      'In a terminal on the Docker host, open the folder containing compose.yaml. Start the services and wait for the health checks.',
      'docker compose up -d --wait',
    )
  }
  item(
    (stack
      ? 'In a private interactive console inside the web container, '
      : 'In the same private terminal, ') +
      'run this once and type a password of at least 12 characters twice. Your typing stays hidden.',
    (stack ? '' : 'docker compose exec web ') + 'node server/owner.ts --create',
  )
  if (access === 'ssh') {
    item(
      'On your laptop, replace user@server with your SSH login and server name. Keep the tunnel open while you use Ghostlight.',
      'ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:' +
        port +
        ':127.0.0.1:' +
        port +
        ' user@server',
    )
  }
  if (proxy) {
    const upstream =
      access === 'docker'
        ? 'ghostlight-owner:8080'
        : (access === 'lan' ? lanIp : '127.0.0.1') + ':' + port
    guide(
      item(
        (access === 'lan'
          ? 'For access from outside your LAN, forward TCP 443 from your gateway to the proxy. '
          : '') +
          'Point ' +
          origin +
          ' at http://' +
          upstream +
          ' in your reverse proxy. Set up DNS and a certificate, preserve Host, overwrite X-Real-IP and turn off caching and response buffering.',
      ),
      access === 'proxy' ? 'install.md#use-https' : 'lan.md#configure-nginx-proxy-manager',
      'Proxy settings',
    )
  }
  if (tunnel) {
    guide(
      item(
        'In Cloudflare, route ' +
          origin +
          ' to http://gateway:8080. Preserve the hostname and bypass caching.',
      ),
      'cloudflare.md#route-the-hostname',
      'Tunnel settings',
    )
  }
  const url = proxy || tunnel ? origin : new URL('http://localhost:' + port).origin
  item(
    'Open ' +
      url +
      (access === 'ssh' ? ' on your laptop' : '') +
      ' and sign in. If you see the setup screen, choose Check again.',
  )
}

function discardFile() {
  if (download.hasAttribute('href')) URL.revokeObjectURL(download.href)
  download.removeAttribute('href')
  file.value = ''
  byId('preview').open = false
  byId('feedback').textContent = ''
  byId('instructions').replaceChildren()
}

form.addEventListener('input', (event) => {
  clearErrors()
  if (event.target.name === 'host') {
    if (event.target.value === 'unraid') {
      byId('storage').open = true
      if (!byId('appdata').value) byId('appdata').value = '/mnt/cache/appdata/ghostlight'
    }
  }
  update()
})
form.addEventListener('submit', (event) => {
  event.preventDefault()
  if (step === 2) return
  clearErrors()
  const settings = options()
  if (!validate(settings)) return
  if (step === 1) {
    try {
      const yaml = renderCompose(release, settings)
      instructions(settings)
      file.value = yaml
      download.href = URL.createObjectURL(new Blob([yaml], { type: 'application/yaml' }))
    } catch {
      const warning = byId('generation-error')
      warning.hidden = false
      warning.textContent =
        'Could not create this file. Review your choices or use the installation guide.'
      return
    }
  }
  showStep(step + 1)
})
for (const back of form.querySelectorAll('.back')) {
  back.addEventListener('click', () => {
    discardFile()
    clearErrors()
    showStep(step - 1)
  })
}
byId('restart').addEventListener('click', () => {
  form.reset()
  discardFile()
  clearErrors()
  byId('storage').open = false
  update()
  showStep(0)
})
byId('copy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(file.value)
    byId('feedback').textContent = 'Copied compose.yaml.'
  } catch {
    byId('preview').open = true
    file.focus()
    file.select()
    byId('feedback').textContent = 'The file is selected. Use your device’s Copy command.'
  }
})
byId('release').textContent = 'v' + release.version
byId('release').href = 'https://github.com/wjrus/ghostlight/releases/tag/v' + release.version
update()
form.hidden = false
byId('fallback').hidden = true
