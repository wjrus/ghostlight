import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { containsSecret } from './message-plan.ts'

const setting = 'epic-send-delay'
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

// Only the mounted composer can release a delayed message. Do not dispatch
// a stale send after a reload, target change, long sleep or disconnection.
export function useDelivery(online: () => boolean) {
  const countdown = ref(0)
  let release: ((ok: boolean) => void) | undefined
  function cancel() {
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
  async function beforeSend(lines: string[], command = false) {
    if (!online() || document.hidden || release) return false
    if (
      lines.some(containsSecret) &&
      !window.confirm(
        'This message may contain a credential or private key. Anyone in the chat could see it. Send anyway?',
      )
    )
      return false
    if (command || !sendDelay.value) return true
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
