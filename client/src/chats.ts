import { computed, onBeforeUnmount, reactive, shallowRef, watch, type ShallowRef } from 'vue'
import {
  defaultServerIdentity,
  validChannel,
  validNick,
  type Session,
  type State,
} from '../../contract.ts'
import { ApiError, post } from './api.ts'
import type { useConfirm } from './useConfirm.ts'
import { manualPresence } from './usePresence.ts'
import { sendInput } from './send-input.ts'
import { chatAt, chatKey, parseCommand, type Address } from './chat.ts'
import { clearReading } from './reading.ts'
import { restoredChat } from './navigation.ts'
import { discardContents, draftItems, hasDraft } from './drafts.ts'
import { emptyDraft, type Draft } from './composer.ts'
import {
  clearReloadDrafts,
  prepareReloadDrafts,
  restoreReloadDrafts,
  saveReloadDrafts,
} from './draftReload.ts'

export function useChats(
  state: ShallowRef<State | undefined>,
  ask: ReturnType<typeof useConfirm>,
  hosted?: Session['stage'],
) {
  const active = shallowRef<Address>()
  const pending = shallowRef<Address>()
  const drafts = reactive(new Map<string, Draft>())
  const sending = computed(() => [...drafts.values()].some((draft) => draft.busy))
  const draftKeys = computed<Set<string>>((previous) => {
    const keys = new Set<string>()
    for (const [key, item] of drafts) if (!item.private && hasDraft(item)) keys.add(key)
    // Typing another character in an existing draft should not redraw every room.
    return previous && previous.size === keys.size && [...keys].every((key) => previous.has(key))
      ? previous
      : keys
  })
  const draftList = computed(() => draftItems(state.value?.networks ?? [], drafts))
  const draftsKey = computed(() => (active.value ? chatKey(active.value) : ''))
  const draft = computed(() => drafts.get(draftsKey.value))
  const network = computed(() =>
    state.value?.networks.find((item) => item.id === active.value?.networkId),
  )
  const chat = computed(() =>
    network.value && active.value ? chatAt(network.value, active.value.target) : undefined,
  )
  let timer: number | undefined
  const selection = 'ghostlight-active-chat'
  let confirmed = false
  let prepared: string | undefined

  function discardDraft(key: string) {
    const current = drafts.get(key)
    if (!current || !discardContents(current)) return
    prepared = undefined
    clearReloadDrafts()
  }

  async function reload() {
    if (sending.value) return
    let snapshot = prepareReloadDrafts(drafts)
    if (!snapshot.complete) {
      clearReloadDrafts()
      const proceed = await ask({
        title: 'Reload this tab?',
        message:
          'Some messages or images can’t be restored. Sensitive commands are excluded. Reloading will discard anything that can’t be saved.',
        action: 'Reload anyway',
        danger: true,
      })
      if (!proceed || sending.value) return
      snapshot = prepareReloadDrafts(drafts)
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
    () => [...drafts.values()].some(hasDraft) || sending.value,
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
    const address = restoredChat(next.networks, key)
    if (address) {
      const owner = next.networks.find((item) => item.id === address.networkId)
      if (owner && !chatAt(owner, address.target)?.history?.sensitive) activate(address)
      else remember()
    }
  }

  function cancel() {
    window.clearTimeout(timer)
    pending.value = undefined
  }

  function activate(address: Address) {
    const key = chatKey(address)
    const owner = state.value?.networks.find((item) => item.id === address.networkId)
    const sensitive = owner && chatAt(owner, address.target)?.history?.sensitive
    if (!drafts.has(key)) drafts.set(key, { ...emptyDraft(), private: sensitive })
    active.value = address
    remember(sensitive ? undefined : key)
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
      const changed = next.networks.filter((network) => {
        const prior = previous?.networks.find((item) => item.id === network.id)
        return prior && (prior.history?.revision ?? 0) !== (network.history?.revision ?? 0)
      })
      if (changed.length) {
        // Drop cached transcript pages before old components unmount. They
        // cannot repopulate the cache after its generation has changed.
        clearReading()
        prepared = undefined
        clearReloadDrafts()
        for (const [key, draft] of drafts) {
          if (!changed.some((network) => key.startsWith(network.id + '/'))) continue
          draft.previous = []
          if (rooms.get(key)?.history?.sensitive) {
            draft.private = true
            draft.image = undefined
            draft.gallery = undefined
            draft.preparingImages = undefined
            draft.editingImage = undefined
            if (draftsKey.value === key) remember()
          } else if (!hasDraft(draft)) draft.private = false
        }
      }
      if (!previous) {
        restoreReloadDrafts(rooms, drafts)
        if (!active.value) restore(next)
        if (!active.value && hosted) {
          const server = next.networks.find((network) => network.id === hosted.networkId)
          const lobby = (hosted.serverIdentity ?? defaultServerIdentity).channel
          const target = server?.channels.find(
            (channel) => channel.toLowerCase() === lobby.toLowerCase(),
          )
          // Members may have left the lobby or saved different rooms before it changed.
          if (server && target) {
            const address = { networkId: hosted.networkId, target }
            if (chatAt(server, target)) activate(address)
            else if (server.status !== 'offline') awaitChat(address)
          }
        }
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
      const room =
        owner.chats.find((item) => item.joined && !item.history?.sensitive) ?? owner.chats[0]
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
    manualPresence(address.networkId, text)
    await sendInput(address, text, chat.value?.history?.sensitive)
    if (address === active.value && command === 'join' && validChannel(args)) {
      awaitChat({ networkId: address.networkId, target: args })
    }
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
    draftList,
    discardDraft,
    sending,
    reload,
    network,
    chat,
    choose,
    awaitChat,
    openTarget,
    send,
  }
}
