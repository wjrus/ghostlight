import { shallowRef } from 'vue'
import type { Message } from '../../contract.ts'
import { plainText } from './chat.ts'
import { safeToRecall } from './lounge/helpers.ts'
import { containsSecret } from './message-plan.ts'

interface PendingLine {
  key: number
  through: number
  time: number
  kind: 'message' | 'action'
  text: string
  timer?: ReturnType<typeof setTimeout>
}

// One instance per mounted transcript. Local lines have no message IDs and
// never enter history, read receipts, search, notifications or media previews.
export function pendingSends(target: string) {
  const lines = shallowRef<PendingLine[]>([])
  let key = 0
  let seen = 0

  function remove(line: PendingLine) {
    clearTimeout(line.timer)
    lines.value = lines.value.filter((item) => item !== line)
  }

  function clear() {
    for (const line of lines.value) clearTimeout(line.timer)
    lines.value = []
  }

  function start(input: string, through: number, request: Promise<void>) {
    const action = /^\/me\s+(.+)$/i.exec(input)
    if (target === '*' || (input.trimStart().startsWith('/') && !action)) return false
    const text = plainText(action?.[1] ?? input)
    if (
      !text.trim() ||
      !safeToRecall(text, target) ||
      containsSecret(text) ||
      /[\u0000-\u0008\u000a-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(text)
    )
      return false

    if (!lines.value.length) seen = through
    const line: PendingLine = {
      key: ++key,
      through,
      time: Date.now(),
      kind: action ? 'action' : 'message',
      text,
    }
    lines.value = [...lines.value, line]
    // The HTTP receipt only means queued. EPIC5 may already have displayed
    // the line, or a hook may suppress it entirely. Never replay the input.
    void request.then(
      () => {
        if (lines.value.includes(line)) line.timer = setTimeout(() => remove(line), 5000)
      },
      () => remove(line),
    )
    return true
  }

  // The display stream doesn't carry the HTTP send ID. Consume each new
  // self echo once, oldest matching send first, and keep every real row.
  function reconcile(messages: readonly Message[]) {
    if (!lines.value.length) return
    for (const message of messages) {
      if (message.id <= seen) continue
      seen = message.id
      if (!message.self) continue
      const text = plainText(message.text).trim()
      const line = lines.value.find(
        (item) =>
          message.id > item.through && item.kind === message.kind && item.text.trim() === text,
      )
      if (line) remove(line)
      if (!lines.value.length) break
    }
  }

  return { lines, start, reconcile, clear }
}
