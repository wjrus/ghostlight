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
  Keyboard,
  LogOut,
  PanelsTopLeft,
  Palette,
} from '@lucide/vue'
import { ref, useId } from 'vue'
import type { ChannelPreviewMode, Network, Session } from '../../../contract.ts'
import { post, errorText } from '../api.ts'
import type { Preferences } from '../preferences.ts'
import Modal from './Modal.vue'
import ChannelPreviews from './ChannelPreviews.vue'
import MutedSenders from './MutedSenders.vue'
import SecretField from './SecretField.vue'

defineProps<{
  themeName: string
  channel?: string
  networks: Network[]
  network?: Network
  mutedNicks: Record<string, string[]>
  saving: boolean
  saveError: string
}>()
const preferences = defineModel<Preferences>({ required: true })
const channelMode = defineModel<ChannelPreviewMode>('channelMode', { required: true })
const emit = defineEmits<{
  mute: [networkId: string, nick: string, muted: boolean]
  close: []
  themes: []
  layouts: []
  uploads: []
  pastes: []
  health: []
  security: []
  backup: []
  session: [session: Session]
  retry: []
  discard: []
}>()
const currentPassword = ref('')
const password = ref('')
const confirmation = ref('')
const busy = ref(false)
const error = ref('')
const changed = ref(false)
const privacyNote = useId()
const notifications = 'Notification' in window
const shortcutsOpen = ref(false)

async function enableAlerts() {
  error.value = ''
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
  error.value = 'Allow notifications in your browser’s site settings to enable alerts.'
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
  <Modal title="Settings" @close="emit('close')">
    <div class="stack preferences">
      <div class="action-list destinations">
        <button type="button" class="button" @click="emit('themes')">
          <Palette /> Themes <span class="small truncate">{{ themeName }}</span>
        </button>
        <button type="button" class="button" @click="emit('layouts')">
          <PanelsTopLeft /> Workspace layouts
        </button>
        <button type="button" class="button" @click="emit('uploads')">
          <Images /> Uploaded media
        </button>
        <button type="button" class="button" @click="emit('pastes')">
          <ClipboardList /> Shared pastes
        </button>
        <button type="button" class="button" @click="emit('backup')">
          <Archive /> Backup and restore
        </button>
        <button type="button" class="button" @click="emit('security')">
          <ShieldCheck /> Account security
        </button>
        <button type="button" class="button" @click="emit('health')">
          <Activity /> System health
        </button>
      </div>
      <div v-if="saveError" class="alert" role="alert">
        Settings not saved. {{ saveError }}
        <div class="actions">
          <button type="button" class="button" @click="emit('discard')">Discard changes</button>
          <button type="button" class="button primary" @click="emit('retry')">Retry</button>
        </div>
      </div>
      <div class="row">
        <h3 class="eyebrow grow">Across devices</h3>
        <span class="small" role="status">{{ saving ? 'Saving…' : '' }}</span>
      </div>
      <MutedSenders
        v-if="networks.length"
        :networks="networks"
        :initial="network?.id"
        :muted-nicks="mutedNicks"
        @mute="(networkId, nick, muted) => emit('mute', networkId, nick, muted)"
      />
      <ChannelPreviews
        v-if="network && channel"
        v-model="channelMode"
        :preferences="preferences"
        :channel="channel"
        :network-name="network.name"
      />
      <label class="check"
        ><input v-model="preferences.seconds" type="checkbox" /> Show seconds in timestamps</label
      >
      <label class="check">
        <input v-model="preferences.collapseActivity" type="checkbox" />
        Collapse channel activity
      </label>
      <div class="previews">
        <h3 class="eyebrow">Preview defaults</h3>
        <label class="check">
          <input
            v-model="preferences.linkPreviews"
            type="checkbox"
            :aria-describedby="privacyNote"
          />
          Show link previews
        </label>
        <label class="check">
          <input v-model="preferences.imagePreviews" type="checkbox" /> Show image and video
          previews
        </label>
        <label class="check external">
          <input
            v-model="preferences.externalPreviews"
            type="checkbox"
            :disabled="!preferences.imagePreviews"
            :aria-describedby="privacyNote"
          />
          Preview external images and videos
        </label>
        <label class="check">
          <input
            v-model="preferences.previewsCollapsed"
            type="checkbox"
            :aria-describedby="privacyNote"
          />
          Start previews collapsed
        </label>
        <p :id="privacyNote" class="small">
          External sites see the Ghostlight server’s IP address when it loads a preview. Collapsed
          previews load only when you open them.
        </p>
      </div>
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
          On a phone, swipe left in the message list for the next chat or right for the previous
          one. Sensitive chats are skipped.
        </p>
      </div>
      <PresenceControls v-if="network" :network="network" />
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
          Gives you time to cancel a message or image. EPIC5 commands run immediately.
        </p>
      </div>
      <label class="check"
        ><input v-model="preferences.monospace" type="checkbox" /> Force monospace chat on this
        browser</label
      >
      <label class="check"
        ><input v-model="preferences.members" type="checkbox" /> Show members on wide screens</label
      >
      <div v-if="notifications" class="row">
        <Bell />
        <div class="grow">
          <div class="label">Desktop notifications</div>
          <p class="small">While Ghostlight is open. Background alerts take precedence.</p>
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
      <PushSettings />
      <details @toggle="shortcutsOpen = ($event.target as HTMLDetailsElement).open">
        <summary><Keyboard /> Keyboard shortcuts</summary>
        <ShortcutSettings v-if="shortcutsOpen" />
        <h3 class="eyebrow">Editor and EPIC5 shortcuts</h3>
        <dl>
          <dt>Complete a nick or command</dt>
          <dd><kbd>Tab</kbd></dd>
          <dt>Input history</dt>
          <dd><kbd>↑ / ↓</kbd></dd>
          <dt>Bold, italic or underline</dt>
          <dd><kbd>⌘ / Ctrl</kbd> <kbd>B / I / U</kbd></dd>
          <dt>EPIC5 commands</dt>
          <dd><kbd>Alt</kbd> <kbd>Shift</kbd> <kbd>1–9</kbd></dd>
          <dt>Save a script</dt>
          <dd><kbd>⌘ / Ctrl</kbd> <kbd>S</kbd></dd>
        </dl>
      </details>
      <details>
        <summary><KeyRound /> Change password</summary>
        <form class="stack" @submit.prevent="submit(false)">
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
      <div class="row">
        <div class="small grow">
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
        <button type="button" class="button" :disabled="busy" @click="submit(true)">
          <LogOut /> Sign out
        </button>
      </div>
    </div>
  </Modal>
</template>

<style scoped>
.preferences {
  gap: 17px;
  grid-template-columns: minmax(0, 1fr);
}
.destinations .small {
  margin-inline-start: auto;
}
.row select {
  width: clamp(132px, 50%, 174px);
}
.previews {
  display: grid;
  gap: 10px;
}
.previews .external {
  margin-left: 26px;
}
.previews p {
  margin: -4px 0 0 26px;
}
details {
  border-top: 1px solid var(--line);
  padding-top: 16px;
}
:deep(summary) {
  display: flex;
  align-items: center;
  gap: 10px;
  padding-inline-end: 0.25em;
  font-size: 15px;
}
:deep(summary)::-webkit-details-marker {
  display: none;
}
:deep(summary)::after {
  content: '+';
  margin-left: auto;
}
:deep(details[open] summary)::after {
  content: '−';
}
:deep(details[open] summary) {
  color: var(--mint);
  margin-bottom: 15px;
}
details h3 {
  margin: 18px 0 10px;
}
dl {
  display: grid;
  grid-template-columns: 1fr auto;
  align-items: center;
  font-size: 14px;
  color: var(--subtle);
  gap: 13px;
}
dd {
  text-align: right;
}
</style>
