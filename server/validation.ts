import type { NetworkInput } from '../contract.ts'
import { ircPorts, validChannel, validHost, validNick, validScriptName } from '../irc-rules.ts'

export class HttpError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export function check(condition: unknown, message: string, status = 400): asserts condition {
  if (!condition) throw new HttpError(status, message)
}

export function object(value: unknown): Record<string, unknown> {
  check(
    typeof value === 'object' && value !== null && !Array.isArray(value),
    'Expected a JSON object.',
  )
  return value as Record<string, unknown>
}

export function string(value: unknown, field: string, max = 256, min = 1): string {
  check(
    typeof value === 'string' &&
      value.length >= min &&
      value.length <= max &&
      value.isWellFormed() &&
      !/[\x00-\x1f\x7f]/.test(value),
    `Invalid ${field}.`,
  )
  return value
}

function bool(value: unknown, field: string): boolean {
  check(typeof value === 'boolean', `Invalid ${field}.`)
  return value
}

export function integer(value: unknown, min = 0): number {
  check(typeof value === 'number' && Number.isSafeInteger(value) && value >= min, 'Invalid number.')
  return value
}

export function targetName(value: unknown): string {
  const target = string(value, 'chat', 100)
  check(target === '*' || validNick(target) || validChannel(target), 'Invalid chat name.')
  return target
}

export function inputText(target: string, value: unknown): string {
  check(
    typeof value === 'string' && value.trim() && value.isWellFormed() && !/[\0\r\n]/.test(value),
    'Enter one line at a time.',
  )
  check(
    Buffer.byteLength(value) <= 4000 && Buffer.byteLength(target + '\t' + value) <= 4094,
    'EPIC5 input is too long.',
  )
  const action = /^\/me\s(.*)$/i.exec(value)
  if (!value.startsWith('/') || action) {
    check(target !== '*', 'Select a channel or conversation to send a message.')
    const max = (action ? 491 : 500) - Buffer.byteLength(target)
    check(
      Buffer.byteLength(action ? action[1] : value) <= max,
      `Message exceeds the IRC limit of ${max} bytes for this chat.`,
    )
  }
  return value
}

function credential(value: unknown, prior?: string): string {
  if (value === undefined) return prior ?? ''
  const secret = string(value, 'IRC password', 256, 0)
  check(Buffer.byteLength(secret) <= 256, 'IRC passwords cannot exceed 256 bytes.')
  return secret
}

export function serverAddress(body: Record<string, unknown>) {
  const host = string(body.host, 'server address', 253).trim().toLowerCase()
  check(validHost(host), 'Enter a public IRC server hostname.')
  const port = integer(body.port)
  check(ircPorts.includes(port), 'Choose an allowed IRC port.')
  return { host, port }
}

export function networkInput(body: Record<string, unknown>, prior?: NetworkInput): NetworkInput {
  const name = string(body.name, 'network name', 48).trim()
  check(name, 'Enter a network name.')
  const { host, port } = serverAddress(body)
  const tls = bool(body.tls, 'TLS setting')
  const skipCertificateVerification =
    body.skipCertificateVerification === undefined
      ? false
      : bool(body.skipCertificateVerification, 'certificate verification setting')
  check(tls || !skipCertificateVerification, 'Enable TLS to change certificate verification.')
  const nick = string(body.nick, 'nickname', 30)
  check(validNick(nick), 'Enter a valid IRC nickname.')
  const username = string(body.username, 'username', 30)
  check(/^[A-Za-z0-9_-]+$/.test(username), 'Enter a valid IRC username.')
  const realname = string(body.realname, 'real name', 80).trim()
  check(realname, 'Enter a real name.')
  const autoConnect = bool(body.autoConnect, 'automatic connection setting')
  const channels = body.channels
  check(
    Array.isArray(channels) &&
      channels.length <= 30 &&
      channels.every(
        (channel) => typeof channel === 'string' && channel.isWellFormed() && validChannel(channel),
      ),
    'Enter up to 30 valid channels starting with # or &.',
  )
  check(
    new Set(channels.map((channel) => channel.toLowerCase())).size === channels.length,
    'Remove duplicate channels.',
  )
  const saslUsername = string(body.saslUsername, 'SASL account', 128, 0)
  check(/^[!-~]*$/.test(saslUsername), 'Use printable ASCII without spaces for the SASL account.')
  // Require an explicit decision before sending saved secrets to a different
  // destination or a server whose identity will no longer be checked.
  if (
    prior &&
    ((prior.serverPassword && body.serverPassword === undefined) ||
      (prior.saslPassword && body.saslPassword === undefined))
  ) {
    check(
      host === prior.host && port === prior.port,
      'Re-enter or clear saved passwords when changing servers.',
    )
    check(
      !skipCertificateVerification || prior.skipCertificateVerification,
      'Re-enter or clear saved passwords before turning off certificate verification.',
    )
  }
  const serverPassword = credential(body.serverPassword, prior?.serverPassword)
  const saslPassword = credential(body.saslPassword, prior?.saslPassword)
  check(!serverPassword || !/\s/.test(serverPassword), 'Server passwords cannot contain spaces.')
  check(
    Boolean(saslUsername) === Boolean(saslPassword),
    'Provide both the SASL account and password.',
  )
  check(tls || !(serverPassword || saslPassword), 'Enable TLS to use IRC credentials.')
  return {
    name,
    host,
    port,
    tls,
    skipCertificateVerification,
    nick,
    username,
    realname,
    channels,
    autoConnect,
    serverPassword,
    saslUsername,
    saslPassword,
  }
}

export function scriptName(value: unknown): string {
  const name = string(value, 'script name', 64)
  check(
    validScriptName(name),
    'Use letters, numbers, dots, underscores or hyphens in the script name.',
  )
  return name
}

export function scriptInput(body: Record<string, unknown>) {
  const name = scriptName(body.name)
  const autoload = bool(body.autoload, 'autoload option')
  const content = body.content
  check(
    typeof content === 'string' &&
      content.isWellFormed() &&
      !content.includes('\0') &&
      Buffer.byteLength(content) <= 128 * 1024,
    'Scripts must be UTF-8 text up to 128 KiB.',
  )
  const updatedAt = body.updatedAt === undefined ? undefined : integer(body.updatedAt)
  return { name, autoload, content: content.replaceAll(/\r\n?/g, '\n'), updatedAt }
}
