<script setup lang="ts">
import {
  AtSign,
  ArrowLeftRight,
  Bell,
  BellOff,
  FileCode2,
  Focus,
  Menu,
  MessageCircle,
  Palette,
  Settings as SettingsIcon,
  Shield,
  Terminal,
  X,
} from '@lucide/vue'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, useId, watch } from 'vue'
import type { Message, Network, Session, RoomOptions } from '../../../contract.ts'
import { clearReading } from '../reading.ts'
import { useReadingList } from '../useReadingList.ts'
import { measureFrame, clearFrames } from '../performance.ts'
import { adjacentChat, restoredChat } from '../navigation.ts'
import { pushChannel, refreshPush, resetPush, useDesktopAlerts } from '../push.ts'
import { deviceAlerts } from '../alert-device.ts'
import CatchUp from './CatchUp.vue'
import { useWatches, type WatchView } from '../useWatches.ts'
import WatchPanel from './WatchPanel.vue'
import WatchSidebar from './WatchSidebar.vue'
import { providePersonal } from '../usePersonal.ts'
import PrivateNote from './PrivateNote.vue'
import PrivateNotes from './PrivateNotes.vue'
import AwaySummary from './AwaySummary.vue'
import HistoryPrivacy from './HistoryPrivacy.vue'
import ChannelStatistics from './ChannelStatistics.vue'
import RoomSettings from './RoomSettings.vue'
import ReminderDialog from './ReminderDialog.vue'
import Transcript from './Transcript.vue'
import { get, post, errorText } from '../api.ts'
import { canUse, canUseScripts, useStage } from '../useStage.ts'
import Account from '../stage/Account.vue'
import { nextAlertChat } from '../mobile.ts'
import { alertCounts } from '../inbox.ts'
import { useMenuSwipe, useMobileViewport, useUnreadIcon } from '../useMobile.ts'
import { chatAt, chatKey, type Address } from '../chat.ts'
import { useChats } from '../chats.ts'
import { provideConfirm } from '../useConfirm.ts'
import { useLive } from '../live.ts'
import { channelPreferences } from '../channel-previews.ts'
import { alertMessage, nickMuted, usePreferences } from '../preferences.ts'
import { useThemes } from '../useThemes.ts'
import ThemeEditor from './ThemeEditor.vue'
import ChatView from './ChatView.vue'
import ChannelPreviews from './ChannelPreviews.vue'
import Members from './Members.vue'
import Modal from './Modal.vue'
import NetworkForm from './NetworkForm.vue'
import FirstRun from './FirstRun.vue'
import NetworkProfiles from './NetworkProfiles.vue'
import { canRunAction, type SwitchAction } from '../quick-switch.ts'
import { shortcutFor, type ShortcutTarget } from '../shortcuts.ts'
import { provideShortcuts } from '../useShortcuts.ts'
import QuickSwitch from './QuickSwitch.vue'
import ScriptEditor from './ScriptEditor.vue'
import Drafts from './Drafts.vue'
import Settings, { type SettingsPage } from './Settings.vue'
import Sidebar from './Sidebar.vue'
import TargetDialog from './TargetDialog.vue'
import UpdateNotice from './UpdateNotice.vue'
import WorkspaceLayouts from './WorkspaceLayouts.vue'
import PaneResize from './PaneResize.vue'
import { useLayout } from '../useLayout.ts'
import { layoutStyle } from '../layout.ts'
import MemberProfile from './MemberProfile.vue'
import { usePresence } from '../usePresence.ts'
import NetworkTools from './NetworkTools.vue'
import Wordmark from './Wordmark.vue'

type Panel =
  | { type: 'admin'; id: string; target?: string; nick?: string }
  | { type: 'settings'; page?: SettingsPage; restore?: boolean; hosting?: boolean }
  | { type: 'watches'; view?: WatchView }
  | { type: 'network'; id?: string }
  | { type: 'target'; id: string; query: boolean; initial?: string }
  | { type: 'privacy'; message?: Message }
  | { type: 'member'; nick: string; id: string }
  | { type: 'room' | 'split' | 'catchup' | 'search' | 'notes' | 'summary' | 'statistics' }
  | { type: 'scripts' | 'switch' | 'themes' | 'previews' | 'drafts' }
  | { type: 'login' | 'signup' | 'logout' }

const props = defineProps<{ hosting?: boolean; promptAccount?: 'signup' | 'login' }>()
const emit = defineEmits<{ session: [value: Session]; expired: [] }>()
const hosted = useStage()
const scriptsAvailable = computed(() => canUseScripts(hosted.value))
const previewsAvailable = computed(() => canUse(hosted.value, 'previews'))
const pushAvailable = computed(() => canUse(hosted.value, 'push'))
const leaving = ref(false)
const leaveError = ref('')
const panel = shallowRef<Panel | undefined>(
  props.promptAccount ? { type: props.promptAccount } : undefined,
)
const { shortcuts, hint } = provideShortcuts()
const { confirmation, ask } = provideConfirm()
const confirmationText = useId()
const drawer = ref<'nav' | 'members'>()
const memberProblem = ref('')
const desktop = window.matchMedia('(min-width: 801px)')
const wide = window.matchMedia('(min-width: 1051px)')
const narrow = ref(!desktop.matches)
const dismissMenu = useMenuSwipe('close', () => narrow.value && drawer.value === 'nav', close)
const overlayMembers = ref(!wide.matches)
const nav = ref<HTMLElement>()
const members = ref<HTMLElement>()
const stage = ref<HTMLElement>()
let drawerTrigger: HTMLElement | undefined
const view = ref<InstanceType<typeof ChatView>>()
const { state, connected, revision, retrying, reconnect } = useLive(
  received,
  () => emit('expired'),
  (session) => emit('session', session),
)
const personal = providePersonal()
const watches = useWatches(revision)
const memberProfile = ref<InstanceType<typeof MemberProfile>>()
const administration = ref<InstanceType<typeof NetworkTools>>()
const scriptEditor = ref<InstanceType<typeof ScriptEditor>>()
const watchPanel = ref<InstanceType<typeof WatchPanel>>()
const { applied, style, dark, library, preview, loading, problem, safe, refresh, save } = useThemes(
  state,
  connected,
)
const {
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
} = useChats(state, ask, hosted.value)
const {
  preferences,
  rooms,
  change,
  channelMode,
  channelModeFor,
  mutedNicks,
  mute,
  networks,
  reorder,
  reordering,
  saving,
  problem: preferenceProblem,
  retry,
  discard,
} = usePreferences(
  state,
  active,
  hosted.value && (hosted.value.account ? (hosted.value.identity ?? 'member') : 'guest'),
)
usePresence(networks, connected, hosted.value?.identity)
const {
  list,
  bookmarks,
  reminders,
  due,
  bookmark,
  problem: readingProblem,
  change: updateList,
  refresh: refreshReading,
} = useReadingList()
const { options, layouts, replace, focus: focusMode, temporary } = useLayout(hosted.value?.identity)
const appearance = computed(() => layoutStyle(options))
const focused = computed(() => focusMode.value && !!chat.value)
watch(chat, (room) => {
  if (!room) focusMode.value = false
})
function toggleFocus() {
  if (chat.value) focusMode.value = !focusMode.value
  close()
}
function restoreLayout(primary: Address, secondary?: Address) {
  // Only select existing conversations. Avoid opening a target, which can join a channel.
  watchAddress.value = secondary
  navigate(primary)
}
const alerts = computed(() => alertCounts(networks.value, list.value.dismissedAlerts))
const recent = ref<string[]>([])
const watchAddress = shallowRef<Address>()
const watchView = ref<InstanceType<typeof Transcript>>()
const watchSearch = ref(false)
const watchKey = 'ghostlight-watch'
function rememberWatch(address?: Address) {
  try {
    if (address) sessionStorage.setItem(watchKey, chatKey(address))
    else sessionStorage.removeItem(watchKey)
  } catch {
    // The second pane works even if tab storage is unavailable.
  }
}
watch(watchAddress, (address) => {
  rememberWatch(address)
  watchSearch.value = false
})
watch(
  () => !!state.value,
  (ready) => {
    if (!ready) return
    try {
      const saved = restoredChat(networks.value, sessionStorage.getItem(watchKey))
      if (saved && active.value && chatKey(saved) !== chatKey(active.value))
        watchAddress.value = saved
      else rememberWatch()
    } catch {
      // Session storage can be disabled.
    }
  },
  { once: true },
)
const watchNetwork = computed(() =>
  networks.value.find((net) => net.id === watchAddress.value?.networkId),
)
const watchChat = computed(
  () =>
    watchAddress.value &&
    watchNetwork.value &&
    chatAt(watchNetwork.value, watchAddress.value.target),
)
const canSplit = computed(
  () =>
    !chat.value?.history?.sensitive &&
    !focused.value &&
    !overlayMembers.value &&
    networks.value.reduce((count, net) => count + net.chats.length, 0) > 1,
)
const split = computed(
  () =>
    canSplit.value &&
    !!watchChat.value &&
    !watchChat.value.history?.sensitive &&
    !chat.value?.history?.sensitive,
)
const watchPreferences = computed(() =>
  channelPreferences(
    preferences,
    previewsAvailable.value ? channelModeFor(watchAddress.value) : 'off',
  ),
)
function watchRoom(address: Address) {
  watchAddress.value = address
  close()
}
function clearProblem() {
  readingProblem.value = ''
  void refreshReading()
}
function inOther(action: () => void) {
  swap()
  void nextTick(action)
}
function swap() {
  if (watchAddress.value) navigate(watchAddress.value)
}
watch(active, (address, previous) => {
  if (!address) return
  if (chat.value?.history?.sensitive) {
    watchAddress.value = undefined
    return
  }
  const key = chatKey(address)
  recent.value = [key, ...recent.value.filter((k) => k !== key)].slice(0, 8)
  if (watchAddress.value && chatKey(watchAddress.value) === key) {
    watchAddress.value = previous
  }
})
watch(watchChat, (value) => {
  if (!value || value.history?.sensitive) watchAddress.value = undefined
})
// A close or removal on another device can change the selection while a
// dialog is open. Never carry its edits or confirmation to the fallback chat.
watch(
  () => active.value && chatKey(active.value),
  () => {
    const type = panel.value?.type
    if (type === 'room' || type === 'privacy' || type === 'statistics' || type === 'previews')
      close()
  },
  { flush: 'sync' },
)
function saveRoom(address: Address, options: RoomOptions) {
  if (active.value && chatKey(active.value) === chatKey(address))
    change({ room: { ...address, options } })
  close()
}
const reminder = shallowRef<Message>()
// Drop open previews, searches, note editors and watch contexts immediately.
// Even if the network fails, no old private excerpt remains in those views.
watch(
  state,
  (next, prior) => {
    if (!next || !prior) return
    const changed = next.networks.some((network) => {
      const previous = prior.networks.find((item) => item.id === network.id)
      return previous && (network.history?.revision ?? 0) !== (previous.history?.revision ?? 0)
    })
    if (!changed) return
    reminder.value = undefined
    personal.items.value = { notes: [], snoozes: [] }
    void personal.refresh()
    watches.data.alerts = []
    watches.pending = undefined
    const current = panel.value?.type === 'settings' ? panel.value.page : panel.value?.type
    if (
      current &&
      [
        'notes',
        'summary',
        'catchup',
        'search',
        'watches',
        'member',
        'admin',
        'previews',
        'room',
        'privacy',
        'statistics',
        'drafts',
        'layouts',
      ].includes(current)
    )
      close()
  },
  { flush: 'sync' },
)
watch(
  [() => watches.pending, () => !!state.value, panel, reminder, confirmation],
  ([id, ready]) => {
    if (id && ready && !panel.value && !reminder.value && !document.querySelector('dialog[open]')) {
      watches.pending = undefined
      show({ type: 'watches', view: { alertId: id } })
    }
  },
  { flush: 'post' },
)
const reminderTime = computed(
  () => list.value.reminders.find((item) => item.id === reminder.value?.id)?.due,
)
function remind(message: Message) {
  reminder.value = message
}
function dismissReminder() {
  reminder.value = undefined
}
async function schedule(when: number) {
  const item = reminder.value
  if (item && (await updateList(item.id, { due: when })) && reminder.value === item)
    dismissReminder()
}
function insert(text: string) {
  close()
  void nextTick(() => view.value?.insert(text))
}
function action(name: SwitchAction) {
  if (name === 'focus') toggleFocus()
  else if (name === 'unread' || name === 'latest') {
    close()
    if (name === 'unread') view.value?.firstUnread()
    else view.value?.newest()
  } else if (name === 'health' || name === 'uploads' || name === 'layouts' || name === 'pastes') {
    show({ type: 'settings', page: name })
  } else show({ type: name })
}
function jump(message: Message, quote = false) {
  const owner = networks.value.find((net) => net.id === message.networkId)
  if (!owner || !chatAt(owner, message.target)) {
    readingProblem.value = 'That conversation is closed.'
    return
  }
  navigate({ networkId: message.networkId, target: message.target })
  void nextTick(() => {
    if (!active.value || chatKey(active.value) !== chatKey(message)) return
    view.value?.jump(message.id)
    if (quote) view.value?.quote(message)
  })
}
const requested = ref<number>()
let stopped = false
async function openMessage(id: number) {
  if (!Number.isSafeInteger(id) || id <= 0) return
  requested.value = id
  if (!state.value || panel.value || document.querySelector('dialog[open]')) return
  try {
    const { messages } = await get('search', { ids: String(id) })
    if (stopped || requested.value !== id || panel.value) return
    requested.value = undefined
    if (messages[0]) jump(messages[0])
    else readingProblem.value = 'This message has left your history.'
  } catch (error) {
    readingProblem.value = errorText(error)
  }
}
function pushMessage(event: MessageEvent) {
  if (
    event.origin === location.origin &&
    event.data?.type === 'ghostlight-message' &&
    !!event.data.member === !!hosted.value
  )
    void openMessage(event.data.id)
}
watch(
  pushAvailable,
  (enabled, _, cleanup) => {
    if (!enabled) return
    const member = !!hosted.value
    const refresh = () => void refreshPush(member)
    const channel = 'BroadcastChannel' in window ? pushChannel(member) : undefined
    if (channel) channel.onmessage = refresh
    navigator.serviceWorker?.addEventListener('message', pushMessage)
    refresh()
    cleanup(() => {
      channel?.close()
      navigator.serviceWorker?.removeEventListener('message', pushMessage)
      resetPush()
    })
  },
  { immediate: true },
)
watch(
  () => !!state.value,
  (available) => {
    if (!available) return
    const id = location.hash.match(/^#message=(\d+)$/)?.[1]
    if (id && pushAvailable.value) {
      history.replaceState(null, '', location.pathname + location.search)
      void openMessage(Number(id))
    }
  },
  { immediate: true },
)
const chatPreferences = computed(() =>
  channelPreferences(preferences, previewsAvailable.value ? channelMode.value : 'off'),
)
const memberMuted = computed(() => {
  const member = panel.value
  return member?.type === 'member' && nickMuted(mutedNicks.value[member.id], member.nick)
})
const hasMembers = computed(() => chat.value?.kind === 'channel' && !chat.value.history?.sensitive)
const membersOpen = computed(
  () =>
    hasMembers.value &&
    !focused.value &&
    (overlayMembers.value || split.value ? drawer.value === 'members' : preferences.members),
)
const modalNetwork = computed(() => {
  const value = panel.value
  return value && 'id' in value
    ? state.value?.networks.find((item) => item.id === value.id)
    : undefined
})
const adminChat = computed(() =>
  panel.value?.type === 'admin' && panel.value.target && modalNetwork.value
    ? chatAt(modalNetwork.value, panel.value.target)
    : undefined,
)
const mobileViewport = useMobileViewport()
const otherAlertChats = computed(() => {
  const { byChat } = alerts.value
  return byChat.size - (active.value && byChat.has(chatKey(active.value)) ? 1 : 0)
})
useUnreadIcon(() => alerts.value.total)
function openNextAlert() {
  if (
    !narrow.value ||
    !connected.value ||
    pending.value ||
    sending.value ||
    drawer.value ||
    panel.value ||
    reminder.value ||
    document.querySelector('dialog[open]')
  )
    return
  const next = nextAlertChat(networks.value, rooms.value, active.value, alerts.value.byChat)
  if (!next) return
  navigate(next)
  void nextTick(() => view.value?.firstUnread())
}
const title = computed(() => {
  const count = alerts.value.total
  const name = network.value?.name ?? ''
  const target =
    chat.value && !chat.value.history?.sensitive && chat.value.kind !== 'server'
      ? chat.value.target + ' · '
      : ''
  return (count ? '(' + count + ') ' : '') + target + (name ? name + ' · ' : '') + 'Ghostlight'
})

watch(
  title,
  (value) => {
    document.title = value
  },
  { immediate: true },
)
watch(hasMembers, (value) => {
  if (!value && drawer.value === 'members') close()
})

function focusEntry() {
  if (!panel.value && !drawer.value && !document.querySelector('dialog[open]')) view.value?.focus()
}

function chatHasFocus() {
  const target = document.activeElement
  return (
    (target === document.body || target?.getAttribute('role') === 'log') &&
    window.getSelection()?.isCollapsed
  )
}

function resumeTyping() {
  if (!narrow.value && !document.hidden && document.hasFocus() && chatHasFocus()) focusEntry()
}

watch(view, resumeTyping, { flush: 'post' })

function navigate(address: Address) {
  choose(address)
  close()
  if (!narrow.value) void nextTick(focusEntry)
}

const catchUp = ref<InstanceType<typeof CatchUp>>()
const notifyOnce = useDesktopAlerts(
  () =>
    connected.value &&
    !panel.value &&
    !drawer.value &&
    !reminder.value &&
    view.value?.live &&
    active.value
      ? chatKey(active.value)
      : undefined,
  hosted.value?.identity,
)
function received(message: Message) {
  if (active.value && chatKey(active.value) === chatKey(message) && view.value?.live) measureFrame()
  view.value?.append(message)
  watchView.value?.append(message)
  catchUp.value?.append(message)
  scriptEditor.value?.append(message)
  memberProfile.value?.append(message)
  administration.value?.append(message)
  watchPanel.value?.append(message)
  if (
    (preferences.notify || deviceAlerts.value.tone !== 'off') &&
    (personal.until(message) ?? 0) <= Date.now()
  )
    alertMessage(
      message,
      () => {
        if (!panel.value && !reminder.value && !document.querySelector('dialog[open]'))
          jump(message)
        else requested.value = message.id
      },
      mutedNicks.value[message.networkId],
      rooms.value[chatKey(message)]?.notifications,
      notifyOnce,
      preferences.notify,
    )
}
function show(value: Panel) {
  drawer.value = undefined
  panel.value = value
}

function settingsPage(page?: SettingsPage) {
  preview.value = undefined
  show({ type: 'settings', page })
}

function manageHosting() {
  show({ type: 'settings', hosting: true })
}

function continueHosting() {
  if (networks.value.length) edit()
  else close()
}

function close() {
  preview.value = undefined
  drawer.value = undefined
  panel.value = undefined
  // A dialog opened from a drawer hides its opener. Keep the original trigger
  // across that transition so focus returns to the chat.
  const trigger = drawerTrigger
  drawerTrigger = undefined
  void nextTick(() => {
    if (panel.value || drawer.value || document.querySelector('dialog[open]')) return
    if (trigger?.isConnected) trigger.focus()
    if (document.activeElement === document.body) {
      if (narrow.value || !view.value) focusHeading()
      else focusEntry()
    }
  })
}

function focusHeading() {
  stage.value?.querySelector('h1')?.focus()
}

function onSession(next: Session) {
  const sameWorkspace = next.stage?.identity === hosted.value?.identity
  emit('session', next)
  if (next.authenticated && sameWorkspace) {
    reconnect()
    if (pushAvailable.value) void refreshPush(!!hosted.value)
  }
}

async function logout(disconnect = false) {
  if (leaving.value) return
  leaving.value = true
  leaveError.value = ''
  try {
    onSession(await post('logout', disconnect ? { disconnect } : {}))
  } catch (error) {
    leaveError.value = errorText(error)
  } finally {
    leaving.value = false
  }
}

function leave() {
  leaveError.value = ''
  if (hosted.value?.account) show({ type: 'logout' })
  else void logout()
}

function edit(id?: string) {
  show({ type: 'network', id })
}

function saved(item: Network) {
  if (active.value?.networkId !== item.id) {
    const first = item.autoConnect ? item.channels[0] : undefined
    awaitChat({ networkId: item.id, target: '*' })
    if (first) awaitChat({ networkId: item.id, target: first })
  }
  close()
}

function target(id: string, query: boolean, initial?: string) {
  show({ type: 'target', id, query, initial })
}

function openLink(name: string, owner = network.value) {
  if (!owner) return
  const item = chatAt(owner, name)
  if (item) navigate({ networkId: owner.id, target: item.target })
  else target(owner.id, false, name)
}

function requestTarget(name: string) {
  const value = panel.value
  if (value?.type !== 'target') return Promise.resolve()
  return openTarget({ networkId: value.id, target: name }, value.query)
}

async function openedTarget() {
  close()
  await nextTick()
  if (narrow.value) return
  // A JOIN can arrive after the dialog has returned focus to its opener.
  // Leave focus alone if the user moved on while waiting for the room.
  const destination = pending.value
  if (!destination) return focusEntry()
  const opener = document.activeElement
  watch(
    pending,
    () => {
      if (
        active.value &&
        chatKey(active.value) === chatKey(destination) &&
        document.activeElement === opener &&
        !narrow.value
      )
        focusEntry()
    },
    { once: true, flush: 'post' },
  )
}

function member(nick: string) {
  if (!network.value) return
  memberProblem.value = ''
  show({ type: 'member', nick, id: network.value.id })
}

async function messageMember(nick: string, id: string) {
  try {
    await openTarget({ networkId: id, target: nick }, true)
    close()
  } catch (error) {
    memberProblem.value = errorText(error)
  }
}

function showDrawer(value: 'nav' | 'members') {
  if (value === 'members' && !overlayMembers.value && !split.value) {
    preferences.members = !preferences.members
    return
  }
  const trigger = document.activeElement
  drawerTrigger = trigger instanceof HTMLElement ? trigger : undefined
  drawer.value = value
  void nextTick(() => {
    const region = drawer.value === 'nav' ? nav.value : members.value
    region?.querySelector<HTMLElement>('button, input')?.focus({ preventScroll: true })
  })
}

function resize() {
  narrow.value = !desktop.matches
  overlayMembers.value = !wide.matches
  if (drawer.value) close()
}

function runShortcut(name: ShortcutTarget) {
  if (name === 'switch') show({ type: 'switch' })
  else if (
    name === 'next' ||
    name === 'previous' ||
    name === 'nextUnread' ||
    name === 'previousUnread'
  ) {
    const unread = name === 'nextUnread' || name === 'previousUnread'
    const direction = name === 'previous' || name === 'previousUnread' ? -1 : 1
    const next = adjacentChat(networks.value, rooms.value, active.value, direction, unread)
    if (next) {
      navigate(next)
      if (unread) void nextTick(() => view.value?.firstUnread())
    }
  } else if (canRunAction(name, !!chat.value, canSplit.value, hosted.value)) action(name)
}

function keyboard(event: KeyboardEvent) {
  if (
    event.defaultPrevented ||
    event.isComposing ||
    event.keyCode === 229 ||
    panel.value ||
    reminder.value ||
    document.querySelector('dialog[open]')
  )
    return
  if (event.key === 'Escape') {
    if (drawer.value) close()
    return
  }
  // Leave native controls alone. The chat composer is a textarea and handles
  // its own formatting, history and completion before the event bubbles here.
  if (event.target instanceof Element && event.target.closest('input, select, [contenteditable]'))
    return
  if (
    scriptsAvailable.value &&
    event.altKey &&
    event.shiftKey &&
    !event.ctrlKey &&
    !event.metaKey
  ) {
    const digit = event.code.match(/^Digit([1-9])$/)?.[1]
    const command =
      digit && network.value?.epic?.commands.find((item) => item.shortcut === 'Alt+Shift+' + digit)
    if (command) {
      event.preventDefault()
      if (!event.repeat) insert('/' + command.name + ' ')
      return
    }
  }
  const name = shortcutFor(event, shortcuts.value)
  if (name) {
    event.preventDefault()
    if (!event.repeat) runShortcut(name)
  } else if (
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    event.key.length === 1 &&
    event.key !== ' ' &&
    chatHasFocus()
  ) {
    // Focus before the browser inserts the first character. Leave Space and
    // navigation keys available for scrolling the keyboard-focusable log.
    focusEntry()
  }
}

onMounted(() => {
  desktop.addEventListener('change', resize)
  wide.addEventListener('change', resize)
  window.addEventListener('keydown', keyboard)
  window.addEventListener('focus', resumeTyping)
  document.addEventListener('visibilitychange', resumeTyping)
})
onBeforeUnmount(() => {
  stopped = true
  rememberWatch()
  clearFrames()
  clearReading()
  desktop.removeEventListener('change', resize)
  wide.removeEventListener('change', resize)
  window.removeEventListener('keydown', keyboard)
  window.removeEventListener('focus', resumeTyping)
  document.removeEventListener('visibilitychange', resumeTyping)
})

function focusOn(nick: string) {
  view.value?.focusOn(nick)
  close()
}

function mention(nick: string) {
  view.value?.mention(nick)
  close()
}
</script>

<template>
  <div v-if="!state" class="center">
    <Wordmark />
    <p role="status" class="muted">
      {{ retrying ? 'Reconnecting to Ghostlight…' : 'Opening chats…' }}
    </p>
    <button v-if="retrying" class="button" type="button" @click="reconnect">Try now</button>
  </div>
  <div
    v-else
    class="workspace themed"
    :style="[style, appearance, mobileViewport]"
    :data-clock="options.clock"
    :data-theme="applied.id"
    :data-layout="applied.layout.messageLayout"
    :data-striped="applied.layout.striped"
    :data-time="options.clock === 'theme' ? applied.layout.showTime : options.clock !== 'hidden'"
    :data-own="applied.layout.ownColor"
    :data-irc="applied.layout.ircColors"
    :class="{ focused, split, expanded: membersOpen && !overlayMembers && !split }"
    @touchstart.passive="dismissMenu.start"
    @touchmove.passive="dismissMenu.track"
    @touchend="dismissMenu.end"
    @touchcancel.passive="dismissMenu.cancel"
  >
    <div v-if="!drawer" class="skip">
      <button v-if="!narrow && !focused" type="button" class="button" @click="focusHeading">
        {{ chat ? 'Skip to chat' : 'Skip to network setup' }}
      </button>
      <button v-if="chat" type="button" class="button" @click="view?.focus(true)">
        Skip to composer
      </button>
    </div>
    <button
      v-if="narrow || drawer"
      type="button"
      class="scrim"
      :inert="!drawer"
      tabindex="-1"
      aria-label="Close panel"
      @click="close"
    ></button>
    <!-- Keep the network list and its scroll position between drawer visits. -->
    <div
      v-if="!focused"
      id="pane-sidebar"
      ref="nav"
      class="nav"
      :inert="narrow ? drawer !== 'nav' : drawer === 'members'"
    >
      <Sidebar
        :mobile="narrow"
        @close="close"
        :rooms="rooms"
        :alerts="alerts"
        @catchup="show({ type: 'catchup' })"
        @search="show({ type: 'search' })"
        :networks="networks"
        :muted-nicks="mutedNicks"
        :reordering="reordering"
        @reorder="reorder"
        :active="active"
        :draft-keys="draftKeys"
        @drafts="show({ type: 'drafts' })"
        @choose="navigate"
        @network="edit"
        @join="target"
        @themes="show({ type: 'themes' })"
        @settings="show({ type: 'settings' })"
        @signup="show({ type: 'signup' })"
        @login="show({ type: 'login' })"
        @leave="leave"
        :leaving="leaving"
        :leave-error="leaveError"
        @scripts="show({ type: 'scripts' })"
        @jump="show({ type: 'switch' })"
        ><template #watches
          ><WatchSidebar
            :source="watches"
            @open="show({ type: 'watches', view: $event })" /></template
      ></Sidebar>
      <PaneResize v-if="!narrow" pane="sidebar" :split="split" v-model="options.sidebar" />
    </div>
    <div ref="stage" class="stage" :inert="!!drawer">
      <div v-if="hosted && !hosted.account && narrow && !focused" class="guest row">
        <span class="grow truncate">Guest · {{ network?.currentNick || network?.nick }}</span>
        <button class="quiet" type="button" @click="show({ type: 'login' })">Sign in</button>
        <button v-if="hosted.signup" class="quiet" type="button" @click="show({ type: 'signup' })">
          Sign up
        </button>
      </div>
      <div v-if="readingProblem && !panel" class="connection row" role="alert">
        <span class="grow">{{ readingProblem }}</span><button
          type="button"
          class="quiet"
          @click="clearProblem"
        >
          Dismiss
        </button>
      </div>
      <div v-if="requested || due" class="row reminder" role="status">
        <Bell /><span class="grow">{{ requested ? 'New activity' : 'Reminder due' }}</span>
        <button type="button" class="quiet" @click="openMessage(requested || due!.id)">Open</button>
        <button
          v-if="!requested && due"
          type="button"
          class="quiet"
          @click="updateList(due.id, { due: Date.now() + 600000 })"
        >
          10 min
        </button>
        <button
          type="button"
          class="icon"
          aria-label="Dismiss reminder"
          @click="requested ? (requested = undefined) : updateList(due!.id, { due: 0 })"
        >
          <X />
        </button>
      </div>
      <div class="connection row" role="alert" v-if="networks.some((net) => net.historyPaused)">
        History storage paused on
        {{
          networks
            .filter((net) => net.historyPaused)
            .map((net) => net.name)
            .join(', ')
        }}. Messages are buffered temporarily.
      </div>
      <UpdateNotice v-if="chat" @reload="reload" :busy="sending || saving || !!preferenceProblem" />
      <div
        v-if="preferenceProblem && panel?.type !== 'settings'"
        role="alert"
        class="connection row"
      >
        <span class="grow">Settings not saved. {{ preferenceProblem }}</span>
        <button type="button" class="quiet" @click="retry">Retry</button>
        <button type="button" class="quiet" @click="discard">Discard</button>
      </div>
      <div v-if="safe" role="status" class="safe row">
        <span class="grow">Using safe colors</span>
        <button type="button" class="quiet" @click="show({ type: 'themes' })">Choose theme</button>
      </div>
      <div v-if="!connected || pending" class="connection row" role="status">
        <template v-if="!connected">
          <span class="grow">Reconnecting to the web service. IRC status is pending.</span>
          <button type="button" class="quiet" @click="reconnect">Try now</button>
        </template>
        <template v-else-if="pending">
          <span class="grow truncate">Opening {{ pending.target }}…</span>
          <button type="button" class="icon small-icon" aria-label="Stop waiting" @click="cancel">
            <X />
          </button>
        </template>
      </div>
      <ChatView
        v-if="active && network && chat && draft"
        :key="chatKey(active) + ':' + (network.history?.revision ?? 0)"
        ref="view"
        :bookmarks="bookmarks"
        :reminders="reminders"
        @room="show({ type: 'room' })"
        @erase="show({ type: 'privacy', message: $event })"
        @bookmark="bookmark"
        @remind="remind"
        :network="network"
        :chat="chat"
        :manage-local="hosting && !hosted && network.id === 'stage'"
        @manage="manageHosting"
        :draft="draft"
        :connected="connected"
        :revision="revision"
        :preferences="chatPreferences"
        :channel-mode="channelMode"
        :muted="chat.kind === 'query' && nickMuted(mutedNicks[network.id], chat.target)"
        :narrow="narrow"
        :other-alert-chats="narrow && !sending && !pending ? otherAlertChats : 0"
        @next-alert="openNextAlert"
        :focus-mode="focused"
        @exit-focus="toggleFocus"
        :members-open="membersOpen"
        :readable="connected && !panel && !drawer && !reminder && !confirmation"
        :send="send"
        @menu="showDrawer('nav')"
        @members="showDrawer('members')"
        @previews="show({ type: 'previews' })"
        @mute="mute(network.id, chat.target, $event)"
        @member="member"
        @edit="edit(network.id)"
        @join="target(network.id, false)"
        @channel="openLink"
      />
      <main v-else class="first-run">
        <header v-if="narrow" class="row">
          <button type="button" class="icon" aria-label="Open networks" @click="showDrawer('nav')">
            <Menu />
          </button>
          <Wordmark /><span class="grow"></span>
          <button
            class="icon theme-shortcut"
            type="button"
            aria-label="Themes"
            v-bind="hint('themes', 'Themes')"
            @click="show({ type: 'themes' })"
          >
            <Palette />
          </button>
          <button
            v-if="scriptsAvailable"
            type="button"
            class="icon"
            aria-label="EPIC5 scripts"
            v-bind="hint('scripts', 'EPIC5 scripts')"
            @click="show({ type: 'scripts' })"
          >
            <FileCode2 />
          </button>
          <button
            type="button"
            class="icon"
            aria-label="Settings"
            v-bind="hint('settings', 'Settings')"
            @click="show({ type: 'settings' })"
          >
            <SettingsIcon />
          </button>
        </header>
        <div v-if="hosted" class="center" role="status">Opening chats…</div>
        <div v-else class="setup">
          <div>
            <div class="landscape"></div>
            <div class="setup-form">
              <FirstRun
                :networks="networks"
                :hosting="hosting"
                :paused="panel?.type === 'settings'"
                @saved="saved"
                @manage="manageHosting"
                @restore="show({ type: 'settings', page: 'backup', restore: true })"
              />
            </div>
          </div>
        </div>
      </main>
    </div>
    <aside
      v-if="split && watchAddress && watchNetwork && watchChat"
      id="pane-split"
      class="stage watch"
      aria-label="Watching chat"
      :inert="!!drawer"
    >
      <PaneResize pane="split" v-model="options.split" />
      <div class="row watch-bar">
        <div class="grow truncate">
          <strong>{{ watchChat.target }}</strong><span class="small">
            · {{ watchNetwork.name }} · Watching</span
          >
        </div>
        <button type="button" class="icon" aria-label="Swap chats" title="Swap chats" @click="swap">
          <ArrowLeftRight />
        </button>
        <button
          type="button"
          class="icon"
          aria-label="Close split view"
          @click="watchAddress = undefined"
        >
          <X />
        </button>
      </div>
      <Transcript
        :key="chatKey(watchAddress) + ':' + (watchNetwork.history?.revision ?? 0)"
        @erase="inOther(() => show({ type: 'privacy', message: $event }))"
        ref="watchView"
        v-model:search="watchSearch"
        :chat="watchChat"
        :network-id="watchNetwork.id"
        :network-name="watchNetwork.name"
        :readable="false"
        :revision="revision"
        :preferences="watchPreferences"
        :bookmarks="bookmarks"
        :reminders="reminders"
        @bookmark="bookmark"
        @remind="remind"
        @quote="inOther(() => view?.quote($event))"
        @member="inOther(() => member($event))"
        @channel="inOther(() => openLink($event))"
      />
    </aside>
    <div v-if="network && chat && membersOpen" id="pane-members" ref="members" class="people">
      <PaneResize v-if="!overlayMembers && !split" pane="members" v-model="options.members" />
      <Members
        :key="chat.target"
        :members="chat.members"
        :nick="network.currentNick"
        :mobile="overlayMembers || split"
        @pick="member"
        @close="close"
      />
    </div>
    <PrivateNotes
      v-if="panel?.type === 'notes'"
      :networks="networks"
      @close="close"
      @open="
        (note) => {
          navigate({ networkId: note.networkId, target: note.target })
          if (note.messageId) void openMessage(note.messageId)
        }
      "
    />
    <AwaySummary
      v-else-if="panel?.type === 'summary'"
      :networks="networks"
      @choose="navigate"
      @jump="jump"
      @close="close"
    />
    <WatchPanel
      v-else-if="panel?.type === 'watches'"
      ref="watchPanel"
      :source="watches"
      :networks="networks"
      :active="active"
      :view="panel.view"
      @close="close"
      @jump="jump"
      @choose="navigate"
    />
    <CatchUp
      @summary="show({ type: 'summary' })"
      @notes="show({ type: 'notes' })"
      @save-search="show({ type: 'watches', view: { search: $event } })"
      v-else-if="panel?.type === 'catchup' || panel?.type === 'search'"
      :networks="networks"
      :list="list"
      ref="catchUp"
      :revision="revision"
      @quote="jump($event, true)"
      :search="panel.type === 'search'"
      :problem="readingProblem"
      @jump="jump"
      @bookmark="bookmark"
      @remind="remind"
      @handle="(message, handled) => updateList(message.id, { handled })"
      @close="close"
    />
    <HistoryPrivacy
      v-else-if="panel?.type === 'privacy' && network && chat"
      :network="network"
      :chat="chat"
      :message="panel.message"
      @close="close"
    />
    <ChannelStatistics
      v-else-if="
        panel?.type === 'statistics' &&
        active &&
        network &&
        chat?.kind === 'channel' &&
        !chat.history?.sensitive
      "
      :key="chatKey(active)"
      :address="active"
      :network-name="network.name"
      :enabled="!!chat.history?.permanent"
      @privacy="show({ type: 'privacy' })"
      @close="close"
    />
    <RoomSettings
      v-else-if="panel?.type === 'room' && active && network"
      :address="active"
      :name="active.target === '*' ? network.name : active.target"
      :options="rooms[chatKey(active)]"
      :epic="network.epic"
      :can-split="canSplit && !chat?.history?.sensitive"
      :sensitive="chat?.history?.sensitive"
      :previews="previewsAvailable && chat?.kind === 'query'"
      :channel="chat?.kind === 'channel'"
      :manage="
        !!(
          connected &&
          network.status === 'online' &&
          chat?.kind === 'channel' &&
          chat.joined &&
          !chat.history?.sensitive
        )
      "
      @manage="show({ type: 'admin', id: network.id, target: active.target })"
      @privacy="show({ type: 'privacy' })"
      @statistics="show({ type: 'statistics' })"
      @previews="show({ type: 'previews' })"
      @save="saveRoom"
      @close="close"
      @insert="insert"
      @split="show({ type: 'split' })"
    />
    <Modal
      v-else-if="
        panel?.type === 'previews' &&
        network &&
        chat &&
        chat.kind !== 'server' &&
        !chat.history?.sensitive
      "
      title="Link previews"
      @close="close"
    >
      <div class="stack">
        <ChannelPreviews
          v-model="channelMode"
          detailed
          :preferences="preferences"
          :channel="chat.target"
          :network-name="network.name"
        />
        <div v-if="preferenceProblem" role="alert" class="alert">
          Settings not saved. {{ preferenceProblem }}
          <div class="actions">
            <button type="button" class="quiet" @click="discard">Discard</button>
            <button type="button" class="button" @click="retry">Retry</button>
          </div>
        </div>
        <div class="row">
          <span class="small grow" role="status">{{
            saving ? 'Saving…' : 'Applies across devices'
          }}</span>
          <button type="button" class="button primary" @click="close">Done</button>
        </div>
      </div>
    </Modal>
    <Drafts
      v-else-if="panel?.type === 'drafts'"
      :items="draftList"
      @choose="navigate"
      @discard="discardDraft"
      @close="close"
    />
    <Account
      v-else-if="panel?.type === 'signup' || panel?.type === 'login'"
      :mode="panel.type"
      :nick="network?.currentNick"
      @session="onSession"
      @close="close"
    />
    <Modal
      v-else-if="panel?.type === 'logout'"
      title="Sign out"
      size="small"
      @close="!leaving && close()"
    >
      <div class="stack">
        <p>
          Sign out of <strong>{{ hosted?.account }}</strong> in this browser and stay connected to
          IRC. Your other devices stay signed in.
        </p>
        <p>Disconnecting signs out every device and stops IRC until you sign in again.</p>
        <p v-if="leaveError" class="alert" role="alert">{{ leaveError }}</p>
        <button type="button" class="button primary" :disabled="leaving" @click="logout()">
          Sign out
        </button>
        <button type="button" class="button" :disabled="leaving" @click="logout(true)">
          Disconnect &amp; sign out
        </button>
      </div>
    </Modal>
    <Settings
      v-else-if="panel?.type === 'settings'"
      :hosting="hosting && !hosted"
      @signup="show({ type: 'signup' })"
      @login="show({ type: 'login' })"
      @leave="leave"
      :leaving="leaving"
      :leave-error="leaveError"
      :page="panel.page"
      :restore="panel.restore"
      :open-hosting="panel.hosting"
      @continue-hosting="continueHosting"
      :connected="connected"
      @open="settingsPage"
      v-model:channel-mode="channelMode"
      :networks="networks"
      :network="network"
      :muted-nicks="mutedNicks"
      @mute="mute"
      :saving="saving"
      :save-error="preferenceProblem"
      @retry="retry"
      @discard="discard"
      :channel="chat?.kind === 'channel' ? chat.target : undefined"
      :theme-name="safe ? 'Safe colors' : library?.selected === 'system' ? 'System' : applied.name"
      :model-value="preferences"
      @close="close"
      @session="onSession"
    >
      <template #layouts>
        <WorkspaceLayouts
          v-model:focus="focusMode"
          v-model:members="preferences.members"
          :networks="networks"
          :active="active"
          :watching="watchAddress"
          :layouts="layouts"
          :options="options"
          :temporary="temporary"
          @replace="replace"
          @restore="restoreLayout"
          @close="close"
        />
      </template>
    </Settings>
    <ScriptEditor
      v-else-if="panel?.type === 'scripts' && scriptsAvailable"
      ref="scriptEditor"
      @choose="navigate"
      :scripts="state.scripts"
      :networks="state.networks"
      :network-id="network?.id"
      @close="close"
    />
    <Modal
      v-else-if="panel?.type === 'network' && (!panel.id || modalNetwork)"
      :title="panel.id ? 'Network settings' : 'Add network'"
      @close="close"
    >
      <NetworkForm v-if="modalNetwork" :network="modalNetwork" @close="close" @saved="saved" />
      <NetworkProfiles
        v-else
        :hosting="hosting"
        :networks="networks"
        @manage="manageHosting"
        @close="close"
        @saved="saved"
      />
    </Modal>
    <QuickSwitch
      v-else-if="panel?.type === 'switch' || panel?.type === 'split'"
      :key="panel.type"
      :hosted="hosted"
      :networks="networks"
      :alerts="alerts.byChat"
      :active="active"
      :epic="network?.epic"
      :recent="recent"
      :can-split="canSplit"
      :split="panel.type === 'split'"
      @action="action"
      @insert="insert"
      @choose="panel?.type === 'split' ? watchRoom($event) : navigate($event)"
      @close="close"
    />
    <NetworkTools
      v-else-if="
        panel?.type === 'admin' &&
        modalNetwork &&
        (!panel.target || (adminChat?.joined && !adminChat.history?.sensitive))
      "
      ref="administration"
      :network="modalNetwork"
      :chat="adminChat"
      :initial-nick="panel.nick"
      :connected="connected"
      @close="close"
      @choose="target(modalNetwork.id, false, $event)"
    />
    <TargetDialog
      v-else-if="panel?.type === 'target' && modalNetwork"
      :query="panel.query"
      :initial="panel.initial"
      :network-name="modalNetwork.name"
      :online="connected && modalNetwork.status === 'online'"
      @browse="show({ type: 'admin', id: modalNetwork.id })"
      :open-target="requestTarget"
      @opened="openedTarget"
      @close="close"
    />
    <Modal
      v-else-if="panel?.type === 'member' && modalNetwork"
      :title="panel.nick"
      size="medium"
      @close="close"
    >
      <MemberProfile
        ref="memberProfile"
        :connected="connected"
        :network="modalNetwork"
        :nick="panel.nick"
        :active="active"
        @choose="navigate"
        @channel="openLink($event, modalNetwork)"
        @jump="jump"
      >
        <p v-if="memberProblem" class="alert" role="alert">{{ memberProblem }}</p>
        <div class="action-list">
          <PrivateNote :item="{ networkId: panel.id, target: panel.nick, kind: 'nick' }" />
          <button
            v-for="command in modalNetwork.epic?.actions?.filter((a) => a.location === 'context')"
            :key="command.name"
            type="button"
            class="button"
            :title="'Insert /' + command.name"
            @click="insert('/' + command.name + ' ' + panel.nick)"
          >
            <Terminal /> EPIC5 · {{ command.label }}
          </button>
          <button v-if="hasMembers" type="button" class="button" @click="focusOn(panel.nick)">
            <Focus /> Focus conversation
          </button>
          <button
            v-if="
              hasMembers &&
              chat?.joined &&
              !chat.history?.sensitive &&
              connected &&
              modalNetwork.status === 'online' &&
              network?.id === panel.id
            "
            type="button"
            class="button"
            @click="show({ type: 'admin', id: panel.id, target: chat.target, nick: panel.nick })"
          >
            <Shield /> Moderate in {{ chat.target }}
          </button>
          <button type="button" class="button" @click="mute(panel.id, panel.nick, !memberMuted)">
            <Bell v-if="memberMuted" /><BellOff v-else />
            {{ memberMuted ? 'Unmute notifications' : 'Mute notifications' }}
          </button>
        </div>
        <div class="actions">
          <button type="button" class="button" @click="mention(panel.nick)">
            <AtSign /> Mention
          </button>
          <button type="button" class="button primary" @click="messageMember(panel.nick, panel.id)">
            <MessageCircle /> Message
          </button>
        </div>
      </MemberProfile>
    </Modal>
    <Modal
      v-else-if="panel && panel.type !== 'themes'"
      title="Network unavailable"
      size="small"
      @close="close"
      ><p>This network has been removed.</p></Modal
    >
    <ReminderDialog
      v-if="reminder"
      :message="reminder"
      :problem="readingProblem"
      :due="reminderTime"
      @close="dismissReminder"
      @schedule="schedule"
    />
    <Modal
      v-if="confirmation"
      size="small"
      :title="confirmation.title"
      :aria-describedby="confirmationText"
      @keydown.stop
      @close="confirmation.answer(false)"
    >
      <div class="stack">
        <p :id="confirmationText">{{ confirmation.message }}</p>
        <div class="actions">
          <button type="button" class="button" autofocus @click="confirmation.answer(false)">
            Cancel
          </button>
          <button
            type="button"
            class="button"
            :class="confirmation.danger ? 'danger' : 'primary'"
            @click="confirmation.answer(true)"
          >
            {{ confirmation.action }}
          </button>
        </div>
      </div>
    </Modal>
    <Teleport
      v-if="panel?.type === 'themes' || (panel?.type === 'settings' && panel.page === 'themes')"
      to="body"
    >
      <ThemeEditor
        :from-settings="panel.type === 'settings'"
        :library="library"
        :dark="dark"
        :safe="safe"
        :monospace="preferences.monospace"
        :loading="loading"
        :problem="problem"
        :save="save"
        @preview="preview = $event"
        @refresh="refresh"
        @back="settingsPage()"
        @close="close"
      />
    </Teleport>
  </div>
</template>

<style scoped>
.workspace {
  display: grid;
  grid-template-rows: minmax(0, 1fr);
  grid-template-columns: min(var(--sidebar-width), 32vw) minmax(0, 1fr);
  height: 100dvh;
  overflow: hidden;
  padding: env(safe-area-inset-top) env(safe-area-inset-right) 0 env(safe-area-inset-left);
  background: var(--chat-bg);
}
.skip {
  position: absolute;
  z-index: 3;
  top: calc(env(safe-area-inset-top) + 8px);
  left: calc(env(safe-area-inset-left) + 8px);
}
.skip:not(:focus-within) {
  clip-path: inset(50%);
}
.workspace.split {
  grid-template-columns:
    min(var(--sidebar-width), 22vw) minmax(380px, var(--primary-share, 1fr))
    minmax(300px, var(--watch-share, 1fr));
}
.workspace.focused {
  grid-template-columns: minmax(0, 1fr);
}
@media (min-width: 801px) {
  .nav,
  .watch {
    position: relative;
  }
}
@media (min-width: 1051px) {
  .expanded .people {
    position: relative;
  }
}
.watch {
  border-left: 1px solid var(--edge);
}
.watch-bar {
  padding: 0 12px;
  height: var(--header);
  border-bottom: 1px solid var(--line);
  background: var(--header-bg);
}
.split .people {
  position: fixed;
  right: 0;
  top: 0;
  bottom: 0;
  width: var(--members-width);
  z-index: 2;
}
.guest {
  padding: max(3px, env(safe-area-inset-top)) 12px 3px;
  font-size: 13px;
  background: var(--highlight);
  color: var(--selected-text);
}
.guest button {
  color: var(--mint);
  font-weight: 600;
}
.reminder {
  padding: 5px 14px;
  color: var(--mint);
  background: var(--highlight);
}
.workspace.expanded {
  grid-template-columns: min(var(--sidebar-width), 32vw) minmax(0, 1fr) min(
      var(--members-width),
      25vw
    );
}
.nav,
.people,
.stage {
  min-width: 0;
  min-height: 0;
}
.stage {
  display: flex;
  flex-direction: column;
}
.safe {
  background: #132c2a;
  color: #ebfffd;
  padding-inline: 15px;
  font:
    14px system-ui,
    sans-serif;
}
.safe .quiet {
  color: #72fed4;
  background: #132c2a;
}
.connection {
  color: var(--gold);
  background: color-mix(in srgb, var(--gold) 12%, var(--chat-bg));
  padding: 5px 15px;
  font-size: 14px;
}
.connection button {
  color: var(--text);
}
.scrim {
  position: fixed;
  inset: 0;
  background: #05090f99;
  z-index: 1;
}
.first-run {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
}
.first-run header .wordmark {
  font-size: clamp(15px, 5vw, 21px);
}
.first-run header {
  background: var(--header-bg);
  gap: 4px;
  height: var(--header);
  padding: 0 12px;
  border-bottom: 1px solid var(--line);
}
.setup {
  flex: 1;
  display: flex;
  overflow: auto;
  min-height: 0;
  padding: 28px;
}
.setup > div {
  margin: auto;
  border: 1px solid var(--edge);
  border-radius: calc(var(--round) * 1.8);
  overflow: hidden;
  background: var(--panel);
  box-shadow: var(--shadow);
  width: min(100%, 490px);
}
.landscape {
  height: clamp(76px, 100dvh - 744px, 165px);
  background: #11131e url('/stage.webp') center 43% / cover;
}
/* Keep the connection action in reach on a laptop or phone. */
@media (max-height: 960px) {
  .setup > div:has(form) .landscape {
    display: none;
  }
  .setup > div:has(form) .setup-form {
    padding-block: 14px;
  }
  .setup:has(form) {
    padding-block: 8px;
  }
}
.setup-form {
  padding: 26px 35px 32px;
}
@media (max-height: 810px) {
  .setup {
    padding-block: 12px;
  }
  .setup-form {
    padding-block: 15px;
  }
}
@media (max-width: 1050px) {
  .people {
    position: fixed;
    z-index: 2;
    right: env(safe-area-inset-right);
    inset-block: env(safe-area-inset-top) 0;
    width: min(308px, 84vw);
  }
}
@media (max-width: 800px) {
  .workspace {
    position: fixed;
    inset-inline: 0;
    top: var(--mobile-top, 0px);
    height: var(--mobile-height, 100dvh);
    --safe-top: max(0px, calc(env(safe-area-inset-top) - var(--mobile-top, 0px)));
    padding-top: var(--safe-top);
    grid-template-columns: minmax(0, 1fr);
  }
  /* Keep drawers inside the visible workspace when filtering with a keyboard open. */
  .nav,
  .people {
    position: absolute;
    inset-block: var(--safe-top) 0;
  }
  .nav {
    z-index: 2;
    left: env(safe-area-inset-left);
    width: min(300px, 84vw);
  }
  .nav[inert] {
    transform: translateX(calc(-100% - env(safe-area-inset-left)));
    visibility: hidden;
  }
  .scrim[inert] {
    opacity: 0;
    visibility: hidden;
  }
  @media (prefers-reduced-motion: no-preference) {
    .nav,
    .scrim {
      --slide: 220ms cubic-bezier(0.2, 0.8, 0.2, 1);
      transition:
        transform var(--slide),
        opacity var(--slide),
        visibility 0s;
    }
    /* Disable interaction immediately, but keep painting until the slide ends. */
    .nav[inert],
    .scrim[inert] {
      transition-delay: 0s, 0s, 220ms;
    }
  }
  .setup {
    padding: 16px;
  }
  .setup-form {
    padding: 22px;
  }
  .landscape {
    height: clamp(72px, 100dvh - 770px, 151px);
    background-position: center 49%;
  }
}
@media (max-width: 430px) {
  .setup {
    padding: 0;
  }
  .setup > div {
    border: none;
    border-radius: 0;
    margin-top: 0;
    background: var(--chat-bg);
    box-shadow: none;
  }
  .landscape {
    height: clamp(72px, 100dvh - 740px, 139px);
  }
}
</style>
