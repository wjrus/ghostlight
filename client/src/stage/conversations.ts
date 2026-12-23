import { computed, onUnmounted, reactive, ref, watch } from 'vue'
import type { StageChannel, StageNetwork, StageState } from '../../../demo/contract.ts'
import { post, StageError } from './session.ts'

function key(networkId: string, target: string) {
  return networkId + '/' + target.toLowerCase()
}

export function nicknameColor(nick: string) {
  let value = 0
  for (const char of nick.toLowerCase()) value = (value * 31 + char.charCodeAt(0)) >>> 0
  return 'color-' + (1 + (value % 32))
}

export function useConversations(snapshot: () => StageState) {
  const selected = ref('stage/#stage')
  const pending = ref('')
  let timeout: number | undefined
  const drafts = reactive(new Map<string, string>())
  const read = reactive(new Map<string, number>())
  const following = ref(true)
  const visible = ref(!document.hidden)
  const first = snapshot().messages.at(-1)?.id ?? 0

  function row(network: StageNetwork, target: string, channel?: StageChannel) {
    const id = key(network.id, target)
    const lines = snapshot().messages.filter((line) => key(line.networkId, line.target) === id)
    const through = read.get(id) ?? first
    const unread = lines.filter((line) => line.id > through && !line.self && !line.system).length
    return { id, network, target, channel, lines, unread }
  }
  const groups = computed(() =>
    snapshot().networks.map((network) => ({
      network,
      channels: network.channels.map((channel) => row(network, channel.name, channel)),
      queries: network.queries.map((nick) => row(network, nick)),
    })),
  )
  const chats = computed(() =>
    groups.value.flatMap(({ channels, queries }) => [...channels, ...queries]),
  )
  const current = computed(
    () => chats.value.find((item) => item.id === selected.value) ?? chats.value[0],
  )
  const total = computed(() => chats.value.reduce((count, chat) => count + chat.unread, 0))
  const draft = computed({
    get: () => (current.value && drafts.get(current.value.id)) || '',
    set(value: string) {
      const chat = current.value
      if (!chat) return
      if (value) drafts.set(chat.id, value)
      else drafts.delete(chat.id)
    },
  })

  function select(id: string) {
    window.clearTimeout(timeout)
    pending.value = ''
    selected.value = id
    following.value = true
  }
  function focus(networkId: string, target: string) {
    const id = key(networkId, target)
    if (chats.value.some((chat) => chat.id === id)) return select(id)
    // A successful join request queues JOIN. Wait for the server to confirm it.
    window.clearTimeout(timeout)
    pending.value = id
    timeout = window.setTimeout(() => {
      pending.value = ''
    }, 10000)
  }

  watch(chats, (list, previous) => {
    if (pending.value && list.some((chat) => chat.id === pending.value)) select(pending.value)
    const ids = new Set(list.map((chat) => chat.id))
    for (const chat of previous) {
      if (!ids.has(chat.id)) {
        drafts.delete(chat.id)
        read.delete(chat.id)
      }
    }
    if (!ids.has(selected.value) && list.length) selected.value = list[0]!.id
  })
  watch(
    [current, visible, following],
    ([chat, shown, atBottom]) => {
      if (chat && shown && atBottom) read.set(chat.id, chat.lines.at(-1)?.id ?? first)
    },
    { immediate: true },
  )
  function visibility() {
    visible.value = !document.hidden
  }
  document.addEventListener('visibilitychange', visibility)
  onUnmounted(() => {
    document.removeEventListener('visibilitychange', visibility)
    window.clearTimeout(timeout)
  })

  async function open(network: StageNetwork, target: string, channel: boolean) {
    const name = target.trim()
    if (!name) throw new StageError('Enter a channel or nickname.')
    const destination = channel && !name.startsWith('#') ? '#' + name : name
    const id = key(network.id, destination)
    if (chats.value.some((chat) => chat.id === id)) return select(id)
    if (!network.online) throw new StageError('Connect to this network first.')
    if (!channel && network.nick.toLowerCase() === name.toLowerCase())
      throw new StageError('Choose someone else to message.')
    await post(channel ? 'channel' : 'query', {
      networkId: network.id,
      target: destination,
      action: channel ? 'join' : 'open',
    })
    focus(network.id, destination)
  }

  async function close(network: StageNetwork, target: string) {
    const channel = target.startsWith('#')
    await post(channel ? 'channel' : 'query', {
      networkId: network.id,
      target,
      action: channel ? 'part' : 'close',
    })
  }

  return { groups, chats, current, total, draft, drafts, following, select, open, close }
}
