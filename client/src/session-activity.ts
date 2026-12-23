import { watch, type Ref } from 'vue'
import type { Session } from '../../contract.ts'
import { get, post } from './api.ts'

// Report only actual foreground interaction. Incoming chat, stream heartbeats,
// reloading and visibility changes never extend a session.
export function useActivity(session: Ref<Session | undefined>, expired: () => void) {
  watch(session, (current, _previous, onCleanup) => {
    if (!current?.authenticated) return
    const identity = current.stage?.identity
    let deadline = 0,
      nextReport = 0,
      revision = 0
    let checkTimer: number | undefined, trailing: number | undefined
    let live = true
    const events = ['keydown', 'pointerdown', 'wheel', 'touchstart', 'beforeinput']

    function schedule(value: Session) {
      window.clearTimeout(checkTimer)
      deadline = value.idle ? Date.now() + value.idle.remainingMs : 0
      if (value.idle) {
        nextReport = Math.min(nextReport, Date.now() + 10000)
        checkTimer = window.setTimeout(verifyDeadline, value.idle.remainingMs + 1)
      } else {
        window.clearTimeout(trailing)
        trailing = undefined
      }
      document.documentElement.classList.remove('ghostlight-idle')
    }

    async function refresh(input = false) {
      const id = ++revision
      const value = await (input ? post('activity') : get('session')).catch(() => undefined)
      if (!live || revision !== id) return
      if (!value) {
        // Fail closed if an offline browser cannot check a reached deadline.
        if (deadline && Date.now() >= deadline) expired()
        return
      }
      if (
        !value.authenticated ||
        value.stage?.identity !== identity ||
        value.idle?.remainingMs === 0
      )
        return expired()
      if (value.stage && session.value?.stage) session.value.stage = value.stage
      schedule(value)
    }

    function verifyDeadline() {
      if (!deadline) return
      if (Date.now() < deadline) {
        window.clearTimeout(checkTimer)
        checkTimer = window.setTimeout(verifyDeadline, deadline - Date.now() + 1)
        return
      }
      // Another tab may still be using this session. Hide even an open modal
      // until the server confirms that access remains valid.
      document.documentElement.classList.add('ghostlight-idle')
      void refresh()
    }

    function report() {
      trailing = undefined
      if (deadline && Date.now() >= deadline) return verifyDeadline()
      nextReport = Date.now() + (deadline ? 10000 : 120000)
      void refresh(true)
    }

    function activity(event: Event) {
      if (!event.isTrusted || document.visibilityState !== 'visible') return
      if (Date.now() >= nextReport) {
        window.clearTimeout(trailing)
        report()
      } else if (deadline) trailing ??= window.setTimeout(report, nextReport - Date.now())
    }

    const changed = () => void refresh()
    function visible() {
      if (current?.stage?.account && !document.hidden && (!deadline || Date.now() < deadline))
        void refresh()
      else verifyDeadline()
    }
    schedule(current)
    for (const type of events)
      window.addEventListener(type, activity, { capture: true, passive: true })
    window.addEventListener('ghostlight-security', changed)
    window.addEventListener('pageshow', verifyDeadline)
    document.addEventListener('visibilitychange', visible)
    onCleanup(() => {
      live = false
      for (const type of events) window.removeEventListener(type, activity, true)
      window.removeEventListener('ghostlight-security', changed)
      window.removeEventListener('pageshow', verifyDeadline)
      document.removeEventListener('visibilitychange', visible)
      window.clearTimeout(checkTimer)
      window.clearTimeout(trailing)
      document.documentElement.classList.remove('ghostlight-idle')
    })
  })
}
