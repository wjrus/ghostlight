// Run on the Docker host. Nothing here is accepted over HTTP. An operator
// must explicitly name the server to trust on each side of the link.
import { execFileSync } from 'node:child_process'
import {
  createHash,
  createPublicKey,
  privateDecrypt,
  publicEncrypt,
  randomBytes,
  X509Certificate,
} from 'node:crypto'
import {
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { validHost } from '../irc-rules.ts'

type Identity = { name: string; sid: string; key: string }
interface Network {
  role: 'hub' | 'leaf'
  self: Identity
  peers: Identity[]
  cloaks: string[]
  port: number
}

const protocol = 'ghostlight-unreal-1'
const usage = [
  'Set GHOSTLIGHT_FRIENDS_DIR to an absolute private directory outside the checkout.',
  'node scripts/friends.ts init hub|leaf SERVER.NAME SID',
  'node scripts/friends.ts inspect FILE.json',
  'node scripts/friends.ts approve LEAF.NAME REQUEST.json INVITE.json',
  'node scripts/friends.ts join HUB.NAME INVITE.json [PORT]',
  'node scripts/friends.ts remove SERVER.NAME',
  'node scripts/friends.ts show',
].join('\n')

class Problem extends Error {}
function requireValue(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Problem(message)
}

function base64(bytes: Buffer) {
  return bytes.toString('base64')
}
function pin(peer: Identity) {
  return createHash('sha256').update(peer.key, 'base64').digest('base64')
}
function publicKey(peer: Identity) {
  return createPublicKey({ key: Buffer.from(peer.key, 'base64'), type: 'spki', format: 'der' })
}
function validateName(name: string, sid: string) {
  requireValue(
    typeof name === 'string' &&
      name.length <= 63 &&
      name === name.toLowerCase() &&
      validHost(name) &&
      name !== 'irc.stage.test' &&
      name !== 'services.stage.test',
    'Choose a unique lowercase DNS name of at most 63 characters.',
  )
  requireValue(
    typeof sid === 'string' && /^[0-9][0-9A-Z]{2}$/.test(sid) && sid !== '000',
    'Choose a unique three-character server ID like 1AB, starting with a digit.',
  )
}

function identity(value: unknown): Identity {
  requireValue(value && typeof value === 'object', 'Missing server identity.')
  const { name, sid, key } = value as Identity
  validateName(name, sid)
  requireValue(typeof key === 'string' && key.length <= 640, 'Invalid server key.')
  const peer = { name, sid, key }
  const parsed = publicKey(peer)
  requireValue(
    parsed.asymmetricKeyType === 'rsa' &&
      parsed.asymmetricKeyDetails?.modulusLength === 3072 &&
      base64(parsed.export({ type: 'spki', format: 'der' })) === key,
    'Invalid server key.',
  )
  return peer
}

function distinct(peers: Identity[]) {
  for (const field of ['name', 'sid', 'key'] as const)
    requireValue(
      new Set(peers.map((peer) => peer[field])).size === peers.length,
      'Every server needs a different name, ID and public key.',
    )
}

function newCloaks() {
  // Unreal requires three distinct keys with mixed case and digits.
  return Array.from({ length: 3 }, () => 'Gl1' + randomBytes(40).toString('hex'))
}

function configuration(network: Network) {
  const { role, self, peers, cloaks, port } = network
  requireValue(role === 'hub' || role === 'leaf', 'Unknown server role.')
  requireValue(peers.length <= (role === 'hub' ? 8 : 1), 'Too many links for this server.')
  requireValue(Number.isInteger(port) && port >= 1024 && port <= 65535, 'Invalid hub port.')
  requireValue(
    cloaks.length === 3 &&
      new Set(cloaks).size === 3 &&
      cloaks.every((key) => typeof key === 'string' && /^Gl1[a-f0-9]{80}$/.test(key)),
    'Invalid network cloak keys.',
  )
  const nodes = [self, ...peers].map(identity)
  distinct(nodes)
  const blocks = [
    'me { name "' + self.name + '"; info "Ghostlight"; sid "' + self.sid + '"; }',
    'set {',
    '  default-server "' + self.name + '";',
    '  cloak-keys { ' + cloaks.map((key) => '"' + key + '";').join(' ') + ' }',
    '  server-linking { tls-options { certificate "/run/friends/cert.pem"; key "/run/friends/key.pem"; } }',
    '}',
    'class friends { pingfreq 60; connfreq 30; maxclients 8; sendq 2M; }',
  ]
  if (role === 'hub') blocks.push('listen { ip 0.0.0.0; port 6900; options { tls; serversonly; } }')
  for (const peer of peers) {
    blocks.push(
      'link ' + peer.name + ' {',
      role === 'hub'
        ? '  incoming { mask *; }'
        : '  outgoing { hostname ' +
            peer.name +
            '; port ' +
            port +
            '; options { tls; autoconnect; } }',
      '  password "' + pin(peer) + '" { spkifp; }',
      '  leaf-depth ' + (role === 'hub' ? 1 : 2) + ';',
      '  class friends;',
      '}',
    )
  }
  return blocks.join('\n') + '\n'
}

function load(file: string) {
  const stat = lstatSync(file)
  requireValue(stat.isFile() && stat.size < 16384, 'Expected a small JSON file.')
  return JSON.parse(readFileSync(file, 'utf8'))
}
function save(file: string, contents: string) {
  writeFileSync(file, contents, { flag: 'wx', mode: 0o600 })
}
function output(file: string, data: object) {
  save(file, JSON.stringify({ protocol, ...data }, null, 2) + '\n')
}

function readPeer(file: string, name: string, kind: 'request' | 'invitation') {
  const data = load(file)
  requireValue(
    data?.protocol === protocol && data.kind === kind,
    'Incompatible invitation or request.',
  )
  const peer = identity(data.server)
  requireValue(
    peer.name === name,
    'The name does not match the file. Confirm it with the other owner.',
  )
  return { peer, data }
}

function initialize(dir: string, args: string[]): Network {
  const [role, name, sid] = args
  requireValue(args.length === 3 && (role === 'hub' || role === 'leaf'), usage)
  // Never pass a user-supplied subject to OpenSSL without validating it.
  validateName(name, sid)
  mkdirSync(dir, { mode: 0o700 })
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:3072',
      '-nodes',
      '-sha256',
      '-days',
      '3650',
      '-subj',
      '/CN=' + name,
      '-addext',
      'subjectAltName=DNS:' + name,
      '-addext',
      'basicConstraints=critical,CA:FALSE',
      '-keyout',
      'key.pem',
      '-out',
      'cert.pem',
    ],
    { cwd: dir, stdio: 'ignore' },
  )
  const cert = new X509Certificate(readFileSync(join(dir, 'cert.pem')))
  const key = base64(cert.publicKey.export({ type: 'spki', format: 'der' }))
  const self = identity({ name, sid, key })
  save(join(dir, 'server-name'), name + '\n')
  if (role === 'leaf') output(join(dir, 'request.json'), { kind: 'request', server: self })
  return { role, self, peers: [], cloaks: newCloaks(), port: 6900 }
}

function main(dir: string | undefined, [command, ...args]: string[]) {
  if (command === 'inspect' && args.length === 1) {
    const file = load(args[0])
    requireValue(
      file?.protocol === protocol && ['request', 'invitation'].includes(file.kind),
      'Invalid file.',
    )
    const peer = identity(file.server)
    console.log(file.kind, peer.name, peer.sid, pin(peer))
    return
  }
  requireValue(dir && isAbsolute(dir), usage)
  const root = realpathSync(fileURLToPath(new URL('..', import.meta.url)))
  const target =
    command === 'init' ? join(realpathSync(dirname(dir)), basename(dir)) : realpathSync(dir)
  requireValue(
    target !== root && !target.startsWith(root + '/'),
    'Keep link material outside the checkout.',
  )
  const state = join(dir, 'state.json')
  const config = join(dir, 'links.conf')
  const network: Network = command === 'init' ? initialize(dir, args) : load(state)
  const { self, role, peers } = network
  const before = configuration(network)
  requireValue((lstatSync(dir).mode & 0o077) === 0, 'The directory must be private (chmod 700).')
  const lock = join(dir, '.updating')
  save(lock, '')
  try {
    if (command !== 'init') {
      requireValue(
        JSON.stringify(network) === JSON.stringify(load(state)),
        'Settings changed. Try again.',
      )
      requireValue(
        readFileSync(config, 'utf8') === before,
        'Configuration differs from saved settings. Restore the pair from backup.',
      )
    }
    const [name, file, last] = args
    if (command === 'approve' && args.length === 3) {
      requireValue(role === 'hub', 'Only the hub can approve new servers.')
      const { peer } = readPeer(file, name, 'request')
      if (!peers.some((p) => p.name === peer.name && p.sid === peer.sid && p.key === peer.key))
        peers.push(peer)
      configuration(network)
      // Bind the shared cloaking material to this leaf. Neither server sends
      // its private key. OpenSSL uses these same identities for mutual TLS.
      const sealed = publicEncrypt(
        { key: publicKey(peer), oaepHash: 'sha256' },
        Buffer.from(JSON.stringify(network.cloaks)),
      )
      output(last, {
        kind: 'invitation',
        server: self,
        recipient: pin(peer),
        cloaks: base64(sealed),
      })
    } else if (command === 'join' && (args.length === 2 || args.length === 3)) {
      requireValue(role === 'leaf' && peers.length === 0, 'Only an unlinked leaf can join a hub.')
      const { peer, data } = readPeer(file, name, 'invitation')
      requireValue(
        data.recipient === pin(self) && typeof data.cloaks === 'string',
        'This invitation is for another server.',
      )
      network.port = Number(last ?? 6900)
      network.cloaks = JSON.parse(
        privateDecrypt(
          { key: readFileSync(join(dir, 'key.pem')), oaepHash: 'sha256' },
          Buffer.from(data.cloaks, 'base64'),
        ).toString(),
      )
      peers.push(peer)
    } else if (command === 'remove' && args.length === 1) {
      const index = peers.findIndex((p) => p.name === name)
      requireValue(index !== -1, 'No such friend.')
      peers.splice(index, 1)
      if (role === 'leaf') network.cloaks = newCloaks()
    } else if (command === 'show' && args.length === 0) {
      console.log('Configured links. Use /links on Local IRC to see live connections.')
    } else requireValue(command === 'init', usage)
    if (command !== 'show') {
      const text = configuration(network)
      save(state + '.new', JSON.stringify(network) + '\n')
      save(config + '.new', text)
      renameSync(state + '.new', state)
      renameSync(config + '.new', config)
      console.log('Saved. Recreate the public IRC stack to apply changes.')
    }
    console.log(role, self.name, self.sid, pin(self))
    for (const peer of peers) console.log('friend', peer.name, peer.sid, pin(peer))
  } finally {
    unlinkSync(lock)
  }
}

if (import.meta.main) {
  process.umask(0o077)
  try {
    main(process.env.GHOSTLIGHT_FRIENDS_DIR, process.argv.slice(2))
  } catch (error) {
    console.error(
      error instanceof Problem
        ? error.message
        : 'Could not update links. Check files, permissions, OpenSSL and invitation integrity. Use new paths for output files.',
    )
    process.exitCode = 1
  }
}
