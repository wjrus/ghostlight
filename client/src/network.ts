import {
  ircPorts,
  validChannel,
  validHost,
  validNick,
  type Network,
  type NetworkInput,
} from '../../contract.ts'
import { channelList } from './chat.ts'

export interface NetworkDraft extends Omit<NetworkInput, 'channels'> {
  channels: string
  skipCertificateVerification: boolean
  serverPassword: string
  saslPassword: string
  clearSasl: boolean
  clearPassword: boolean
}

export function defaultNetworkName(host: string) {
  return host.trim().toLowerCase().slice(0, 48)
}

export function networkDraft(network?: Network): NetworkDraft {
  return {
    name: network && network.name !== defaultNetworkName(network.host) ? network.name : '',
    host: network?.host ?? '',
    port: network?.port ?? 6697,
    tls: network?.tls ?? true,
    tlsFingerprint: network?.tlsFingerprint ?? '',
    skipCertificateVerification: network?.skipCertificateVerification ?? false,
    nick: network?.nick ?? '',
    username: network?.username ?? '',
    realname: network?.realname ?? '',
    channels: network?.channels.join(', ') ?? '',
    autoConnect: network?.autoConnect ?? true,
    saslUsername: network?.saslUsername ?? '',
    saslPassword: '',
    serverPassword: '',
    clearSasl: false,
    clearPassword: false,
  }
}

export function networkInput(form: NetworkDraft, previous?: Network): NetworkInput {
  const host = form.host.trim().toLowerCase()
  const nick = form.nick.trim()
  return {
    name: form.name.trim() || defaultNetworkName(host),
    host,
    nick,
    tls: form.tls,
    tlsFingerprint: form.tlsFingerprint ?? '',
    skipCertificateVerification: form.skipCertificateVerification,
    port: form.port,
    username: form.username.trim() || nick.replace(/[^A-Za-z0-9_-]/g, '_'),
    realname: form.realname.trim() || nick,
    autoConnect: form.autoConnect,
    channels: channelList(form.channels),
    saslUsername: form.clearSasl ? '' : form.saslUsername.trim(),
    saslPassword: form.clearSasl
      ? ''
      : form.saslPassword || (previous?.hasSaslPassword ? undefined : ''),
    serverPassword: form.clearPassword
      ? ''
      : form.serverPassword || (previous?.hasServerPassword ? undefined : ''),
  }
}

// Compare against the snapshot the user actually edited. Live updates may
// have already changed the channel list, secrets, nick, or certificate.
export function networkBaseline(network?: Network) {
  return {
    id: network?.id,
    previousNick: network?.nick,
    previousName: network?.name,
    previousChannels: network?.channels.slice(),
    previousConnectionRevision: network?.connectionRevision,
    previousFingerprint: network?.tlsFingerprint ?? '',
    previousSkipCertificateVerification: network?.skipCertificateVerification ?? false,
  }
}

// Compare the normalized form with its opening values, never the live network.
// A JOIN in another tab must not turn a rename into a stale channel list update.
export function networkEdit(original: NetworkInput, input: NetworkInput) {
  if (input.autoConnect !== original.autoConnect)
    return input.autoConnect ? 'connect' : 'disconnect'
  let key: keyof NetworkInput
  for (key in input) {
    if (key !== 'name' && key !== 'channels' && input[key] !== original[key]) return 'connection'
  }
  if (
    original.channels.length !== input.channels.length ||
    input.channels.some((channel, i) => channel !== original.channels[i])
  )
    return 'channels'
  return 'rename'
}

export function profileIssue(input: Pick<NetworkInput, 'nick' | 'channels'>): string | undefined {
  if (!validNick(input.nick))
    return 'Choose a nickname of up to 30 characters, starting with a letter or IRC symbol.'
  if (input.channels.length > 30 || !input.channels.every(validChannel))
    return 'Enter up to 30 valid channel names, separated by commas or spaces.'
  if (new Set(input.channels.map((value) => value.toLowerCase())).size !== input.channels.length)
    return 'Remove duplicate channels.'
  return undefined
}

export function networkIssue(input: NetworkInput, previous?: Network): string | undefined {
  if (!validHost(input.host)) return 'Enter an IRC server hostname such as irc.example.org.'
  if (!ircPorts.includes(input.port)) return 'Choose a supported IRC port.'
  if (!input.tls && input.tlsFingerprint) return 'Use TLS or remove the trusted certificate.'
  if (input.skipCertificateVerification && (!input.tls || input.tlsFingerprint))
    return 'Unverified TLS requires TLS and no trusted certificate.'
  const issue = profileIssue(input)
  if (issue) return issue
  if (input.serverPassword && /\s/.test(input.serverPassword))
    return 'Server passwords cannot contain spaces.'
  if (!/^[A-Za-z0-9_-]{1,30}$/.test(input.username))
    return 'Your username can contain letters, digits, underscores and hyphens.'
  if (input.saslUsername && !/^[!-~]{1,128}$/.test(input.saslUsername))
    return 'Use a SASL account name without spaces or non-ASCII characters.'
  if (
    !input.tls &&
    (input.serverPassword !== '' || input.saslPassword !== '' || input.saslUsername)
  )
    return 'Use TLS or clear all credentials before saving.'
  if (previous && (input.serverPassword === undefined || input.saslPassword === undefined)) {
    if (previous.host !== input.host || previous.port !== input.port)
      return 'Re-enter or clear saved passwords before changing servers.'
    if (input.skipCertificateVerification && !previous.skipCertificateVerification)
      return 'Re-enter or clear saved passwords before turning off certificate verification.'
  }
  if (Boolean(input.saslUsername) !== (input.saslPassword !== ''))
    return 'Enter both the SASL account and password, or clear both.'
  if (
    [input.serverPassword, input.saslPassword].some(
      (value) => value && new TextEncoder().encode(value).length > 256,
    )
  )
    return 'Passwords must fit within 256 UTF-8 bytes.'
  return undefined
}
