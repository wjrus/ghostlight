import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { createInterface } from 'node:readline'
import { createServer, setDefaultCACertificates, type TLSSocket } from 'node:tls'
import { inspectAddress, type Inspector } from '../server/certificates.ts'
import { parseIrcLine } from '../server/irc.ts'
import { dialAddress, type Dial } from '../server/transport.ts'

// Only the test process trusts this ephemeral, single-host certificate.
function certificates() {
  const dir = mkdtempSync('/tmp/ghostlight-tls-')
  try {
    const privateFile = dir + '/key.pem'
    const publicFile = dir + '/cert.pem'
    execFileSync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'ec',
        '-pkeyopt',
        'ec_paramgen_curve:P-256',
        '-nodes',
        '-days',
        '1',
        '-subj',
        '/CN=irc.example.org',
        '-addext',
        'subjectAltName=DNS:irc.example.org',
        '-keyout',
        privateFile,
        '-out',
        publicFile,
      ],
      { stdio: 'ignore' },
    )
    const cert = readFileSync(publicFile)
    return { key: readFileSync(privateFile), cert }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

export async function syntheticIRC(trust = true) {
  const clients = new Set<TLSSocket>()
  const received: string[] = []
  let linesReceived = 0
  let taken = true
  let holdNick: ((accept: () => void) => void) | undefined
  let unknownModeChannel: string | undefined
  const identity = certificates()
  if (trust) setDefaultCACertificates([identity.cert])
  const server = createServer(identity, (socket) => {
    clients.add(socket)
    socket.on('close', () => clients.delete(socket))
    socket.on('error', () => socket.destroy())
    let nick = ''
    let user = ''
    let pending = false
    let registered = false
    let hasPass = false
    function send(line: string) {
      socket.write(line + '\r\n')
    }
    function numeric(code: string, text: string) {
      send(':irc.example.org ' + code + ' ' + nick + ' ' + text)
    }
    const reader = createInterface({ input: socket, crlfDelay: Infinity })
    // Clients can disconnect while JOIN replies are still in flight. Readline
    // emits the socket error again even though the socket already handles it.
    reader.on('error', (error: NodeJS.ErrnoException) => {
      if (error.code !== 'ECONNRESET' && error.code !== 'EPIPE') throw error
      reader.close()
    })
    reader.on('line', (line) => {
      linesReceived++
      const frame = parseIrcLine(line)
      if (!frame) return
      const { command, params } = frame
      const target = params[0]
      if (!['PASS', 'AUTHENTICATE'].includes(command)) received.push(line)
      if (command === 'PASS') hasPass = target === 'synthetic-pass'
      if (command === 'CAP' && target === 'REQ') {
        pending = true
        send(':irc.example.org CAP * ACK :sasl')
      }
      if (command === 'AUTHENTICATE') {
        if (target === 'PLAIN') send('AUTHENTICATE +')
        else if (hasPass && Buffer.from(target, 'base64').toString() === '\0alice\0synthetic-auth')
          numeric('903', ':Authenticated')
        else numeric('904', ':Authentication failed')
      }
      if (command === 'CAP' && target === 'END') pending = false
      if (command === 'USER') user = target
      if (command === 'NICK') {
        if (target === 'Taken' && taken) {
          send(`:irc.example.org 433 ${registered ? nick : '*'} Taken :Nickname is already in use`)
          return
        }
        const accept = () => {
          if (registered) send(':' + nick + '!alice@example.org NICK :' + target)
          nick = target
        }
        if (registered && holdNick) {
          holdNick(accept)
          holdNick = undefined
        } else accept()
      }
      if (nick && user && !registered && !pending) {
        registered = true
        numeric('001', ':Welcome to the local test network')
        numeric(
          '005',
          'CHANTYPES=#& PREFIX=(ov)@+ CASEMAPPING=ascii CHANMODES=beI,k,l,imnpst :are supported',
        )
        numeric('376', ':End of MOTD')
      }
      if (command === 'JOIN') {
        send(':' + nick + '!alice@example.org JOIN :' + target)
        if (target === unknownModeChannel) send(':irc.example.org MODE ' + target + ' +nt')
        numeric('332', target + ' :Ghostlight integration test')
        numeric('353', '= ' + target + ' :@' + nick + ' +bob carol')
        numeric('366', target + ' :End of NAMES')
      }
      if (command === 'WHOIS' && target?.toLowerCase() === 'bob') {
        numeric('311', 'bob user example.org * :Bob Example')
        numeric('319', 'bob :@#radio +#music')
        numeric('330', 'bob studio :is logged in as')
        numeric('318', 'bob :End of /WHOIS list.')
      }
      if (command === 'AWAY') {
        if (target) numeric('306', ':You have been marked as being away')
        else numeric('305', ':You are no longer marked as being away')
      }
      if (command === 'PART') send(':' + nick + '!alice@example.org PART ' + target + ' :Leaving')
      if (command === 'MODE' && target?.startsWith('#')) {
        if (target === unknownModeChannel) {
          unknownModeChannel = undefined
          // +z is absent from CHANMODES, so EPIC emits its own warning.
          numeric('324', target + ' +ntz')
          numeric('329', target + ' 1797388596')
        } else numeric('324', target + ' +nt')
      }
      if (command === 'USERHOST') numeric('302', ':' + nick + '=+' + user + '@example.org')
      if (command === 'WHO') numeric('315', target + ' :End of WHO')
      if (command === 'QUIT') socket.end()
    })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const port = (server.address() as AddressInfo).port
  const dial: Dial = (destination, signal) =>
    dialAddress({ ...destination, port }, '127.0.0.1', signal)
  const inspectCertificate: Inspector = async (destination, signal) => {
    const observation = await inspectAddress({ ...destination, port }, '127.0.0.1', signal)
    return { ...observation, info: { ...observation.info, port: destination.port } }
  }
  function send(...lines: string[]) {
    for (const socket of clients) socket.write(lines.join('\r\n') + '\r\n')
  }
  function drop() {
    for (const socket of clients) socket.destroy()
  }
  return {
    dial,
    inspectCertificate,
    lineCount: () => linesReceived,
    releaseNick() {
      taken = false
      send(':Taken!alice@example.org QUIT :Ping timeout')
    },
    unknownModeOnce: (channel: string) => {
      unknownModeChannel = channel
    },
    holdNextNick: () =>
      new Promise<() => void>((resolve) => {
        holdNick = resolve
      }),
    received,
    connectionCount: () => clients.size,
    send,
    drop,
    stop: () => {
      drop()
      server.close()
    },
  }
}
