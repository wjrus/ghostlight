import {
  inject,
  onBeforeUnmount,
  onMounted,
  provide,
  ref,
  watch,
  type InjectionKey,
  type Ref,
} from 'vue'
import type { Network, NicknamePreferences } from '../../contract.ts'
import { ApiError, errorText, post } from './api.ts'
import { sendInput } from './send-input.ts'
import {
  advance,
  begin,
  browserPresence,
  delays,
  issue,
  server,
  type Progress,
} from './presence.ts'
import { useStage } from './useStage.ts'

const token: InjectionKey<ReturnType<typeof usePresence>> = Symbol('presence')
export const usePresenceControls = () => inject(token)!
const actions = ['pointerdown', 'keydown', 'touchstart', 'wheel', 'beforeinput']
const manual = 'ghostlight-manual-presence'

// The IRC service handles manual nickname changes. Only away automation
// needs a browser event, without command arguments or conversation text.
export function manualPresence(id: string, text: string) {
  if (/^\/{1,2}away(?:\s|$)/i.test(text))
    window.dispatchEvent(new CustomEvent(manual, { detail: { id } }))
}

function encode(network: Network, minutes: number, status: Progress, legacy?: NicknamePreferences) {
  return JSON.stringify({ server: server(network), minutes, status, ...legacy })
}
export function usePresence(networks: Ref<Network[]>, connected: Ref<boolean>, identity?: string) {
  const hosted = useStage()
  const prefix = 'ghostlight-presence-v1:' + (identity ? identity + ':' : '')
  const activityKey = prefix + 'active'
  const stateKey = (id: string) => prefix + 'state:' + id
  function read(network: Network) {
    return browserPresence(network, localStorage.getItem(stateKey(network.id)), !!hosted.value)
  }
  function lastActive() {
    const stamp = Number(localStorage.getItem(activityKey))
    return Number.isSafeInteger(stamp) && stamp > 0 && stamp <= Date.now() ? stamp : 0
  }

  const awayMinutes = ref<Record<string, number>>({})
  const status = ref<Record<string, Progress>>({})
  const legacy = ref<Record<string, NicknamePreferences | undefined>>({})
  const importErrors = ref<Record<string, string>>({})
  const importing = new Set<string>()
  const storageError = ref('')
  const supported = !!navigator.locks
  let timer: number | undefined
  let wake: number | undefined
  let stopped = false
  let recorded = 0
  let idle = false
  const pending = new Set<string>()
  const deferred = new Map<string, number>()

  async function saveNicknames(network: Network, nicknames: NicknamePreferences) {
    if (hosted.value || stopped || !connected.value || !network.connectionRevision)
      return 'Wait for the browser to reconnect.'
    const problem = issue(nicknames)
    if (problem) return problem
    try {
      await post('nicknames', {
        networkId: network.id,
        previousConnectionRevision: network.connectionRevision,
        previous: network.nicknames,
        nicknames,
      })
      return ''
    } catch (error) {
      return errorText(error)
    }
  }

  async function migrate(network: Network, nicknames: NicknamePreferences) {
    const id = network.id
    if (importing.has(id)) return
    importing.add(id)
    const error = await saveNicknames(network, nicknames)
    importing.delete(id)
    if (legacy.value[id]) importErrors.value[id] = error
  }

  function failed() {
    storageError.value = 'Browser storage is unavailable. Automatic away is paused.'
    idle = false
  }
  function refresh() {
    try {
      const list = networks.value.map((network) => ({ network, ...read(network) }))
      awayMinutes.value = Object.fromEntries(
        list.map(({ network, minutes }) => [network.id, minutes]),
      )
      status.value = Object.fromEntries(list.map(({ network, status }) => [network.id, status]))
      legacy.value = Object.fromEntries(list.map(({ network, legacy }) => [network.id, legacy]))
      idle = list.some((item) => item.minutes > 0)
      for (const item of list) {
        const { network, minutes, status, migrated, stale, legacy } = item
        if (!legacy) delete importErrors.value[network.id]
        // Keep the old choices until a server snapshot confirms a list.
        // Another device's save or a manual /nick can win the race.
        if (migrated && !stale) {
          if (minutes) localStorage.setItem(stateKey(network.id), encode(network, minutes, status))
          else localStorage.removeItem(stateKey(network.id))
        }
        if (legacy && connected.value) void migrate(network, legacy)
      }
    } catch {
      failed()
    }
  }

  function saveAway(network: Network, minutes: number) {
    if (!delays.includes(minutes) || (!supported && minutes)) return false
    try {
      const { minutes: prior, legacy } = read(network)
      if (minutes && !prior) localStorage.setItem(activityKey, String(Date.now()))
      if (minutes || legacy)
        localStorage.setItem(stateKey(network.id), encode(network, minutes, begin(network), legacy))
      else localStorage.removeItem(stateKey(network.id))
      storageError.value = ''
      refresh()
      if (!idle) localStorage.removeItem(activityKey)
      evaluate()
      return true
    } catch {
      failed()
      return false
    }
  }

  function pause(event: Event) {
    const { id } = (event as CustomEvent).detail
    const network = networks.value.find((item) => item.id === id)
    if (!network) return
    try {
      if (read(network).minutes) saveAway(network, 0)
    } catch {
      failed()
    }
  }

  function activity(event: Event) {
    if (!idle || !event.isTrusted || document.visibilityState !== 'visible' || !document.hasFocus())
      return
    const now = Date.now()
    if (now - recorded < 5000) return
    try {
      recorded = now
      localStorage.setItem(activityKey, String(now))
      // Let a manual action from the same interaction turn automation
      // off before we consider returning from an automatic away.
      clearTimeout(wake)
      wake = window.setTimeout(evaluate, 500)
    } catch {
      failed()
    }
  }

  function ready() {
    return (
      !stopped &&
      connected.value &&
      supported &&
      !storageError.value &&
      !document.documentElement.classList.contains('ghostlight-idle')
    )
  }
  async function tick(id: string) {
    if (pending.has(id) || (deferred.get(id) ?? 0) > Date.now()) return
    pending.add(id)
    try {
      await navigator.locks.request(stateKey(id), { ifAvailable: true }, async (lock) => {
        if (!lock || !ready()) return
        // Re-read under the cross-tab lock. A stale snapshot cannot claim
        // an attempt or clear away for another IRC connection.
        const network = networks.value.find((row) => row.id === id)
        if (!network || network.status !== 'online' || !network.connectedAt) return
        const { minutes, status: next, raw, stale, legacy } = read(network)
        if (stale || !minutes) return
        const action = advance(network, minutes, next, lastActive(), Date.now())
        const updated = encode(network, minutes, next, legacy)
        if (updated !== raw) {
          localStorage.setItem(stateKey(id), updated)
          status.value[id] = next
        }
        if (!action) return
        try {
          await sendInput({ networkId: id, target: '*' }, action, false, {
            connectedAt: network.connectedAt,
            automatic: minutes,
          })
        } catch (error) {
          if (
            error instanceof ApiError &&
            error.status === 423 &&
            raw &&
            localStorage.getItem(stateKey(id)) === updated
          ) {
            // An active device vetoed this attempt before it reached EPIC5.
            localStorage.setItem(stateKey(id), raw)
            deferred.set(id, Date.now() + 60000)
            refresh()
            return
          }
          if (localStorage.getItem(stateKey(id)) !== updated) return
          next.away = 'paused'
          localStorage.setItem(stateKey(id), encode(network, minutes, next, legacy))
          status.value[id] = next
        }
      })
    } catch {
      failed()
    } finally {
      pending.delete(id)
    }
  }
  function evaluate() {
    if (!ready()) return
    for (const [id, minutes] of Object.entries(awayMinutes.value)) if (minutes) void tick(id)
  }
  function changed(event: StorageEvent) {
    if (event.key && !event.key.startsWith(prefix)) return
    if (event.key !== activityKey) refresh()
    evaluate()
  }
  watch(
    [
      connected,
      () =>
        JSON.stringify(
          networks.value.map((item) => [
            item.id,
            server(item),
            item.connectionRevision,
            item.connectedAt,
            item.nicknames,
          ]),
        ),
    ],
    () => {
      refresh()
      evaluate()
    },
    { immediate: true },
  )
  onMounted(() => {
    for (const type of actions)
      window.addEventListener(type, activity, { capture: true, passive: true })
    window.addEventListener(manual, pause)
    window.addEventListener('storage', changed)
    timer = window.setInterval(evaluate, 10000)
  })
  onBeforeUnmount(() => {
    stopped = true
    for (const type of actions) window.removeEventListener(type, activity, true)
    window.removeEventListener(manual, pause)
    window.removeEventListener('storage', changed)
    clearInterval(timer)
    clearTimeout(wake)
  })
  async function direct(network: Network, command: string) {
    if (!connected.value) return 'Wait for the browser to reconnect.'
    manualPresence(network.id, command)
    try {
      await sendInput({ networkId: network.id, target: '*' }, command, false, {
        connectedAt: network.connectedAt,
      })
      return ''
    } catch (error) {
      return errorText(error)
    }
  }
  const controller = {
    awayMinutes,
    status,
    legacy,
    importErrors,
    storageError,
    supported,
    saveNicknames,
    saveAway,
    direct,
  }
  provide(token, controller)
  return controller
}
