// Adapted from The Lounge. See README.md and /the-lounge-license.txt.
import type { Message } from '../../../contract.ts'

// ASCII upper and lower case letters differ by 32, so case changes preserve color.
export function colorClass(nick: string): string {
  let hash = 0
  for (let i = 0; i < nick.length; i++) hash += nick.charCodeAt(i)
  return 'color-' + (1 + (hash % 32))
}

export function extractInputHistory(messages: Message[], limit: number): string[] {
  return messages
    .filter(
      (m) =>
        m.self &&
        m.kind === 'message' &&
        m.text &&
        !m.text.startsWith('/') &&
        safeToRecall(m.text, m.target),
    )
    .map((m) => m.text)
    .reverse()
    .slice(0, limit)
}

// The EPIC5 command language and aliases can hide arbitrary credentials. Only
// recall a narrow set of known commands and never recall service exchanges.
export function safeToRecall(text: string, target: string) {
  if (/^(?:nickserv|chanserv|authserv|operserv|ns|cs|q|x)(?:@|,|$)/i.test(target)) return false
  if (!text.trimStart().startsWith('/'))
    return !/^\s*(?:identify|pass|oper|authenticate|sasl_auth)\s/i.test(text)
  return (
    /^\/(?:join|query|nick|whois|load)\s+\S+$/i.test(text) ||
    /^\/(?:me|away|part)(?:\s|$)/i.test(text)
  )
}
