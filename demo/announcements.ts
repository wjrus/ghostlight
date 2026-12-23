import { randomBytes } from 'node:crypto'
import type { IrcDaemon } from '../contract.ts'
import { validHost } from '../irc-rules.ts'
import { lines, write } from '../protocol.ts'
import { announcementText } from '../server/hosting.ts'
import { parseIrcLine } from '../server/irc.ts'
import { localDial } from '../server/local-irc.ts'
import { check, HttpError } from '../server/validation.ts'

// Reserved by the gateway for both web and direct IRC users. A separate
// connection also lets the signed-in owner's normal client receive the notice.
const nick = 'Ghostlight'

export async function announce(
  control: string,
  ip: string,
  daemon: IrcDaemon,
  serverName: string,
  text: string,
): Promise<void> {
  check(validHost(serverName) && serverName.length <= 63, 'Invalid IRC server name.', 503)
  const message = `[Announcement from ${serverName}] ${announcementText(text)}`
  // The daemon handles routing to linked servers. Never fan out or retry.
  const mask = daemon === 'ergo' ? '$$*' : '$*'
  const marker = randomBytes(12).toString('hex')
  const socket = await localDial(control + '/hosting.sock', ip)(
    { host: 'irc.stage.test', port: 6697, tls: true },
    AbortSignal.timeout(8000),
  )
  try {
    await new Promise<void>((resolve, reject) => {
      const fail = () => reject(new HttpError(503, 'Could not confirm the announcement.'))
      socket.on('error', fail)
      socket.once('close', fail)
      let registered = false
      let sent = false
      let echoed = false
      lines(
        socket,
        16_384,
        (line) => {
          const reply = parseIrcLine(line.toString())
          if (!reply) return
          const { prefix, command, params } = reply
          if (command === 'PING') return write(socket, 'PONG :' + params[0] + '\r\n')
          if (command === 'ERROR') throw new Error('Disconnected')
          if (
            sent &&
            command === 'NOTICE' &&
            prefix.startsWith(nick + '!') &&
            params[1] === message
          )
            echoed = true
          if (prefix !== serverName) return
          if (/^[45]\d\d$/.test(command) && command !== '422') throw new Error('IRC error')
          if (command === '001' && params[0] === nick) registered = true
          if (command === '381' && params[0] === nick && registered && !sent) {
            sent = true
            write(socket, `NOTICE ${mask} :${message}\r\nPING :${marker}\r\n`)
          }
          // PONG puts any error from NOTICE before our success response.
          // Ergo silently drops unauthorized notices, but echoes a successful one.
          if (sent && command === 'PONG' && params.at(-1) === marker) {
            if (daemon === 'ergo' && !echoed) return fail()
            resolve()
          }
        },
        fail,
      )
      write(socket, `NICK ${nick}\r\nUSER notice 0 * :Ghostlight announcements\r\n`)
    })
  } finally {
    socket.destroy()
  }
}
