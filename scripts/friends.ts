// Operator commands run locally. Only the signed network protocol is exposed via HTTPS.
import { configuration, initialize } from './friend-config.ts'
import { operate } from './friend-network.ts'
import { privateDecrypt, publicEncrypt } from 'node:crypto'
import {
  existsSync,
  lstatSync,
  readFileSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  base64,
  identity,
  requireValue,
  publicKey,
  pin,
  Problem,
  newCloaks,
} from './friend-identity.ts'
type Network = ReturnType<typeof initialize>

const protocol = 'ghostlight-unreal-1'
const usage = [
  'Set GHOSTLIGHT_FRIENDS_DIR to an absolute private directory outside the checkout.',
  'node scripts/friends.ts init peer SERVER.NAME SID [COORDINATOR.NAME]',
  'node scripts/friends.ts request|watch|status|sync',
  'node scripts/friends.ts vote PROPOSAL yes|no',
  'node scripts/friends.ts propose-remove SERVER.NAME',
  'Legacy manual links:',
  'node scripts/friends.ts init hub|leaf SERVER.NAME SID',
  'node scripts/friends.ts inspect FILE.json',
  'node scripts/friends.ts approve LEAF.NAME REQUEST.json INVITE.json',
  'node scripts/friends.ts join HUB.NAME INVITE.json [PORT]',
  'node scripts/friends.ts remove SERVER.NAME',
  'node scripts/friends.ts show',
].join('\n')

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

async function main(dir: string | undefined, [command, ...args]: string[]) {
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
  if (
    (command === 'init' && args[0] === 'peer') ||
    (command !== 'init' && existsSync(join(dir, 'auto')))
  ) {
    return operate(dir, command, args)
  }
  const state = join(dir, 'state.json')
  const config = join(dir, 'links.conf')
  const network: Network = command === 'init' ? initialize(dir, args) : load(state)
  const { self, role, peers } = network
  if (command === 'init' && role === 'leaf')
    output(join(dir, 'request.json'), { kind: 'request', server: self })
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
    await main(process.env.GHOSTLIGHT_FRIENDS_DIR, process.argv.slice(2))
  } catch (error) {
    console.error(
      error instanceof Problem
        ? error.message
        : 'Could not update links. Check files, permissions, OpenSSL and invitation integrity. Use new paths for output files.',
    )
    process.exitCode = 1
  }
}
