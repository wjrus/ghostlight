<script setup lang="ts">
import {
  fonts,
  messageLayouts,
  ranges,
  type Theme,
  type ColorKey,
  type Metric,
  type Layout,
} from '../../../themes.ts'
import ThemeColor from './ThemeColor.vue'

const props = defineProps<{
  section: string
  theme: Theme
  editable: () => Theme
  monospace: boolean
}>()

const groups: { title: string; colors: [ColorKey, string][] }[] = [
  {
    title: 'Essentials',
    colors: [
      ['chat', 'Chat background'],
      ['text', 'Chat text'],
      ['accent', 'Accent'],
      ['onAccent', 'On accent'],
      ['sidebar', 'Sidebar'],
      ['members', 'Member list'],
      ['header', 'Chat header'],
      ['composer', 'Message input'],
    ],
  },
  {
    title: 'Messages',
    colors: [
      ['timestamp', 'Timestamps'],
      ['link', 'Links'],
      ['action', 'Actions'],
      ['event', 'Events'],
      ['output', 'EPIC5 output'],
      ['notice', 'Notices'],
      ['mention', 'Mention background'],
      ['mentionEdge', 'Mention border'],
    ],
  },
  {
    title: 'Interface',
    colors: [
      ['heading', 'Headings'],
      ['subtle', 'Secondary text'],
      ['muted', 'Muted text'],
      ['selection', 'Selected chat'],
      ['selectedText', 'Selection text'],
      ['badge', 'Unread badge'],
      ['onBadge', 'Unread count'],
      ['hover', 'Hover'],
      ['panel', 'Panels'],
      ['field', 'Input fields'],
      ['raised', 'Buttons'],
      ['line', 'Dividers'],
      ['edge', 'Borders'],
    ],
  },
  {
    title: 'Status',
    colors: [
      ['online', 'Online'],
      ['offline', 'Offline'],
      ['warning', 'Warnings'],
      ['danger', 'Errors'],
    ],
  },
]
const metrics: Record<Metric, [string, string]> = {
  fontSize: ['Chat text size', 'px'],
  lineHeight: ['Line height', '%'],
  timeSize: ['Timestamp size', 'px'],
  nickWeight: ['Nickname weight', ''],
  rowPadding: ['Message padding', 'px'],
  listPadding: ['List padding', 'px'],
  nickWidth: ['Nickname width', 'px'],
  sidebarWidth: ['Sidebar width', 'px'],
  membersWidth: ['Member list width', 'px'],
  radius: ['Corner radius', 'px'],
}
const textMetrics: Metric[] = ['fontSize', 'lineHeight', 'timeSize', 'nickWeight']
const layoutMetrics: Metric[] = [
  'rowPadding',
  'listPadding',
  'nickWidth',
  'sidebarWidth',
  'membersWidth',
  'radius',
]
const selectors = [
  { label: 'Chat font', key: 'chatFont', choices: fonts },
  { label: 'Interface font', key: 'uiFont', choices: fonts },
] as const

function chooseFont(key: 'chatFont' | 'uiFont', event: Event) {
  const font = (event.currentTarget as HTMLSelectElement).value
  if (Object.hasOwn(fonts, font)) props.editable().layout[key] = font as Layout['chatFont']
}

function resize(key: Metric, event: Event) {
  const value = (event.currentTarget as HTMLInputElement).valueAsNumber
  const [min, max] = ranges[key]
  if (Number.isInteger(value) && value >= min && value <= max) props.editable().layout[key] = value
}
</script>

<template>
  <div v-if="section === 'Colors'" class="stack">
    <section v-for="group in groups" :key="group.title">
      <h3 class="eyebrow">{{ group.title }}</h3>
      <div class="colors">
        <ThemeColor
          v-for="[key, label] in group.colors"
          :key="key"
          :title="label"
          :value="theme.colors[key]"
          @change="editable().colors[key] = $event"
        />
      </div>
    </section>
    <label class="check"
      ><input
        type="checkbox"
        :checked="theme.scheme === 'light'"
        @change="editable().scheme = theme.scheme === 'dark' ? 'light' : 'dark'"
      />
      Light browser controls</label
    >
  </div>
  <div v-else-if="section === 'Text' || section === 'Layout'" class="stack">
    <template v-if="section === 'Text'">
      <div class="settings">
        <label v-for="field in selectors" :key="field.key" class="field">
          <span>{{ field.label }}</span>
          <select
            :aria-label="field.label"
            :value="theme.layout[field.key]"
            @change="chooseFont(field.key, $event)"
          >
            <option v-for="(label, id) in field.choices" :key="id" :value="id">{{ label }}</option>
          </select>
        </label>
      </div>
      <p v-if="monospace" class="small">
        Settings → Appearance forces monospace chat in this browser.
      </p>
    </template>
    <template v-else>
      <div class="layouts" role="group" aria-label="Message layout">
        <button
          v-for="(label, id) in messageLayouts"
          :key="id"
          type="button"
          :aria-pressed="theme.layout.messageLayout === id"
          class="button"
          @click="editable().layout.messageLayout = id"
        >
          {{ label }}
        </button>
      </div>
      <div class="settings">
        <label class="check"
          ><input
            type="checkbox"
            :checked="theme.layout.showTime"
            @change="editable().layout.showTime = !theme.layout.showTime"
          />
          Show timestamps</label
        >
        <label class="check"
          ><input
            type="checkbox"
            :checked="theme.layout.striped"
            @change="editable().layout.striped = !theme.layout.striped"
          />
          Alternate rows</label
        >
      </div>
    </template>
    <div class="settings">
      <label
        v-for="key in section === 'Text' ? textMetrics : layoutMetrics"
        :key="key"
        class="field"
      >
        <span class="row"
          >{{ metrics[key][0] }}<span class="grow"></span
          ><span class="value">{{ theme.layout[key] }}{{ metrics[key][1] }}</span></span
        >
        <input
          type="range"
          :aria-label="metrics[key][0]"
          :min="ranges[key][0]"
          :max="ranges[key][1]"
          :value="theme.layout[key]"
          @input="resize(key, $event)"
        />
      </label>
    </div>
    <p v-if="section === 'Layout'" class="small">
      Widths adapt to the available space. Columns stack on narrow screens.
    </p>
  </div>
  <div v-else-if="section === 'Nicknames'" class="stack">
    <div class="settings">
      <label class="check"
        ><input
          type="checkbox"
          :checked="theme.layout.ownColor"
          @change="editable().layout.ownColor = !theme.layout.ownColor"
        />
        Give my nick a fixed color</label
      >
      <ThemeColor
        title="Your nickname"
        :value="theme.colors.own"
        @change="editable().colors.own = $event"
      />
    </div>
    <section>
      <h3 class="eyebrow">Nickname palette</h3>
      <div class="colors">
        <ThemeColor
          v-for="(value, i) in theme.nicks"
          :key="i"
          :title="'Nickname ' + (i + 1)"
          :value="value"
          @change="editable().nicks[i] = $event"
        />
      </div>
    </section>
  </div>
  <div v-else class="stack">
    <label class="check"
      ><input
        type="checkbox"
        :checked="theme.layout.ircColors"
        @change="editable().layout.ircColors = !theme.layout.ircColors"
      />
      Show colors in IRC messages</label
    >
    <section>
      <h3 class="eyebrow">mIRC palette</h3>
      <p class="small">
        Colors 0–15 apply to both text and backgrounds. Extended colors use the IRC standard.
      </p>
      <div class="colors">
        <ThemeColor
          v-for="(value, i) in theme.irc"
          :key="i"
          :title="'IRC ' + i"
          :value="value"
          @change="editable().irc[i] = $event"
        />
      </div>
    </section>
  </div>
</template>

<style scoped>
.colors,
.settings {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
}
.colors {
  grid-template-columns: repeat(auto-fit, minmax(145px, 1fr));
  gap: 12px;
}
.eyebrow,
section p {
  margin-bottom: 8px;
}
.layouts {
  display: flex;
  gap: 6px;
}
.layouts .button {
  flex: 1;
  padding-inline: 6px;
}
[aria-pressed='true'] {
  background: var(--highlight);
  color: var(--mint);
  border-color: var(--mint);
}
.settings {
  column-gap: 24px;
}
.value {
  font: 12px var(--mono);
  color: var(--mint);
}
.field input[type='range'] {
  padding: 0;
  border: 0;
  background: transparent;
  cursor: pointer;
  margin: 0;
  height: 28px;
  accent-color: var(--mint);
}
@media (max-width: 720px) {
  .colors {
    gap: 10px;
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .settings {
    column-gap: 10px;
  }
  .settings .row {
    gap: 3px;
    flex-wrap: wrap;
  }
}
@media (max-width: 420px) {
  .settings {
    grid-template-columns: 1fr;
  }
}
</style>
