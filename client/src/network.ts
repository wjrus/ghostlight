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

// Keep malformed addresses intact so validation can explain the problem.
// A pasted port must never change TLS or certificate verification.
export function networkAddress(raw: string, port: number) {
  const host = raw.trim().toLowerCase()
  const colon = host.indexOf(':')
  if (colon > 0 && validHost(host.slice(0, colon))) {
    const suffix = host.slice(colon + 1)
    const selected = ircPorts.find((value) => String(value) === suffix)
    if (selected) return { host: host.slice(0, colon), port: selected }
  }
  return { host, port }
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
  const { host, port } = networkAddress(form.host, form.port)
  const nick = form.nick.trim()
  return {
    name: form.name.trim() || defaultNetworkName(host),
    host,
    nick,
    tls: form.tls,
    tlsFingerprint: form.tlsFingerprint ?? '',
    skipCertificateVerification: form.skipCertificateVerification,
    port,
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

export interface NetworkIssue {
  field:
    | 'host'
    | 'port'
    | 'tls'
    | 'nick'
    | 'channels'
    | 'username'
    | 'saslUsername'
    | 'saslPassword'
    | 'serverPassword'
  message: string
}

export function profileIssue(
  input: Pick<NetworkInput, 'nick' | 'channels'>,
): NetworkIssue | undefined {
  if (!validNick(input.nick))
    return {
      field: 'nick',
      message: /\s/.test(input.nick)
        ? 'Choose a nickname without spaces, such as BlueFox or Blue_Fox.'
        : 'Try a nickname like BlueFox. Start with a letter or IRC symbol and use up to 30 characters.',
    }
  if (input.channels.length > 30) return { field: 'channels', message: 'Choose up to 30 channels.' }
  if (!input.channels.every(validChannel))
    return {
      field: 'channels',
      message: 'Use channel names like #music, without colons and up to 100 bytes each.',
    }
  if (new Set(input.channels.map((value) => value.toLowerCase())).size !== input.channels.length)
    return { field: 'channels', message: 'Remove duplicate channels.' }
  return undefined
}

export function networkIssue(input: NetworkInput, previous?: Network): NetworkIssue | undefined {
  if (!validHost(input.host)) {
    const colon = input.host.indexOf(':')
    return {
      field: 'host',
      message:
        colon > 0 && validHost(input.host.slice(0, colon))
          ? 'Unsupported port. Remove the port from the address and choose one from the Port menu.'
          : 'Enter the IRC hostname, such as irc.example.org. Leave out https:// and any path.',
    }
  }
  if (!ircPorts.includes(input.port))
    return { field: 'port', message: 'Choose a supported IRC port.' }
  if (!input.tls && input.tlsFingerprint)
    return { field: 'tls', message: 'Use TLS or remove the trusted certificate.' }
  if (input.skipCertificateVerification && (!input.tls || input.tlsFingerprint))
    return { field: 'tls', message: 'Unverified TLS requires TLS and no trusted certificate.' }
  const issue = profileIssue(input)
  if (issue) return issue
  if (input.serverPassword && /\s/.test(input.serverPassword))
    return { field: 'serverPassword', message: 'Server passwords cannot contain spaces.' }
  if (!/^[A-Za-z0-9_-]{1,30}$/.test(input.username))
    return {
      field: 'username',
      message: 'Your username can contain letters, digits, underscores and hyphens.',
    }
  if (input.saslUsername && !/^[!-~]{1,128}$/.test(input.saslUsername))
    return {
      field: 'saslUsername',
      message: 'Use a SASL account name without spaces or non-ASCII characters.',
    }
  if (
    !input.tls &&
    (input.serverPassword !== '' || input.saslPassword !== '' || input.saslUsername)
  )
    return { field: 'tls', message: 'Use TLS or clear all credentials before saving.' }
  if (previous && (input.serverPassword === undefined || input.saslPassword === undefined)) {
    const field = input.saslPassword === undefined ? 'saslPassword' : 'serverPassword'
    if (previous.host !== input.host || previous.port !== input.port)
      return { field, message: 'Re-enter or clear saved passwords before changing servers.' }
    if (input.skipCertificateVerification && !previous.skipCertificateVerification)
      return {
        field,
        message: 'Re-enter or clear saved passwords before turning off certificate verification.',
      }
  }
  if (Boolean(input.saslUsername) !== (input.saslPassword !== ''))
    return {
      field: input.saslUsername ? 'saslPassword' : 'saslUsername',
      message: 'Enter both the SASL account and password, or clear both.',
    }
  for (const field of ['serverPassword', 'saslPassword'] as const) {
    const password = input[field]
    if (password && new TextEncoder().encode(password).length > 256)
      return { field, message: 'Passwords must fit within 256 UTF-8 bytes.' }
  }
  return undefined
}
