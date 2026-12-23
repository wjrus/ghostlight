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
import type { Network } from '../../contract.ts'
import { ApiError, errorText } from './api.ts'
import { sendInput } from './send-input.ts'
import {
  advance,
  begin,
  defaults,
  issue,
  storedProgress,
  type Choices,
  type Progress,
} from './presence.ts'

const token: InjectionKey<ReturnType<typeof usePresence>> = Symbol('presence')
export const usePresenceControls = () => inject(token)!
const server = (network: Network) => [network.host, network.port, network.tls].join(':')
const actions = ['pointerdown', 'keydown', 'touchstart', 'wheel', 'beforeinput']
const manual = 'ghostlight-manual-presence'

// Called only for commands the owner entered, never generated actions.
// The event carries neither command arguments nor conversation text.
export function manualPresence(id: string, text: string) {
  const command = /^\/{1,2}(nick|away)(?:\s|$)/i.exec(text)?.[1]
  if (command)
    window.dispatchEvent(new CustomEvent(manual, { detail: { id, kind: command.toLowerCase() } }))
}

function encode(network: Network, value: Choices, status: Progress) {
  return JSON.stringify({ ...value, server: server(network), status })
}
export function usePresence(networks: Ref<Network[]>, connected: Ref<boolean>, identity?: string) {
  const prefix = 'ghostlight-presence-v1:' + (identity ? identity + ':' : '')
  const activityKey = prefix + 'active'
  const stateKey = (id: string) => prefix + 'state:' + id
  function read(network: Network) {
    const raw = localStorage.getItem(stateKey(network.id))
    const item = JSON.parse(raw ?? 'null')
    const valid = !!item && item.server === server(network) && !issue(item)
    const choices: Choices = valid
      ? { nicks: item.nicks, recover: item.recover, minutes: item.minutes }
      : defaults
    const status = storedProgress(network, valid ? item.status : null)
    const stale = valid && item.status?.connection > Number(network.connectedAt ?? 0)
    return { raw, choices, status, stale }
  }
  function lastActive() {
    const stamp = Number(localStorage.getItem(activityKey))
    return Number.isSafeInteger(stamp) && stamp > 0 && stamp <= Date.now() ? stamp : 0
  }

  const options = ref<Record<string, Choices>>({})
  const status = ref<Record<string, Progress>>({})
  const storageError = ref('')
  const supported = !!navigator.locks
  let timer: number | undefined
  let wake: number | undefined
  let stopped = false
  let recorded = 0
  let idle = false
  const pending = new Set<string>()
  const deferred = new Map<string, number>()

  function failed() {
    storageError.value = 'Browser storage is unavailable. Automatic actions are paused.'
    idle = false
  }
  function refresh() {
    try {
      const list = networks.value.map((network) => ({ id: network.id, ...read(network) }))
      options.value = Object.fromEntries(list.map((item) => [item.id, item.choices]))
      status.value = Object.fromEntries(list.map((item) => [item.id, item.status]))
      idle = Object.values(options.value).some((item) => item.minutes > 0)
    } catch {
      failed()
    }
  }

  function save(network: Network, value: Choices) {
    if (issue(value) || (!supported && (value.minutes || value.recover))) return false
    try {
      const id = network.id
      const { choices: prior, status: current } = read(network)
      const state = begin(network)
      if (
        prior.recover === value.recover &&
        prior.nicks.join(',') === value.nicks.join(',') &&
        !current.nickError
      ) {
        state.attempts = current.attempts
        state.nick = current.nick
        state.nextAttempt = current.nextAttempt
      }
      if (prior.minutes === value.minutes && current.away !== 'paused') {
        state.away = current.away
        state.changed = current.changed
        state.lastIdle = current.lastIdle
      }
      if (value.minutes && !prior.minutes) localStorage.setItem(activityKey, String(Date.now()))
      if (value.minutes || value.nicks.length)
        localStorage.setItem(stateKey(id), encode(network, value, state))
      else localStorage.removeItem(stateKey(id))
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
    const { id, kind } = (event as CustomEvent).detail
    const network = networks.value.find((item) => item.id === id)
    if (!network) return
    try {
      const value = read(network).choices
      if (kind === 'nick' && value.recover) save(network, { ...value, recover: false })
      if (kind === 'away' && value.minutes) save(network, { ...value, minutes: 0 })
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
        const { choices: options, status: next, raw, stale } = read(network)
        if (stale || (!options.recover && !options.minutes)) return
        const action = advance(network, options, next, lastActive(), Date.now())
        const updated = encode(network, options, next)
        if (updated !== raw) {
          localStorage.setItem(stateKey(id), updated)
          status.value[id] = next
        }
        if (!action) return
        try {
          await sendInput({ networkId: id, target: '*' }, action.text, false, {
            connectedAt: network.connectedAt,
            automatic: action.kind === 'nick' ? 0 : options.minutes,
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
          if (action.kind === 'nick') next.nickError = true
          else next.away = 'paused'
          localStorage.setItem(stateKey(id), encode(network, options, next))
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
    for (const [id, item] of Object.entries(options.value))
      if (item.recover || item.minutes) void tick(id)
  }
  function changed(event: StorageEvent) {
    if (event.key && !event.key.startsWith(prefix)) return
    if (event.key !== activityKey) refresh()
    evaluate()
  }
  watch(
    () => JSON.stringify(networks.value.map((item) => [item.id, server(item), item.connectedAt])),
    () => {
      refresh()
      evaluate()
    },
    { immediate: true },
  )
  watch(connected, evaluate)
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
  const controller = { options, status, storageError, supported, save, direct }
  provide(token, controller)
  return controller
}
