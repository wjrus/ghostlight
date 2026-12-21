import { connect, isIPv4, type Socket } from 'node:net'

// Optional private notification to a host responder. It can signal readiness
// but cannot choose the IRC endpoint, username, timeout or registration result.
export class IdentWindow {
  #socket?: Socket
  #ready = false

  async start(path: string) {
    const socket = connect(path)
    this.#socket = socket
    socket.on('error', () => socket.destroy())
    socket.setTimeout(60000, () => socket.destroy())
    await new Promise<void>((resolve) => {
      let greeting = ''
      const timeout = setTimeout(() => socket.destroy(), 750)
      const done = () => {
        clearTimeout(timeout)
        resolve()
      }
      socket.once('close', done)
      socket.on('data', (data) => {
        greeting += data.toString('latin1')
        if (!'READY\n'.startsWith(greeting)) return void socket.destroy()
        if (greeting === 'READY\n') {
          this.#ready = true
          done()
        }
      })
    })
  }

  connected(connection: Socket, username: string) {
    const control = this.#socket
    if (!this.#ready || !control?.writable) return
    const { localAddress, localPort, remoteAddress, remotePort } = connection
    if (
      !localAddress ||
      !remoteAddress ||
      !isIPv4(localAddress) ||
      !isIPv4(remoteAddress) ||
      !localPort ||
      !remotePort ||
      !/^[A-Za-z0-9_-]{1,30}$/.test(username)
    )
      return this.close()
    control.write([localAddress, localPort, remoteAddress, remotePort, username].join(' ') + '\n')
  }

  close() {
    this.#socket?.destroy()
    this.#socket = undefined
    this.#ready = false
  }
}
