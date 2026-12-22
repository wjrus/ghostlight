import { computed, onScopeDispose, ref } from 'vue'

export function useAppUpdate() {
  const current = document.querySelector<HTMLMetaElement>('meta[name="ghostlight-build"]')?.content
  const latest = ref(current)
  const dismissed = ref<string>()
  const available = computed(() => latest.value !== current && latest.value !== dismissed.value)
  const lifetime = new AbortController()
  let checking = false
  let lastCheck = 0

  async function check() {
    if (document.hidden || checking) return
    checking = true
    lastCheck = Date.now()
    try {
      // The frontend can change while the session service and event stream stay up.
      const response = await fetch('/build.txt', {
        cache: 'no-store',
        credentials: 'omit',
        redirect: 'error',
        signal: AbortSignal.any([lifetime.signal, AbortSignal.timeout(10000)]),
      })
      if (
        response.status !== 200 ||
        response.headers.get('content-type')?.split(';')[0] !== 'text/plain'
      )
        return
      const id = await response.text()
      if (/^[a-f0-9]{64}$/.test(id)) latest.value = id
    } catch {
      // A rollout or a network interruption can briefly leave the frontend unavailable.
    } finally {
      checking = false
    }
  }

  function resume() {
    if (Date.now() - lastCheck >= 5000) void check()
  }

  if (current) {
    void check()
    const timer = window.setInterval(check, 60000)
    window.addEventListener('online', check)
    window.addEventListener('focus', resume)
    document.addEventListener('visibilitychange', resume)
    onScopeDispose(() => {
      lifetime.abort()
      window.clearInterval(timer)
      window.removeEventListener('online', check)
      window.removeEventListener('focus', resume)
      document.removeEventListener('visibilitychange', resume)
    })
  }

  function dismiss() {
    dismissed.value = latest.value
  }
  return { available, dismiss }
}
