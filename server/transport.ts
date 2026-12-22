import { lookup } from 'node:dns/promises'
import { BlockList, connect, isIP, type Socket } from 'node:net'
import { connect as connectTLS, type ConnectionOptions } from 'node:tls'
import type { NetworkInput } from '../contract.ts'
import { parseIrcLine } from './irc.ts'

// Only publicly routed addresses. Connect to the exact address checked here,
// never resolve the name a second time when opening the socket.
const reserved = new BlockList()
for (const cidr of [
  '0.0.0.0/8',
  '10.0.0.0/8',
  '100.64.0.0/10',
  '127.0.0.0/8',
  '169.254.0.0/16',
  '172.16.0.0/12',
  '192.0.0.0/24',
  '192.0.2.0/24',
  '192.88.99.0/24',
  '192.168.0.0/16',
  '198.18.0.0/15',
  '198.51.100.0/24',
  '203.0.113.0/24',
  '224.0.0.0/3',
  '2001::/23',
  '2001:db8::/32',
  '2002::/16',
  '3fff::/20',
]) {
  const [address, prefix] = cidr.split('/')
  reserved.addSubnet(address, Number(prefix), address.includes(':') ? 'ipv6' : 'ipv4')
}
const globalV6 = new BlockList()
globalV6.addSubnet('2000::', 3, 'ipv6')

export function publicAddress(address: string): boolean {
  if (address.includes('%')) return false
  if (isIP(address) === 4) return !reserved.check(address, 'ipv4')
  return isIP(address) === 6 && globalV6.check(address, 'ipv6') && !reserved.check(address, 'ipv6')
}

export class ConnectionFailure extends Error {
  readonly permanent: boolean
  constructor(message: string, permanent = false) {
    super(message)
    this.permanent = permanent
  }
}

export interface Destination {
  host: string
  port: number
  tls: boolean
  skipCertificateVerification?: boolean
  tlsFingerprint?: string
  pinnedCertificate?: string
}

export type Dial = (server: Destination, signal: AbortSignal) => Promise<Socket>

function identity(server: Destination): ConnectionOptions {
  const { pinnedCertificate, tlsFingerprint } = server
  if (
    server.skipCertificateVerification === true &&
    (!server.tls || pinnedCertificate || tlsFingerprint)
  )
    throw new ConnectionFailure('Conflicting TLS certificate settings. Review this network.', true)
  if (!pinnedCertificate && !tlsFingerprint) return {}
  if (!pinnedCertificate || !tlsFingerprint || !server.tls)
    throw new ConnectionFailure('Incomplete TLS certificate settings. Review this network.', true)
  // Replace the CA list for this connection only. OpenSSL still checks the
  // validity period. The explicitly verified leaf replaces hostname matching.
  return {
    ca: pinnedCertificate,
    allowPartialTrustChain: true,
    checkServerIdentity(_name, peer) {
      if (peer.fingerprint256 !== tlsFingerprint)
        return Object.assign(new Error('Unexpected peer certificate'), { code: 'CERT_PIN_CHANGED' })
    },
  }
}

function tlsFailure(code: string, pinned: boolean): string | undefined {
  if (code === 'INVALID_PURPOSE') return 'The certificate is not valid for a TLS server.'
  if (code === 'CERT_HAS_EXPIRED') return 'The IRC server’s TLS certificate has expired.'
  if (code === 'CERT_NOT_YET_VALID') return 'The IRC server’s TLS certificate is not yet valid.'
  if (!/CERT|SELF_SIGNED|UNABLE_TO_VERIFY|UNABLE_TO_GET_ISSUER/.test(code)) return
  if (pinned)
    return 'The TLS certificate no longer matches your saved fingerprint. Verify the change with the network operator.'
  if (code === 'DEPTH_ZERO_SELF_SIGNED_CERT')
    return 'The server uses a self-signed TLS certificate. Review it in network settings.'
  if (code === 'ERR_TLS_CERT_ALTNAME_INVALID')
    return 'TLS certificate verification failed. The certificate name does not match this server.'
  return 'TLS certificate verification failed. Check the server name and certificate chain.'
}

export function dialAddress(
  server: Destination,
  address: string,
  signal: AbortSignal,
): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const trust = identity(server)
    const options = { host: address, port: server.port, signal }
    const socket = server.tls
      ? connectTLS({
          ...options,
          ...trust,
          servername: server.host,
          minVersion: 'TLSv1.2',
          rejectUnauthorized: server.skipCertificateVerification !== true,
        })
      : connect(options)
    const timer = setTimeout(() => socket.destroy(new Error('timeout')), 10_000)
    socket.once('error', (err: NodeJS.ErrnoException) => {
      clearTimeout(timer)
      const failure = tlsFailure(err.code ?? '', Boolean(server.tlsFingerprint))
      if (failure) {
        reject(new ConnectionFailure(failure, true))
      } else {
        reject(
          new ConnectionFailure(
            server.tls
              ? 'TLS connection failed. Check the server and port.'
              : 'The IRC connection failed. Check the server and port.',
          ),
        )
      }
    })
    socket.once(server.tls ? 'secureConnect' : 'connect', () => {
      clearTimeout(timer)
      resolve(socket)
    })
  })
}

export async function onPublicAddress<T>(
  host: string,
  signal: AbortSignal,
  connectTo: (address: string) => Promise<T>,
): Promise<T> {
  const records = await lookup(host, { all: true, order: 'ipv4first' }).catch(() => {
    throw new ConnectionFailure('Could not resolve this IRC server.')
  })
  const addresses = records.map((record) => record.address).filter(publicAddress)
  if (!addresses.length)
    throw new ConnectionFailure('Only public IRC server addresses are allowed.', true)
  let lastError: unknown
  // Some round-robin networks offer TLS on only one of four IPv4 servers.
  // Bound attempts to leave time for IRC registration within the bridge deadline.
  for (const address of addresses.slice(0, 4)) {
    signal.throwIfAborted()
    try {
      return await connectTo(address)
    } catch (error) {
      if (error instanceof ConnectionFailure && error.permanent) throw error
      lastError = error
    }
  }
  throw lastError
}

export const dial: Dial = (server, signal) =>
  onPublicAddress(server.host, signal, (address) => dialAddress(server, address, signal))

// Handle optional PASS and SASL PLAIN outside the EPIC5 process, before IRC
// registration completes. The script sandbox never receives saved credentials.
export class Registration {
  readonly #config: NetworkInput
  readonly #write: (line: string) => void
  #phase: 'start' | 'request' | 'challenge' | 'result' | 'complete' = 'start'

  constructor(config: NetworkInput, writeLine: (line: string) => void) {
    this.#config = config
    this.#write = writeLine
  }

  begin() {
    if (this.#phase !== 'start') throw new Error('Registration already started')
    const { tls, serverPassword, saslPassword } = this.#config
    if (!tls && (serverPassword || saslPassword))
      throw new ConnectionFailure('TLS is required for IRC passwords.', true)
    if (serverPassword) this.#write('PASS :' + serverPassword)
    if (saslPassword) {
      this.#phase = 'request'
      this.#write('CAP REQ :sasl')
    } else this.#phase = 'complete'
  }

  allowOutgoing(line: string) {
    if (this.#phase === 'complete') return true
    const frame = parseIrcLine(line)
    return frame && !['CAP', 'AUTHENTICATE'].includes(frame.command)
  }

  // Return true for messages belonging to this negotiation. All other traffic
  // passes through unchanged, including server PINGs during a slow handshake.
  consume(line: string): boolean {
    const frame = parseIrcLine(line)
    if (!frame) return false
    const { command, params } = frame
    if (command === '464') throw new ConnectionFailure('IRC server password rejected.', true)
    if (command === '465') throw new ConnectionFailure('The IRC server refused registration.', true)
    if (this.#phase === 'complete') return false
    if (command === 'CAP') {
      const sub = params[1]?.toUpperCase()
      const sasl = params.at(-1)?.split(' ').includes('sasl')
      if (sub === 'NAK' || (sub === 'ACK' && !sasl))
        throw new ConnectionFailure('This server rejected SASL.', true)
      if (this.#phase === 'request' && sub === 'ACK' && sasl) {
        this.#phase = 'challenge'
        this.#write('AUTHENTICATE PLAIN')
      }
      return true
    }
    if (command === 'AUTHENTICATE') {
      if (this.#phase !== 'challenge' || params[0] !== '+')
        throw new ConnectionFailure('Unexpected SASL challenge.', true)
      const payload = Buffer.from(
        '\0' + this.#config.saslUsername + '\0' + this.#config.saslPassword,
      ).toString('base64')
      for (let i = 0; i < payload.length; i += 400)
        this.#write('AUTHENTICATE ' + payload.slice(i, i + 400))
      if (payload.length % 400 === 0) this.#write('AUTHENTICATE +')
      this.#phase = 'result'
      return true
    }
    if (command === '900') return true
    if (command === '903' && this.#phase === 'result') {
      this.#phase = 'complete'
      this.#write('CAP END')
      return true
    }
    if (
      /^90[234567]$/.test(command) ||
      command === '001' ||
      (command === '421' && params[1] === 'CAP')
    ) {
      throw new ConnectionFailure(
        'SASL authentication failed. Check the account, password, and server support.',
        true,
      )
    }
    return false
  }
}
