import { execFileSync } from 'node:child_process'
import { X509Certificate } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  pin,
  base64,
  identity,
  distinct,
  validateName,
  requireValue,
  newCloaks,
} from './friend-identity.ts'
import type { Member as Identity } from './friend-routes.ts'
interface Network {
  role: 'hub' | 'leaf'
  self: Identity
  peers: Identity[]
  cloaks: string[]
  port: number
}

export function configuration(network: Network, automatic = false) {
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
    '  server-linking { ' +
      (automatic ? 'autoconnect-strategy sequential-fallback; ' : '') +
      'tls-options { certificate "/run/friends/cert.pem"; key "/run/friends/key.pem"; } }',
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

export function initialize(dir: string, args: string[]): Network {
  const [role, name, sid] = args
  requireValue(
    args.length === 3 && (role === 'hub' || role === 'leaf'),
    'Use init hub|leaf SERVER.NAME SID.',
  )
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
  writeFileSync(join(dir, 'server-name'), name + '\n', { flag: 'wx', mode: 0o600 })
  return { role, self, peers: [], cloaks: newCloaks(), port: 6900 }
}
