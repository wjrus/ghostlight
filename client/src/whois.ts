import { validChannel } from '../../contract.ts'
import { fold } from './chat.ts'

// These are stock EPIC5 display lines, after hooks. Only interpret them inside
// a native WHOIS lookup. Leave unfamiliar formats and script output intact.
const identity = /^\*\*\* (\S+) is ([^\s@]+@\S+) \((.*)\)\s*$/
const end = /^\*\*\* (\S+) End of \/?WHOIS(?: list)?\.?\s*$/i

export function whoisNick(text: string) {
  return identity.exec(text)?.[1]
}

export function whoisEnd(nick: string, text: string) {
  const target = end.exec(text)?.[1]
  return !!target && fold(target) === fold(nick)
}

export function whoisAccount(text: string) {
  return /^\*\*\* \S+ is logged in as ([^\s\u0000-\u001f\u007f\u2028-\u202e\u2066-\u2069]{1,128})\s*$/.exec(
    text,
  )?.[1]
}

export function whoisChannels(text: string) {
  return text.split(/\s+/).map((token) => {
    const channel = token.replace(/^[~&@%+]+(?=#)|^[~@%+]+(?=&)/, '')
    return { token, channel: validChannel(channel) ? channel : undefined }
  })
}

interface WhoisField {
  label: string
  value: string
}

export function whoisFields(nick: string, text: string): WhoisField[] {
  const line = text.trimEnd()
  const channels = /^\*\*\* on channels: (.+)$/.exec(line)
  if (channels) return [{ label: 'Channels', value: channels[1]! }]
  const server = /^\*\*\* on irc via server (.+)$/.exec(line)
  if (server) return [{ label: 'Server', value: server[1]! }]

  const reply = /^\*\*\* (\S+) (.+)$/.exec(line)
  if (!reply || fold(reply[1]!) !== fold(nick)) return []
  const user = identity.exec(line)
  if (user) {
    const fields = [{ label: 'User', value: user[2]! }]
    if (user[3]) fields.push({ label: 'Name', value: user[3] })
    return fields
  }
  const body = reply[2]!
  const idle = /^has been idle (\d+ (?:minutes?|seconds?))(?:, signed on at (.+))?$/.exec(body)
  if (idle) {
    const fields = [{ label: 'Idle', value: idle[1]! }]
    if (idle[2]) fields.push({ label: 'Signed on', value: idle[2] })
    return fields
  }
  if (body === 'is using a secure connection')
    return [{ label: 'Security', value: 'Secure connection' }]
  const account = whoisAccount(line)
  if (account) return [{ label: 'Account', value: account }]
  const host = /^is actually using (.+)$/.exec(body)
  if (host) return [{ label: 'Real host', value: host[1]! }]
  const away = /^is away: (.+)$/.exec(body)
  if (away) return [{ label: 'Away', value: away[1]! }]
  return []
}
