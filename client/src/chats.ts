import { computed, onBeforeUnmount, reactive, shallowRef, watch, type ShallowRef } from 'vue'
import { validChannel, validNick, type State } from '../../contract.ts'
import { ApiError, get, post } from './api.ts'
import { chatAt, chatKey, parseCommand, type Address } from './chat.ts'
import { emptyDraft, type Draft } from './composer.ts'
import {
  clearReloadDrafts,
  prepareReloadDrafts,
  restoreReloadDrafts,
  saveReloadDrafts,
} from './draftReload.ts'

export function useChats(state: ShallowRef<State | undefined>) {
  const active = shallowRef<Address>()
  const pending = shallowRef<Address>()
  const drafts = reactive(new Map<string, Draft>())
  const sending = computed(() => [...drafts.values()].some((draft) => draft.busy))
  const draftKeys = computed(
    () =>
      new Set(
        [...drafts]
          .filter(([, value]) => value.text || value.unsent || value.image)
          .map(([id]) => id),
      ),
  )
  const draftsKey = computed(() => (active.value ? chatKey(active.value) : ''))
  const draft = computed(() => drafts.get(draftsKey.value))
  const network = computed(() =>
    state.value?.networks.find((item) => item.id === active.value?.networkId),
  )
  const chat = computed(() =>
    network.value && active.value ? chatAt(network.value, active.value.target) : undefined,
  )
  let timer: number | undefined
  const selection = 'epic-active-chat'
  let confirmed = false
  let prepared: string | undefined

  function reload() {
    if (sending.value) return
    const snapshot = prepareReloadDrafts(drafts)
    if (
      !snapshot.complete &&
      !window.confirm(
        'Some messages or images can’t be restored. Sensitive commands are excluded. Reload and discard anything that can’t be saved?',
      )
    ) {
      clearReloadDrafts()
      return
    }
    prepared = snapshot.data
    confirmed = true
    window.location.reload()
  }

  function protect(event: BeforeUnloadEvent) {
    if (confirmed) return
    const snapshot = prepareReloadDrafts(drafts)
    prepared = snapshot.data
    if (!snapshot.complete) event.preventDefault()
  }

  function save() {
    saveReloadDrafts(prepared ?? prepareReloadDrafts(drafts).data)
    prepared = undefined
  }

  function stopProtecting() {
    window.removeEventListener('beforeunload', protect)
    window.removeEventListener('pagehide', save)
    window.removeEventListener('pageshow', clearReloadDrafts)
    prepared = undefined
    clearReloadDrafts()
  }

  watch(
    () => draftKeys.value.size > 0 || sending.value,
    (pending) => {
      if (!pending) return stopProtecting()
      window.addEventListener('beforeunload', protect)
      window.addEventListener('pagehide', save)
      window.addEventListener('pageshow', clearReloadDrafts)
    },
  )

  function remember(key?: string) {
    try {
      if (key) sessionStorage.setItem(selection, key)
      else sessionStorage.removeItem(selection)
    } catch {
      // Navigation still works when the browser blocks session storage.
    }
  }

  function restore(next: State) {
    let key: string | null
    try {
      key = sessionStorage.getItem(selection)
    } catch {
      return
    }
    if (!key) return
    // Match a visible chat from the first authenticated snapshot. A stale
    // selection must never join a channel or reopen a closed conversation.
    const owner = next.networks.find((item) => key.startsWith(item.id + '/'))
    const room = owner && chatAt(owner, key.slice(owner.id.length + 1))
    if (owner && room) activate({ networkId: owner.id, target: room.target })
  }

  function cancel() {
    window.clearTimeout(timer)
    pending.value = undefined
  }

  function activate(address: Address) {
    const key = chatKey(address)
    if (!drafts.has(key)) drafts.set(key, emptyDraft())
    active.value = address
    remember(key)
  }

  function found(address: Address) {
    const owner = state.value?.networks.find((entry) => entry.id === address.networkId)
    if (!owner) return false
    const room = chatAt(owner, address.target)
    if (!room || (room.kind === 'channel' && !room.joined)) return false
    activate({ networkId: owner.id, target: room.target })
    return true
  }

  // A successful /join request only queues a command. Wait for the server's
  // membership event before switching, and respect intervening navigation.
  function awaitChat(address: Address) {
    cancel()
    if (found(address)) return
    pending.value = address
    timer = window.setTimeout(cancel, 30000)
  }

  function choose(address: Address) {
    cancel()
    activate(address)
  }

  watch(
    state,
    (next, previous) => {
      if (!next) return
      const rooms = new Map(
        next.networks.flatMap(({ id, chats }) =>
          chats.map((chat) => [chatKey({ networkId: id, target: chat.target }), chat] as const),
        ),
      )
      if (!previous) {
        restoreReloadDrafts(rooms, drafts)
        if (!active.value) restore(next)
      }
      for (const key of drafts.keys()) if (!rooms.has(key)) drafts.delete(key)
      if (pending.value) {
        const owner = next.networks.find((item) => item.id === pending.value?.networkId)
        if (found(pending.value)) cancel()
        else if (owner) {
          if (active.value?.networkId !== owner.id) activate({ networkId: owner.id, target: '*' })
          if (owner.status === 'offline') cancel()
        }
      }
      if (chat.value) return
      const owner = network.value ?? next.networks[0]
      if (!owner) {
        active.value = undefined
        remember()
        return
      }
      const room = owner.chats.find((item) => item.joined) ?? owner.chats[0]
      activate({ networkId: owner.id, target: room?.target ?? '*' })
    },
    { flush: 'sync' },
  )

  async function openTarget(address: Address, query: boolean) {
    if (found(address)) {
      cancel()
      return
    }
    const previous = active.value
    await post(query ? 'query' : 'join', address)
    if (active.value === previous) awaitChat(address)
  }

  async function send(text: string) {
    const address = active.value
    if (!address) return
    const { command, args } = parseCommand(text)
    if (command === 'query') {
      if (!validNick(args)) throw new ApiError(400, 'Use /query followed by a nickname.')
      await openTarget({ networkId: address.networkId, target: args }, true)
      return
    }
    const sendId = crypto.randomUUID()
    try {
      await post('input', { ...address, text, sendId })
    } catch (error) {
      if (error instanceof ApiError && error.status < 500) throw error
      const receipt = await get('input-status', { networkId: address.networkId, sendId }).catch(
        () => undefined,
      )
      if (!receipt?.accepted)
        throw new ApiError(503, 'Delivery uncertain. Check the conversation before trying again.')
    }
    if (address === active.value && command === 'join' && validChannel(args)) {
      awaitChat({ networkId: address.networkId, target: args })
    }
  }

  function step(direction: number) {
    const all = state.value?.networks.flatMap((owner) =>
      owner.chats.map((item) => ({ networkId: owner.id, target: item.target })),
    )
    if (!all?.length) return
    const current = all.findIndex((item) => chatKey(item) === draftsKey.value)
    const next = all[(current + direction + all.length) % all.length]
    if (next) choose(next)
  }

  onBeforeUnmount(() => {
    stopProtecting()
    cancel()
    remember()
  })
  return {
    active,
    pending,
    cancel,
    draft,
    draftKeys,
    sending,
    reload,
    network,
    chat,
    choose,
    awaitChat,
    openTarget,
    send,
    step,
  }
}
