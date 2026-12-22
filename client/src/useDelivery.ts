import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { containsSecret } from './message-plan.ts'
import { useConfirm } from './useConfirm.ts'

const setting = 'ghostlight-send-delay'
function delay() {
  try {
    const stored = Number(localStorage.getItem(setting))
    if ([3, 5, 10].includes(stored)) return stored
  } catch {
    // Sending works when device settings are disabled.
  }
  return 0
}
export const sendDelay = ref(delay())
watch(sendDelay, (value) => {
  try {
    localStorage.setItem(setting, String(value))
  } catch {
    // Apply for this page only.
  }
})

interface SendOptions {
  command?: boolean
  pastedCommand?: boolean
  saveToHistory?: boolean
  onApproved?: () => void
}

// Only the mounted composer can release a pending message. Do not dispatch
// a stale send after a reload, target change, long sleep or disconnection.
export function useDelivery(online: () => boolean) {
  const ask = useConfirm()
  const countdown = ref(0)
  let release: ((ok: boolean) => void) | undefined
  function cancel() {
    ask.cancel()
    release?.(false)
  }
  function visibility() {
    if (document.hidden) cancel()
  }
  onMounted(() => {
    window.addEventListener('pagehide', cancel)
    document.addEventListener('visibilitychange', visibility)
  })
  onBeforeUnmount(() => {
    cancel()
    window.removeEventListener('pagehide', cancel)
    document.removeEventListener('visibilitychange', visibility)
  })
  watch(
    online,
    (enabled) => {
      if (!enabled) cancel()
    },
    { flush: 'sync' },
  )
  async function beforeSend(lines: string[], options: SendOptions = {}) {
    if (!online() || document.hidden || release) return false
    if (
      options.saveToHistory &&
      !(await ask({
        title: 'Sensitive mode ended',
        message: 'Sending this draft will save it to chat history.',
        action: 'Send and save',
        danger: true,
      }))
    )
      return false
    if (
      options.pastedCommand &&
      !(await ask({
        title: 'Run pasted command?',
        message: 'This EPIC5 command may affect your connection or send a message.',
        action: 'Run command',
        danger: true,
      }))
    )
      return false
    if (
      lines.some(containsSecret) &&
      !(await ask({
        title: 'Possible credential',
        message:
          'This message may contain a credential or private key. Anyone in the chat could see it.',
        action: 'Send anyway',
        danger: true,
      }))
    )
      return false
    if (!online() || document.hidden) return false
    options.onApproved?.()
    if (options.command || !sendDelay.value) return true
    countdown.value = sendDelay.value
    const end = Date.now() + countdown.value * 1000
    return new Promise<boolean>((resolve) => {
      const timer = setInterval(() => {
        const remaining = end - Date.now()
        countdown.value = Math.max(0, Math.ceil(remaining / 1000))
        if (remaining <= 0) release?.(remaining > -1000 && online() && !document.hidden)
      }, 200)
      release = (ok) => {
        clearInterval(timer)
        countdown.value = 0
        release = undefined
        resolve(ok)
      }
    })
  }
  return { countdown, cancel, beforeSend }
}
