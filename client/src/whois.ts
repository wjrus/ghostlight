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
  const secure = /^is using a secure connection( \[[^\]]+\])?$/i.exec(body)
  if (secure) return [{ label: 'Security', value: 'Secure connection' + (secure[1] ?? '') }]
  const certificate = /^has (old )?client certificate fingerprint (\S+)$/i.exec(body)
  if (certificate) return [{ label: certificate[1] ? 'Old cert' : 'Cert', value: certificate[2]! }]
  const modes = /^is using modes (\+[a-z0-9]*)(?: (\+?[a-z0-9]+))?$/i.exec(body)
  if (modes) {
    const fields = [{ label: 'Modes', value: modes[1]! }]
    if (modes[2]) fields.push({ label: 'Snomask', value: modes[2] })
    return fields
  }
  const operator = /^is an (IRC Operator(?: \([^()]+\)(?: \[[^\]]+\])?)?)$/i.exec(body)
  if (operator) return [{ label: 'Operator', value: operator[1]! }]
  const groups = /^is in security-groups: ([\w.-]+(?:, *[\w.-]+)*)$/i.exec(body)
  if (groups) return [{ label: 'Groups', value: groups[1]!.replace(/, */g, ', ') }]
  const account = whoisAccount(line)
  if (account) return [{ label: 'Account', value: account }]
  // UnrealIRCd sends both the hostmask and address in 378. Avoid showing
  // the same IP twice when the mask is just *@address.
  const address = /^is connecting from (\S+) ([a-f0-9.:]+)$/i.exec(body)
  if (address) {
    const fields = []
    if (address[1] !== '*@' + address[2]) fields.push({ label: 'Real host', value: address[1]! })
    fields.push({ label: 'IP', value: address[2]! })
    return fields
  }
  // EPIC5 shows only the host for InspIRCd and Ergo's 338.
  const host = /^is actually using (.+)$/.exec(body)
  if (host) return [{ label: 'Real host', value: host[1]! }]
  const gateway = /^\* \* is connected via the (\S+) WebIRC gateway$/i.exec(body)
  if (gateway) return [{ label: 'Gateway', value: gateway[1]! + ' (WEBIRC)' }]
  // UnrealIRCd can mask either gateway address or send the IP in both slots.
  const webirc =
    /^(\S+) (\*|[a-f0-9.:]+) is connecting via (?:WebIRC gateway (\S+)|a WebIRC gateway)$/i.exec(
      body,
    )
  if (webirc) {
    const fields = [{ label: 'Gateway', value: webirc[3] ? webirc[3] + ' (WEBIRC)' : 'WEBIRC' }]
    const via = new Set([webirc[1]!, webirc[2]!])
    via.delete('*')
    if (via.size) fields.push({ label: 'Via', value: [...via].join(' ') })
    return fields
  }
  const away = /^is away: (.+)$/.exec(body)
  if (away) return [{ label: 'Away', value: away[1]! }]
  return []
}
