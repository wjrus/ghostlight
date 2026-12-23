import { isUtf8 } from 'node:buffer'
import { randomUUID, X509Certificate } from 'node:crypto'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import type { Socket } from 'node:net'
import { createServer } from 'node:tls'
import { validNick } from '../irc-rules.ts'
import { lines } from '../protocol.ts'
import { parseIrcLine } from '../server/irc.ts'
import type { Dial } from '../server/transport.ts'
import { check, stageRoom } from '../server/validation.ts'

export interface DirectGuest {
  id: string
  address: string
  nick?: string
  pending?: string
  connectedAt?: number
  close(): void
}

interface Access {
  lobby: () => string
  guests: Set<DirectGuest>
  // Reserve a seat before the first await. No forwarded IPs on this listener.
  admit: (ip?: string) => string
  dial: (ip: string) => Dial
  available: (nick: string, except: DirectGuest) => boolean
}

function send(socket: Socket, line: string) {
  check(socket.writable && socket.writableLength < 256 * 1024, 'Slow IRC peer.')
  socket.write(line + '\r\n')
}

function limit(count: number, window: number) {
  const recent: number[] = []
  return () => {
    const now = Date.now()
    while (recent.length && now - recent[0] >= window) recent.shift()
    check(recent.length < count, 'IRC rate exceeded.')
    recent.push(now)
  }
}

// Native guests never create an account, an EPIC workspace or an operator
// session. Reconstruct a small set of commands instead of forwarding arbitrary
// bytes, prefixes, tags, passwords or server-to-server protocol messages.
function relay(client: Socket, irc: Socket, guest: DirectGuest, access: Access) {
  const rooms = new Set<string>()
  const joining = new Set<string>()
  function join(name: string) {
    const key = name.toLowerCase()
    if (rooms.has(key) || joining.has(key)) return
    if (rooms.size + joining.size >= 8) return reject('405', name, 'Too many channels')
    joining.add(key)
    send(irc, 'JOIN ' + name)
  }
  const commandRate = limit(60, 10_000)
  const messageRate = limit(5, 5000)
  const nickRate = limit(12, 10_000)
  function reject(code: string, subject: string, reason: string) {
    send(client, ':ghostlight ' + code + ' ' + (guest.nick ?? '*') + ' ' + subject + ' :' + reason)
  }

  function receive(raw: Buffer) {
    commandRate()
    const frame = parseIrcLine(raw.toString())
    check(frame && !frame.prefix && raw.length <= 510 && isUtf8(raw), 'Malformed IRC input.')
    const { command, params } = frame
    const [target = '', value = ''] = params
    const key = target.toLowerCase()
    const count = params.length
    switch (command) {
      case 'NICK':
        nickRate()
        if (count !== 1 || !validNick(target)) return reject('432', '*', 'Invalid nickname')
        if (guest.pending || !access.available(target, guest))
          return reject('433', target, 'Nickname unavailable')
        if (target === guest.nick) return
        guest.pending = target
        return send(irc, 'NICK ' + target)
      case 'USER':
        if (count !== 4 || guest.nick) break
        return send(irc, 'USER guest 0 * :Ghostlight')
      case 'CAP':
        if (key === 'ls') return send(irc, 'CAP LS' + (value === '302' ? ' 302' : ''))
        if (key === 'list' || key === 'end') return send(irc, 'CAP ' + target.toUpperCase())
        if (key === 'req' && count === 2 && /^[a-zA-Z0-9./_ -]+$/.test(value))
          return send(irc, 'CAP REQ :' + value)
        break
      case 'PING':
      case 'PONG':
        if (target) return send(irc, command + ' :' + target)
        break
      case 'QUIT':
        return guest.close()
      case 'JOIN': {
        if (!guest.connectedAt) return reject('451', '*', 'Register first')
        const names = target.split(',')
        if (count !== 1 || names.length > 8 || !names.every(stageRoom)) break
        for (const name of names) join(name)
        return
      }
      case 'PART':
        if (rooms.has(key)) return send(irc, 'PART ' + target)
        break
      case 'PRIVMSG':
      case 'NOTICE':
        if (count !== 2 || !(validNick(target) || rooms.has(key)) || !value) break
        if (value.includes('\x01') && !/^\x01ACTION [^\x01]+\x01$/.test(value)) break
        if (Buffer.byteLength(value) > 400) return reject('417', '*', 'Message too long')
        messageRate()
        return send(irc, command + ' ' + target + ' :' + value)
      case 'AWAY':
        return send(irc, target ? 'AWAY :' + target : 'AWAY')
      case 'WHOIS':
      case 'WHOWAS':
        if (validNick(target)) return send(irc, command + ' ' + target)
        break
      case 'WHO':
        if (target === '*' || !target) return send(irc, 'WHO *')
        if (validNick(target) || stageRoom(target)) return send(irc, 'WHO ' + target)
        break
      case 'MODE':
      case 'NAMES':
      case 'TOPIC':
        if (count === 1 && (stageRoom(target) || (command === 'MODE' && validNick(target))))
          return send(irc, command + ' ' + target)
        break
      case 'LIST':
      case 'LINKS':
      case 'LUSERS':
      case 'MOTD':
      case 'TIME':
      case 'VERSION':
        return send(irc, command)
    }
    reject('421', command, 'Unavailable for IRC guests')
  }

  function response(raw: Buffer) {
    const line = raw.toString()
    const frame = parseIrcLine(line)
    if (frame) {
      const { command, prefix, params } = frame
      const [target = '', value = ''] = params
      const self = guest.nick && prefix.split('!')[0].toLowerCase() === guest.nick.toLowerCase()
      if (command === '001' || (self && command === 'NICK')) {
        // Check the actual assigned nick too, including server truncations
        // or forced changes. Reserve both names until the server replies.
        check(validNick(target) && access.available(target, guest), 'Unavailable nickname.')
        guest.nick = target
        guest.pending = undefined
        if (!guest.connectedAt) {
          guest.connectedAt = Date.now()
          join(access.lobby())
        }
      } else if (/^(432|433|436|437|438|447)$/.test(command)) {
        guest.pending = undefined
      }
      if (self && command === 'JOIN') {
        const room = target.toLowerCase()
        check(stageRoom(room) && rooms.size < 8, 'Unexpected channel.')
        joining.delete(room)
        rooms.add(room)
      }
      if (
        (self && command === 'PART') ||
        (command === 'KICK' && value.toLowerCase() === guest.nick?.toLowerCase())
      )
        rooms.delete(target.toLowerCase())
      if (/^[45]\d\d$/.test(command)) joining.delete(value.toLowerCase())
    }
    send(client, line)
  }

  lines(irc, 16384, response, guest.close)
  lines(client, 511, receive, guest.close)
}

export function directServer(
  directory: string,
  access: Access,
  listen: { host: string; port: number },
  publicHost?: string,
) {
  function credentials() {
    const cert = readFileSync(directory + '/fullchain.pem')
    const leaf = new X509Certificate(cert)
    const now = Date.now()
    check(
      leaf.validFromDate.getTime() <= now &&
        now < leaf.validToDate.getTime() &&
        (!publicHost || leaf.checkHost(publicHost)),
      'Check the direct IRC certificate.',
      503,
    )
    return {
      minVersion: 'TLSv1.2' as const,
      cert,
      key: readFileSync(directory + '/privkey.pem'),
    }
  }
  let current = credentials()
  const server = createServer({ ...current, handshakeTimeout: 8000 }, async (socket) => {
    const controller = new AbortController()
    let irc: Socket | undefined
    let guest: DirectGuest | undefined
    const timer = setTimeout(() => {
      if (!guest?.connectedAt) close()
    }, 30_000).unref()
    function close() {
      clearTimeout(timer)
      if (guest) access.guests.delete(guest)
      socket.destroy()
      if (irc) irc.destroy()
      else controller.abort()
    }
    socket.on('error', close)
    socket.once('close', close)
    try {
      socket.disableRenegotiation()
      const address = access.admit(socket.remoteAddress)
      guest = { id: randomUUID(), address, close }
      access.guests.add(guest)
      irc = await access.dial(address)(
        { host: 'irc.stage.test', port: 6697, tls: true },
        controller.signal,
      )
      irc.on('error', close)
      irc.once('close', close)
      if (socket.destroyed || irc.destroyed || controller.signal.aborted) return close()
      relay(socket, irc, guest, access)
    } catch {
      close()
    }
  })
  server.maxConnections = 32
  // Also close TCP clients still negotiating TLS, before they reserve a seat.
  const sockets = new Set<Socket>()
  server.on('connection', (socket) => {
    sockets.add(socket)
    socket.once('close', () => sockets.delete(socket))
  })
  // Directory mounts follow atomic certificate replacements. Until the pair
  // is complete, retain the previous identity and retry on the next interval.
  function refresh() {
    const next = credentials()
    if (current.cert.equals(next.cert) && current.key.equals(next.key)) return
    server.setSecureContext(next)
    current = next
  }
  let reload: NodeJS.Timeout | undefined
  async function start() {
    if (server.listening) return
    refresh()
    server.listen(listen)
    await once(server, 'listening')
    reload = setInterval(() => {
      try {
        refresh()
      } catch {
        console.error('Failed to reload direct IRC certificate.')
      }
    }, 60_000).unref()
  }
  function close() {
    clearInterval(reload)
    if (server.listening) server.close()
    for (const guest of access.guests) guest.close()
    for (const socket of sockets) socket.destroy()
  }
  return { start, close, address: () => server.address() }
}
