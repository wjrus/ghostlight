import { request, type Server } from 'node:http'
import { isIP, type Socket } from 'node:net'
import { lines, write } from '../protocol.ts'
import { parseIrcLine } from './irc.ts'
import { ConnectionFailure, type Dial } from './transport.ts'

const stage = { host: 'irc.stage.test', port: 6697, tls: true }
const authority = stage.host + ':' + stage.port

function validAddress(ip: unknown): ip is string {
  return typeof ip === 'string' && !ip.includes('%') && isIP(ip) !== 0
}

// The private owner supplies the address. Only the hosting gateway has the
// certificate and WEBIRC secret needed to establish the actual TLS session.
export function localDial(path: string, address: string): Dial {
  return async (destination, signal) => {
    if (
      !path.startsWith('/') ||
      !validAddress(address) ||
      destination.host !== stage.host ||
      destination.port !== stage.port ||
      destination.tls !== true ||
      destination.skipCertificateVerification ||
      destination.tlsFingerprint ||
      destination.pinnedCertificate
    )
      throw new ConnectionFailure('Invalid local IRC connection settings.', true)
    signal.throwIfAborted()
    return new Promise<Socket>((resolve, reject) => {
      const req = request({
        agent: false,
        socketPath: path,
        method: 'CONNECT',
        path: authority,
        headers: { Host: authority, 'X-Real-IP': address },
        signal,
      })
      const deadline = setTimeout(() => req.destroy(), 10_000).unref()
      function failed() {
        clearTimeout(deadline)
        reject(new ConnectionFailure('The local IRC server is unavailable.'))
      }
      req.on('error', failed)
      req.once('close', failed)
      req.once('connect', (response, socket, head) => {
        clearTimeout(deadline)
        req.off('close', failed)
        if (response.statusCode !== 200 || signal.aborted || socket.destroyed) {
          socket.destroy()
          return failed()
        }
        socket.setTimeout(0)
        if (head.length) socket.unshift(head)
        const cancel = () => socket.destroy()
        signal.addEventListener('abort', cancel, { once: true })
        socket.once('close', () => signal.removeEventListener('abort', cancel))
        resolve(socket)
      })
      req.end()
    })
  }
}

// Attach only to the private hosting socket. No request can choose another
// destination. Disabling the server also cancels pending TLS handshakes.
export function serveLocal(
  server: Server,
  enabled: () => boolean,
  dial: (ip: string) => Dial,
  operPassword?: () => string,
  serverName: () => string = () => stage.host,
) {
  const active = new Set<() => void>()
  server.on('connect', async (request, owner, head) => {
    const ip = request.headers['x-real-ip']
    owner.on('error', () => owner.destroy())
    if (
      typeof server.address() !== 'string' ||
      request.url !== authority ||
      !validAddress(ip) ||
      !enabled()
    ) {
      owner.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
      return
    }
    const controller = new AbortController()
    let remote: Socket | undefined
    let deadline = setTimeout(close, 10_000).unref()
    function close() {
      if (!active.delete(close)) return
      clearTimeout(deadline)
      owner.destroy()
      if (remote) remote.destroy()
      else controller.abort()
    }
    active.add(close)
    owner.once('close', close)
    owner.once('end', close)
    try {
      remote = await dial(ip)(stage, controller.signal)
      clearTimeout(deadline)
      remote.on('error', close)
      remote.once('close', close)
      if (controller.signal.aborted || owner.destroyed || remote.destroyed || !enabled()) {
        remote.destroy()
        return close()
      }
      owner.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      if (head.length) owner.unshift(head)
      const irc = remote
      // A linked server has a unique IRC name. Its private TLS endpoint and
      // the CONNECT destination remain the fixed, local gateway address.
      const expected = serverName()
      if (!/^[a-z0-9.-]{1,63}$/.test(expected)) return close()
      const crlf = Buffer.from('\r\n')
      // Never splice a credential into a partially received chat message.
      lines(owner, 16_384, (line) => write(irc, Buffer.concat([line, crlf])), close)
      let password: string | undefined
      let welcome: Buffer | undefined
      lines(
        irc,
        16_384,
        (line) => {
          const reply = parseIrcLine(line.toString())
          const fromServer = reply?.prefix === expected
          if (operPassword && !password && fromServer && reply.command === '001') {
            password = operPassword()
            if (!/^[a-f0-9]{64}$/.test(password)) throw new Error('Invalid operator credential')
            // Hold registration until the server confirms the private login.
            // EPIC startup scripts can then moderate rooms immediately.
            welcome = Buffer.alloc(0)
            deadline = setTimeout(close, 10_000).unref()
            write(irc, 'OPER owner ' + password + '\r\n')
          }
          // Never relay a credential, even in an unexpected error or echo.
          if (password && line.includes(password)) throw new Error('Invalid operator reply')
          if (welcome) {
            if (welcome.length + line.length > 65_536) throw new Error('Registration too long')
            welcome = Buffer.concat([welcome, line, crlf])
            if (!fromServer || reply.command !== '381') return
            clearTimeout(deadline)
            write(owner, welcome)
            welcome = undefined
          } else write(owner, Buffer.concat([line, crlf]))
        },
        close,
      )
    } catch {
      close()
    }
  })
  return () => {
    for (const close of active) close()
  }
}
