// Keep the browser API and preview helpers out of the IRC and engine images.
import type { ServerIdentity } from './contract.ts'

export const ircPorts = [
  6697, 6660, 6661, 6662, 6663, 6664, 6665, 6666, 6667, 6668, 6669, 6698, 6699, 7000, 7001, 7070,
  9999, 443,
]

export function validNick(value: string): boolean {
  // EPIC5's check_nickname accepts the ASCII range 'A' through '}'.
  return /^[A-}][A-}0-9-]{0,29}$/.test(value)
}

export function validChannel(value: string): boolean {
  return /^[#&][^\s,:\x00-\x1f\x7f]+$/u.test(value) && new TextEncoder().encode(value).length <= 100
}

export function stageRoom(target: string) {
  return /^#[a-zA-Z0-9_.-]{1,49}$/.test(target)
}

// Plain text everywhere except the MOTD, where IRC formatting is intentional.
const unsafeText = /[\ud800-\udfff\x7f-\x9f\u2028\u2029\u202a-\u202e\u2066-\u2069]/u
const byteLength = (value: string) => new TextEncoder().encode(value).length

export function identityError({ networkName, channel, welcome, motd }: ServerIdentity): string {
  if (!/^[a-zA-Z][a-zA-Z0-9_.-]{0,31}$/.test(networkName))
    return 'Start the network name with a letter. Use up to 32 letters, digits, periods, underscores or hyphens.'
  if (!stageRoom(channel))
    return 'Start the channel with # followed by 1–49 letters, digits, periods, underscores or hyphens.'
  if (unsafeText.test(welcome) || /[\x00-\x1f]/.test(welcome) || Array.from(welcome).length > 240)
    return 'Enter a single welcome line of up to 240 characters.'
  if (unsafeText.test(motd) || /[\x00\x01\x05-\x09\x0b-\x0e\x10\x12-\x15\x17-\x1c]/.test(motd))
    return 'Use plain text, IRC formatting and line breaks in the MOTD.'
  const lines = motd.split('\n')
  if (lines.length > 16 || lines.some((line) => byteLength(line) > 300))
    return 'Use up to 16 lines of 300 bytes each in the MOTD.'
  return ''
}

export function announcementError(message: string): string {
  if (
    !message.trim() ||
    unsafeText.test(message) ||
    /[\x00-\x1f]/.test(message) ||
    byteLength(message) > 300
  )
    return 'Enter one plain-text announcement of up to 300 bytes.'
  return ''
}

export function validScriptName(value: string): boolean {
  return /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}$/.test(value)
}

export function validHost(value: string): boolean {
  return (
    value.length <= 253 &&
    /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/i.test(value)
  )
}
