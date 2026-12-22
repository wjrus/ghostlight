import { bytesLeft } from './composer.ts'

// Detect likely secrets locally for send warnings and draft recovery.
export function containsSecret(value: string) {
  return (
    /-----BEGIN (?:[A-Z0-9 -]+ )?PRIVATE KEY-----/i.test(value) ||
    /(?:^|[\s"'?&])(?:password|passwd|secret|(?:api|private)[_-]?key|(?:access[_-]?)?token|authorization|cookie)["']?\s*[:=]\s*\S/im.test(
      value,
    ) ||
    /\b(?:gh[pousr]_|github_pat_|sk-(?:proj-)?|xox[baprs]-)[A-Za-z0-9_-]{16,}/.test(value) ||
    /(?:^|\s)(?:https?|ircs?):\/\/[^\s/]+:[^\s/]+@/i.test(value) ||
    /(?:^|\s)(?:\/(?:identify|oper|pass|authenticate|sasl_auth)|bearer|identify|sasl_auth)\s+\S+/im.test(
      value,
    ) ||
    /^(?:PASS|OPER|AUTHENTICATE)\s+\S+/m.test(value)
  )
}

export function messagePlan(target: string, value: string) {
  const parts: string[] = []
  const maximum = bytesLeft(target, '')
  const encoder = new TextEncoder()
  if (value.length > 131072 || /[\ud800-\udfff]/u.test(value) || /[\0\x01]/.test(value))
    return { parts, issue: 'Use valid text without null or CTCP control characters.' }
  // Recheck the start of EVERY fragment. A pasted slash or a split at the
  // wrong byte must never turn untrusted clipboard text into EPIC5 commands.
  function push(part: string) {
    if (!part.trim()) return true
    if (part.trimStart().startsWith('/') || parts.length >= 12) return false
    parts.push(part)
    return true
  }
  const issue = 'Use a paste for more than 12 lines or text starting with a slash.'
  for (const line of value.replace(/\r\n?/g, '\n').split('\n')) {
    if (!line.trim()) continue
    if (encoder.encode(line).length <= maximum) {
      if (!push(line)) return { parts: [], issue }
      continue
    }
    let fragment = ''
    let size = 0
    // Keep joined emoji, combining marks and surrogate pairs together.
    const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    for (const { segment } of segmenter.segment(line)) {
      const bytes = encoder.encode(segment).length
      if (bytes > maximum)
        return { parts: [], issue: 'One character exceeds the IRC line limit. Use a paste.' }
      if (size + bytes > maximum) {
        if (!push(fragment)) return { parts: [], issue }
        fragment = ''
        size = 0
      }
      fragment += segment
      size += bytes
    }
    if (!push(fragment)) return { parts: [], issue }
  }
  return { parts, issue: parts.length ? '' : 'Enter a message first.' }
}
