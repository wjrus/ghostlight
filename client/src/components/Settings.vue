<script lang="ts">
const pages = {
  themes: { title: 'Themes', section: 'appearance' },
  layouts: { title: 'Workspace layouts', section: 'appearance' },
  uploads: { title: 'Uploaded media', section: 'files' },
  pastes: { title: 'Shared pastes', section: 'files' },
  backup: { title: 'Backup and restore', section: 'system' },
  health: { title: 'System health', section: 'system' },
  security: { title: 'Account security', section: 'account' },
} as const
export type SettingsPage = keyof typeof pages
</script>

<script setup lang="ts">
import ShortcutSettings from './ShortcutSettings.vue'
import { swipeMode } from '../useMobile.ts'
import { sendDelay } from '../useDelivery.ts'
import PresenceControls from './PresenceControls.vue'
import PushSettings from './PushSettings.vue'
import {
  Activity,
  ShieldCheck,
  Archive,
  Bell,
  ClipboardList,
  Images,
  KeyRound,
  ChevronRight,
  LogOut,
  PanelsTopLeft,
  Palette,
} from '@lucide/vue'
import { computed, nextTick, ref, shallowRef, useId, watch } from 'vue'
import type { ChannelPreviewMode, Network, Session } from '../../../contract.ts'
import { post, errorText } from '../api.ts'
import { canUse, useStage } from '../useStage.ts'
import type { Preferences } from '../preferences.ts'
import UploadedMedia from './UploadedMedia.vue'
import PastesManager from './PastesManager.vue'
import BackupDialog from './BackupDialog.vue'
import AccountSecurity from './AccountSecurity.vue'
import HostingSettings from './HostingSettings.vue'
import GuideLink from './GuideLink.vue'
import FriendsSettings from './FriendsSettings.vue'
import PublicAccounts from './PublicAccounts.vue'
import SystemHealth from './SystemHealth.vue'
import Modal from './Modal.vue'
import ChannelPreviews from './ChannelPreviews.vue'
import MutedSenders from './MutedSenders.vue'
import SettingsSections from './SettingsSections.vue'
import SecretField from './SecretField.vue'

const props = defineProps<{
  hosting?: boolean
  openHosting?: boolean
  leaving?: boolean
  leaveError?: string
  page?: SettingsPage
  restore?: boolean
  connected: boolean
  themeName: string
  channel?: string
  networks: Network[]
  network?: Network
  mutedNicks: Record<string, string[]>
  saving: boolean
  saveError: string
}>()
const preferences = defineModel<Preferences>({ required: true })
const hosted = useStage()
const uploads = computed(() => canUse(hosted.value, 'uploads'))
const pastes = computed(() => canUse(hosted.value, 'pastes'))
const push = computed(() => canUse(hosted.value, 'push'))
const channelMode = defineModel<ChannelPreviewMode>('channelMode', { required: true })
const emit = defineEmits<{
  mute: [networkId: string, nick: string, muted: boolean]
  close: []
  open: [page?: SettingsPage]
  session: [session: Session]
  signup: []
  login: []
  leave: []
  retry: []
  discard: []
  continueHosting: []
}>()
const backup = ref<InstanceType<typeof BackupDialog>>()
const locked = computed(() => !!backup.value?.busy)
const sections = ref<InstanceType<typeof SettingsSections>>()
const manageButton = shallowRef<HTMLElement>()
let opener: HTMLElement | undefined

function open(page: SettingsPage, event: MouseEvent) {
  opener = event.currentTarget as HTMLElement
  emit('open', page)
}

function manage(page: 'uploads' | 'pastes' | 'backup', button: HTMLElement) {
  manageButton.value = button
  emit('open', page)
}

function leave() {
  if (locked.value) return
  manageButton.value = undefined
  opener = undefined
  emit('open')
}

function back() {
  if (locked.value) return
  emit('open', manageButton.value ? 'health' : undefined)
}

watch([uploads, pastes], () => {
  if ((props.page === 'uploads' && !uploads.value) || (props.page === 'pastes' && !pastes.value))
    leave()
})

// Return to the exact control that opened the page, including after a theme preview.
watch(
  () => props.page,
  async (page) => {
    if (page === 'health' && manageButton.value) {
      const button = manageButton.value
      manageButton.value = undefined
      await nextTick()
      button.focus()
    } else if (!page) {
      await nextTick()
      if (opener) opener.focus()
      else sections.value?.focusSection()
    }
  },
)

const currentPassword = ref('')
const password = ref('')
const confirmation = ref('')
const busy = ref(false)
const error = ref('')
const changed = ref(false)
const privacyNote = useId()
const notifications = 'Notification' in window
const notificationError = ref('')

async function enableAlerts() {
  notificationError.value = ''
  if (preferences.value.notify) {
    preferences.value.notify = false
    return
  }
  try {
    if ((await Notification.requestPermission()) === 'granted') {
      preferences.value.notify = true
      return
    }
  } catch {
    // Display the permission guidance below.
  }
  notificationError.value = 'Allow notifications in your browser’s site settings to enable alerts.'
}

async function submit(logout: boolean) {
  if (busy.value) return
  error.value = ''
  changed.value = false
  if (!logout && password.value !== confirmation.value) {
    error.value = 'The new passwords don’t match.'
    return
  }
  busy.value = true
  try {
    const session = logout
      ? await post('logout')
      : await post('password', { currentPassword: currentPassword.value, password: password.value })
    emit('session', session)
    currentPassword.value = password.value = confirmation.value = ''
    changed.value = !logout
  } catch (reason) {
    error.value = errorText(reason)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <Modal
    :title="page ? pages[page].title : 'Settings'"
    :back-to="page ? (manageButton ? 'System health' : 'Settings') : undefined"
    :suspended="page === 'themes'"
    size="settings"
    @back="back"
    @close="!locked && emit('close')"
  >
    <template #status>
      <span class="small" role="status">{{ saving ? 'Saving…' : '' }}</span>
    </template>
    <SettingsSections
      ref="sections"
      :initial="page ? pages[page].section : openHosting && hosting ? 'hosting' : 'appearance'"
      :detail="!!page"
      :locked="locked"
      :hosting="hosting"
      @leave="leave"
    >
      <template #detail>
        <div
          v-if="page === 'health' || manageButton"
          v-show="page === 'health'"
          class="settings-content"
        >
          <SystemHealth
            :active="page === 'health'"
            :networks="networks"
            :connected="connected"
            @manage="manage"
          />
        </div>
        <div v-if="page && page !== 'health'" :key="page" class="settings-content">
          <UploadedMedia v-if="page === 'uploads' && uploads" />
          <PastesManager v-else-if="page === 'pastes' && pastes" />
          <AccountSecurity v-else-if="page === 'security'" />
          <BackupDialog
            v-else-if="page === 'backup'"
            ref="backup"
            :restore="restore"
            @close="emit('close')"
          />
          <slot v-else-if="page === 'layouts'" name="layouts" />
        </div>
      </template>
      <template #problem>
        <div v-if="saveError" class="alert problem" role="alert">
          Settings not saved. {{ saveError }}
          <div class="actions">
            <button type="button" class="button" @click="emit('discard')">Discard changes</button>
            <button type="button" class="button primary" @click="emit('retry')">Retry</button>
          </div>
        </div>
      </template>

      <template #appearance>
        <div class="group">
          <h3 class="eyebrow">Workspace</h3>
          <div class="destinations">
            <button type="button" class="button" @click="open('themes', $event)">
              <Palette /><span class="grow">Themes</span>
              <span class="small truncate">{{ themeName }}</span>
              <ChevronRight aria-hidden="true" />
            </button>
            <button type="button" class="button" @click="open('layouts', $event)">
              <PanelsTopLeft /><span class="grow">Workspace layouts</span>
              <ChevronRight aria-hidden="true" />
            </button>
          </div>
        </div>
        <div class="group">
          <h3 class="eyebrow">Across devices</h3>
          <label class="option">
            Show seconds in timestamps
            <input v-model="preferences.seconds" type="checkbox" />
          </label>
          <label class="option">
            Collapse channel activity
            <input v-model="preferences.collapseActivity" type="checkbox" />
          </label>
        </div>
        <div class="group">
          <h3 class="eyebrow">This browser</h3>
          <label class="option">
            Force monospace chat
            <input v-model="preferences.monospace" type="checkbox" />
          </label>
          <label class="option">
            Show members on wide screens
            <input v-model="preferences.members" type="checkbox" />
          </label>
        </div>
      </template>

      <template #chat>
        <h3 class="eyebrow">This browser</h3>
        <div class="field">
          <label class="row">
            <span class="grow">Swipe between chats</span>
            <select v-model="swipeMode" aria-label="Swipe between chats">
              <option value="off">Off</option>
              <option value="all">All chats</option>
              <option value="unread">Unread only</option>
            </select>
          </label>
          <p class="small">
            On phones, swipe left for the next chat or right for the previous one. Skips sensitive
            chats.
          </p>
        </div>
        <div class="field">
          <label class="row">
            <span class="grow">Send delay</span>
            <select v-model="sendDelay" aria-label="Send delay">
              <option :value="0">Off</option>
              <option v-for="seconds in [3, 5, 10]" :value="seconds" :key="seconds">
                {{ seconds }} seconds
              </option>
            </select>
          </label>
          <p class="small">
            Cancel a message or image before it sends. EPIC5 commands run immediately.
          </p>
        </div>
        <PresenceControls v-if="network" :network="network" />
      </template>

      <template #previews>
        <div class="group">
          <h3 class="eyebrow">Preview defaults · Across devices</h3>
          <label class="option">
            Show link previews
            <input
              v-model="preferences.linkPreviews"
              type="checkbox"
              :aria-describedby="privacyNote"
            />
          </label>
          <label class="option">
            Show image and video previews
            <input v-model="preferences.imagePreviews" type="checkbox" />
          </label>
          <label class="option external">
            Preview external images and videos
            <input
              v-model="preferences.externalPreviews"
              type="checkbox"
              :disabled="!preferences.imagePreviews"
              :aria-describedby="privacyNote"
            />
          </label>
          <label class="option">
            Start previews collapsed
            <input
              v-model="preferences.previewsCollapsed"
              type="checkbox"
              :aria-describedby="privacyNote"
            />
          </label>
          <p :id="privacyNote" class="small">
            External sites see the Ghostlight server’s IP address when it loads a preview. Collapsed
            previews load only when you open them.
          </p>
        </div>
        <ChannelPreviews
          v-if="network && channel"
          v-model="channelMode"
          :preferences="preferences"
          :channel="channel"
          :network-name="network.name"
        />
      </template>

      <template #notifications>
        <h3 class="eyebrow">This browser</h3>
        <div v-if="notifications" class="row">
          <Bell />
          <div class="grow">
            <div class="label">Desktop notifications</div>
            <p class="small">
              While Ghostlight is open.<template v-if="push">
                Background alerts take precedence.</template
              >
            </p>
          </div>
          <button
            type="button"
            class="button"
            :aria-pressed="preferences.notify"
            @click="enableAlerts"
          >
            {{ preferences.notify ? 'Disable' : 'Enable' }}
          </button>
        </div>
        <p v-if="notificationError" role="alert" class="alert">{{ notificationError }}</p>
        <PushSettings v-if="push" />
        <GuideLink v-if="!hosted || hosted.website" topic="mobile"
          >Use Ghostlight on your phone</GuideLink
        >
        <h3 v-if="networks.length" class="eyebrow">Across devices</h3>
        <MutedSenders
          v-if="networks.length"
          :networks="networks"
          :initial="network?.id"
          :muted-nicks="mutedNicks"
          @mute="(networkId, nick, muted) => emit('mute', networkId, nick, muted)"
        />
      </template>

      <template #shortcuts="{ active }">
        <ShortcutSettings v-if="active" />
      </template>

      <template #files>
        <div class="group">
          <h3 class="eyebrow">Shared files</h3>
          <div class="destinations">
            <button v-if="uploads" type="button" class="button" @click="open('uploads', $event)">
              <Images /><span class="grow">Uploaded media</span>
              <ChevronRight aria-hidden="true" />
            </button>
            <button v-if="pastes" type="button" class="button" @click="open('pastes', $event)">
              <ClipboardList /><span class="grow">Shared pastes</span>
              <ChevronRight aria-hidden="true" />
            </button>
          </div>
          <GuideLink topic="media">Share photos and pastes</GuideLink>
        </div>
      </template>

      <template #hosting="{ active }">
        <h3 class="eyebrow">Start a server</h3>
        <HostingSettings
          v-if="active && hosting && !hosted"
          :setup="openHosting && !networks.some((item) => item.id === 'stage')"
          @continue="emit('continueHosting')"
        />
      </template>

      <template #friends="{ active }">
        <FriendsSettings v-if="active && hosting && !hosted" />
      </template>

      <template #moderation="{ active }">
        <PublicAccounts v-if="active && hosting && !hosted" />
      </template>

      <template #system>
        <div class="group">
          <h3 class="eyebrow">Maintenance</h3>
          <GuideLink topic="install">Installation and maintenance guide</GuideLink>
          <GuideLink v-if="!hosting" topic="host">Add community hosting</GuideLink>
          <div class="destinations">
            <button type="button" class="button" @click="open('backup', $event)">
              <Archive /><span class="grow">Backup and restore</span>
              <ChevronRight aria-hidden="true" />
            </button>
            <button type="button" class="button" @click="open('health', $event)">
              <Activity /><span class="grow">System health</span>
              <ChevronRight aria-hidden="true" />
            </button>
          </div>
        </div>
      </template>

      <template #account>
        <div v-if="hosted && !hosted.account" class="group">
          <h3 class="eyebrow">Guest session</h3>
          <p v-if="hosted.signup" class="note">
            Sign up to keep your chats and settings when you leave. Already have an account? Sign
            in.
          </p>
          <p v-else class="note">
            This server has paused new signups. Your guest session is temporary.
          </p>
          <div class="actions">
            <button class="button" type="button" @click="emit('login')">Sign in</button>
            <button
              v-if="hosted.signup"
              class="button primary"
              type="button"
              @click="emit('signup')"
            >
              Sign up
            </button>
          </div>
        </div>
        <div v-else class="group">
          <h3 class="eyebrow">Sign-in &amp; devices</h3>
          <p v-if="hosted" class="note">
            Signed in as <strong>{{ hosted.account }}</strong>. Your devices share one IRC
            connection.
          </p>
          <div class="destinations">
            <button type="button" class="button" @click="open('security', $event)">
              <ShieldCheck /><span class="grow">Account security</span>
              <ChevronRight aria-hidden="true" />
            </button>
          </div>
        </div>
        <details v-if="!hosted || hosted.account">
          <summary><KeyRound /> Change password</summary>
          <form v-if="!page" class="stack" @submit.prevent="submit(false)">
            <p v-if="hosted" class="note">Changing your password signs out all other devices.</p>
            <SecretField
              v-model="currentPassword"
              label="Current password"
              autocomplete="current-password"
              required
            />
            <SecretField
              v-model="password"
              label="New password"
              autocomplete="new-password"
              placeholder="At least 12 characters"
              minlength="12"
              required
            />
            <SecretField
              v-model="confirmation"
              label="Confirm new password"
              autocomplete="new-password"
              required
            />
            <button class="button primary" :disabled="busy">Change password</button>
          </form>
        </details>
        <p v-if="changed" class="success" role="status">Password changed.</p>
        <p v-if="error" class="alert" role="alert">{{ error }}</p>
        <div v-if="hosted">
          <p v-if="leaveError" class="alert" role="alert">{{ leaveError }}</p>
          <button type="button" class="button" :disabled="leaving" @click="emit('leave')">
            <LogOut /> {{ hosted.account ? 'Sign out options' : 'Leave' }}
          </button>
        </div>
        <div v-else>
          <button type="button" class="button" :disabled="busy" @click="submit(true)">
            <LogOut /> Sign out
          </button>
        </div>
        <div class="small credits">
          <strong
            ><a href="/ghostlight-license.txt" target="_blank" rel="noreferrer">Ghostlight</a> ·
            Powered by
            <a href="https://epicsol.org/" target="_blank" rel="noreferrer">EPIC5 3.0.3</a></strong
          >
          <p>
            Includes code from
            <a href="/the-lounge-license.txt" target="_blank" rel="noreferrer">The Lounge</a>
            and emoji names from
            <a href="/gemoji-license.txt" target="_blank" rel="noreferrer">gemoji</a>.
          </p>
        </div>
      </template>
    </SettingsSections>
  </Modal>
</template>

<style scoped>
.problem {
  margin: 12px 16px 0;
  max-height: 50%;
  overflow: auto;
}
.problem .actions {
  margin-top: 8px;
}
.group {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
}
.group h3 {
  margin-bottom: 9px;
}
.group + .group {
  padding-top: 18px;
  border-top: 1px solid var(--line);
}
.destinations {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 1px;
  background: var(--edge);
  border: 1px solid var(--edge);
  border-radius: var(--round);
}
.destinations .button {
  border: none;
  border-radius: 0;
  min-height: 47px;
  padding: 10px 13px;
  gap: 11px;
  text-align: start;
}
.destinations .button:first-child {
  border-top-left-radius: inherit;
  border-top-right-radius: inherit;
}
.destinations .button:last-child {
  border-bottom-left-radius: inherit;
  border-bottom-right-radius: inherit;
}
.destinations .small {
  max-width: 50%;
}
.destinations .lucide:last-child {
  color: var(--muted);
  width: 16px;
}
.option {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 39px;
  padding: 5px 0;
  font-size: 15px;
  cursor: pointer;
}
.option:hover {
  color: var(--ink);
}
.option.external {
  padding-inline-start: 20px;
  font-size: 14px;
}
.option:has(:disabled) {
  cursor: default;
  color: var(--muted);
}
@media (forced-colors: none) {
  .option input {
    appearance: none;
    width: 34px;
    height: 20px;
    border-radius: 12px;
    background: var(--input);
    border: 1px solid var(--control-edge);
    padding: 3px;
  }
  .option input::before {
    display: block;
    content: '';
    width: 12px;
    height: 12px;
    border-radius: 50%;
    background: var(--subtle);
  }
  .option input:checked {
    background: var(--mint);
    border-color: var(--mint);
  }
  .option input:checked::before {
    background: var(--mint-dark);
    margin-inline-start: auto;
  }
}
.field select {
  width: clamp(132px, 45%, 174px);
}
.credits {
  padding-top: 16px;
  border-top: 1px solid var(--line);
}
:deep(.settings-root details) {
  border-top: 1px solid var(--line);
  padding-top: 14px;
}
.eyebrow + :deep(details) {
  padding-top: 0;
  border: none;
}
:deep(.settings-root summary) {
  display: flex;
  align-items: center;
  gap: 10px;
  padding-inline-end: 0.25em;
  min-height: 32px;
  font-size: 15px;
}
:deep(.settings-root summary)::-webkit-details-marker {
  display: none;
}
:deep(.settings-root summary)::after {
  content: '+';
  margin-left: auto;
}
:deep(.settings-root details[open] summary)::after {
  content: '−';
}
:deep(.settings-root details[open] summary) {
  color: var(--mint);
  margin-bottom: 15px;
}
@media (pointer: coarse) {
  .option,
  :deep(.settings-root summary) {
    min-height: 44px;
  }
}
</style>
