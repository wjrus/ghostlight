import { once } from 'node:events'
import { connect } from 'node:tls'
import type { CertificateInfo, NetworkInput, NicknamePreferences } from '../contract.ts'
import { onPublicAddress } from './transport.ts'
import { check, HttpError, networkInput, serverAddress, string } from './validation.ts'

export interface SavedNetwork extends NetworkInput {
  nicknames?: NicknamePreferences
  // Stored only in the sealed network profile. Never accepted from the browser.
  pinnedCertificate?: string
  webircAddress?: string
}

interface Observation {
  info: CertificateInfo
  pem: string
}

type Address = Pick<NetworkInput, 'host' | 'port'>
export type Inspector = (server: Address, signal: AbortSignal) => Promise<Observation>

// A diagnostic handshake must be able to examine an untrusted certificate.
// Never pass this socket to the bridge or write IRC data to it. Only the
// separate connection in transport.ts can carry a user session.
export async function inspectAddress(
  { host, port }: Address,
  address: string,
  signal: AbortSignal,
): Promise<Observation> {
  const endpoint = { host: address, port, signal }
  const socket = connect({
    ...endpoint,
    servername: host,
    minVersion: 'TLSv1.2',
    rejectUnauthorized: false,
  })
  socket.setTimeout(6000, () => socket.destroy(new Error('Certificate inspection timed out')))
  try {
    await once(socket, 'secureConnect')
    check(
      String(socket.authorizationError) !== 'INVALID_PURPOSE',
      'The certificate is not valid for a TLS server.',
    )
    const cert = socket.getPeerX509Certificate()
    if (!cert || cert.raw.length > 32 * 1024) throw new Error('Invalid peer certificate')
    const name = cert.subject.match(/(?:^|\n)CN=([^\n]+)/)?.[1] ?? ''
    const info: CertificateInfo = {
      host,
      port,
      fingerprint: cert.fingerprint256,
      commonName: /^[\x20-\x7e]{1,254}$/.test(name) ? name : '',
      matchesHost: Boolean(cert.checkHost(host)),
      selfSigned: cert.subject === cert.issuer && cert.verify(cert.publicKey),
      validFrom: cert.validFromDate.getTime(),
      validTo: cert.validToDate.getTime(),
      trusted: socket.authorized,
    }
    return { info, pem: cert.toString() }
  } finally {
    socket.destroy()
  }
}

const inspect: Inspector = (server, signal) =>
  onPublicAddress(server.host, signal, (address) => inspectAddress(server, address, signal))

// A reviewed fingerprint is valid only for the inspected host and port.
// Retain the public certificate briefly, then seal it with the profile on save.
export class Certificates {
  readonly #inspect: Inspector
  readonly #observations = new Map<string, Observation & { expires: number }>()
  #active = 0

  constructor(inspector: Inspector = inspect) {
    this.#inspect = inspector
  }

  async review(body: Record<string, unknown>): Promise<CertificateInfo> {
    const target = serverAddress(body)
    check(this.#active < 3, 'A certificate check is in progress. Try again shortly.', 429)
    this.#active++
    try {
      const result = await this.#inspect(target, AbortSignal.timeout(14_000))
      const key = target.host + ':' + target.port
      this.#observations.delete(key)
      if (this.#observations.size >= 16)
        this.#observations.delete(this.#observations.keys().next().value!)
      this.#observations.set(key, { ...result, expires: Date.now() + 10 * 60_000 })
      return result.info
    } catch (error) {
      if (error instanceof HttpError) throw error
      throw new HttpError(
        400,
        'Unable to inspect a TLS certificate. Check the public hostname and port.',
      )
    } finally {
      this.#active--
    }
  }

  settings(body: Record<string, unknown>, prior?: SavedNetwork): SavedNetwork {
    const config = networkInput(body, prior)
    // Old browser tabs must not silently edit an encryption-only profile,
    // or restore that setting after another tab enabled verification.
    const wasUnverified = prior?.skipCertificateVerification ?? false
    if (
      prior &&
      (wasUnverified ||
        config.skipCertificateVerification ||
        body.previousSkipCertificateVerification !== undefined)
    ) {
      check(
        body.previousSkipCertificateVerification === wasUnverified,
        'Certificate trust changed elsewhere. Reopen network settings.',
        409,
      )
    }
    const previous = prior?.tlsFingerprint ?? ''
    const moved = prior && (prior.host !== config.host || prior.port !== config.port)
    if (previous && moved) {
      check(
        body.tlsFingerprint !== undefined && body.previousFingerprint === previous,
        'Clear the previous certificate or inspect and verify the new server.',
        409,
      )
    }
    const fingerprint =
      body.tlsFingerprint === undefined
        ? previous
        : string(body.tlsFingerprint, 'certificate fingerprint', 95, 0)
    if (prior && (previous !== fingerprint || body.previousFingerprint !== undefined)) {
      check(
        body.previousFingerprint === previous,
        'Certificate trust changed elsewhere. Reopen network settings.',
        409,
      )
    }
    if (!fingerprint) return config
    check(config.tls, 'Use TLS or remove the trusted certificate.')
    check(
      !config.skipCertificateVerification,
      'Remove the trusted certificate before turning off verification.',
    )
    check(
      /^(?:[A-F0-9]{2}:){31}[A-F0-9]{2}$/.test(fingerprint),
      'Invalid SHA-256 certificate fingerprint.',
    )
    const { host, port } = config
    if (
      previous === fingerprint &&
      prior?.host === host &&
      prior.port === port &&
      prior.pinnedCertificate
    )
      return { ...config, tlsFingerprint: fingerprint, pinnedCertificate: prior.pinnedCertificate }
    const observation = this.#observations.get(host + ':' + port)
    const now = Date.now()
    check(
      observation && observation.expires > now && observation.info.fingerprint === fingerprint,
      'Inspect and verify this server’s current certificate before saving.',
      409,
    )
    check(
      !observation.info.trusted,
      'Use standard verification for a publicly trusted certificate.',
    )
    check(
      observation.info.validFrom <= now && observation.info.validTo > now,
      'The certificate is outside its validity period.',
    )
    return { ...config, tlsFingerprint: fingerprint, pinnedCertificate: observation.pem }
  }
}
