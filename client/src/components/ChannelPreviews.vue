<script setup lang="ts">
import {
  Images,
  Info,
  Link2,
  MousePointerClick,
  PanelsTopLeft,
  SlidersHorizontal,
} from '@lucide/vue'
import { useId } from 'vue'
import type { ChannelPreviewMode } from '../../../contract.ts'
import { channelPreferences } from '../channel-previews.ts'
import type { Preferences } from '../preferences.ts'

const props = defineProps<{
  channel: string
  networkName: string
  preferences: Preferences
  detailed?: boolean
}>()
const selected = defineModel<ChannelPreviewMode>({ required: true })
const group = useId()
const choices = [
  { mode: 'default', label: 'Account defaults', icon: SlidersHorizontal },
  { mode: 'expanded', label: 'Expand automatically', icon: PanelsTopLeft },
  { mode: 'media', label: 'Media only', icon: Images },
  { mode: 'collapsed', label: 'Click to expand', icon: MousePointerClick },
  { mode: 'off', label: 'Off', icon: Link2 },
] as const

function describe(mode: ChannelPreviewMode) {
  const prefs = channelPreferences(props.preferences, mode)
  if (mode === 'off') return 'Keep links clickable without loading previews.'
  if (!prefs.imagePreviews && !prefs.linkPreviews)
    return mode === 'media'
      ? 'Media previews are off in Settings → Previews. No page cards.'
      : 'Show plain links only.'
  const media = prefs.externalPreviews ? 'images and videos' : 'uploads'
  let content = media
  if (prefs.linkPreviews) {
    if (!prefs.imagePreviews) content = 'text-only page cards'
    else
      content = prefs.externalPreviews
        ? 'page cards, images and videos'
        : 'text-only cards and uploads'
  }
  if (mode === 'default')
    return `Your account shows ${content} ${prefs.previewsCollapsed ? 'on demand' : 'automatically'}.`
  const action = prefs.previewsCollapsed
    ? `Load ${content} only when opened.`
    : `Show ${content} as you scroll.`
  return mode === 'media' ? action + ' Skip page cards.' : action
}
</script>

<template>
  <div class="channel-previews" :class="{ detailed }">
    <div class="scope">
      <strong
        ><template v-if="!detailed">Link previews in </template><bdi>{{ channel }}</bdi></strong
      >
      <span class="small"
        >on <bdi>{{ networkName }}</bdi></span
      >
    </div>
    <div role="radiogroup" class="choices" :aria-label="'Link previews in ' + channel">
      <label
        v-for="choice in choices"
        :key="choice.mode"
        :class="{ selected: selected === choice.mode }"
      >
        <component v-if="detailed" :is="choice.icon" aria-hidden="true" />
        <input
          v-model="selected"
          type="radio"
          :name="group"
          :value="choice.mode"
          :aria-labelledby="group + choice.mode"
          :aria-describedby="group + choice.mode + '-help'"
        />
        <span class="grow">
          <span :id="group + choice.mode">{{ choice.label }}</span>
          <span :id="group + choice.mode + '-help'" class="small" :class="{ 'sr-only': !detailed }">
            {{ describe(choice.mode) }}
          </span>
        </span>
      </label>
    </div>
    <p v-if="detailed" class="small privacy">
      <Info aria-hidden="true" />
      <span
        >External sites see the Ghostlight server’s IP address when it loads a preview. Media
        permissions follow your account settings.</span
      >
    </p>
    <p v-else class="small" aria-hidden="true">{{ describe(selected) }}</p>
  </div>
</template>

<style scoped>
.channel-previews {
  min-width: 0;
  overflow-wrap: anywhere;
  display: grid;
  gap: 9px;
}
.channel-previews:not(.detailed) {
  padding: 12px 14px;
  border: 1px solid var(--line);
  border-radius: var(--round);
  background: var(--raised);
}
.scope {
  display: flex;
  gap: 2px 5px;
  align-items: baseline;
  flex-wrap: wrap;
  color: var(--ink);
}
.scope strong {
  font-weight: 600;
}
.choices {
  display: grid;
  grid-template-columns: minmax(0, 1.6fr) minmax(0, 1fr);
  column-gap: 7px;
}
label {
  display: flex;
  gap: 8px;
  align-items: center;
  cursor: pointer;
  font-size: 14px;
  min-height: 33px;
  color: var(--text);
}
label:hover,
.selected {
  color: var(--ink);
}
label:first-child {
  grid-column: 1 / -1;
}
input {
  margin: 0;
  width: 16px;
  height: 16px;
  cursor: pointer;
  accent-color: var(--mint);
  flex: none;
}
.detailed {
  gap: 15px;
}
.detailed .scope strong {
  font-size: 17px;
}
.detailed .choices {
  grid-template-columns: minmax(0, 1fr);
  border: 1px solid var(--line);
  border-radius: var(--round);
  overflow: hidden;
}
.detailed label {
  padding: 12px 14px;
  gap: 13px;
  font-weight: 500;
  font-size: 15px;
}
.detailed label + label {
  border-top: 1px solid var(--line);
}
.detailed label:hover {
  background: var(--raised);
}
.detailed label.selected {
  background: color-mix(in srgb, var(--mint) 9%, var(--panel));
  box-shadow: inset 3px 0 var(--mint);
}
.detailed label .small {
  display: block;
  margin-top: 2px;
  font-weight: 400;
}
.detailed input {
  order: 1;
}
.lucide {
  color: var(--muted);
}
.selected .lucide {
  color: var(--mint);
}
.privacy {
  display: flex;
  gap: 9px;
  align-items: flex-start;
}
.privacy .lucide {
  width: 16px;
  margin-top: 1px;
}
@media (pointer: coarse) {
  label {
    min-height: 42px;
  }
}
@media (max-width: 370px) {
  .choices {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
