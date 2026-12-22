<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { Columns2, Maximize2, Trash2 } from '@lucide/vue'
import type { Network } from '../../../contract.ts'
import type { Address } from '../chat.ts'
import {
  availableRoom,
  layoutKey,
  layoutLimit,
  layoutName,
  layoutOptions,
  paneLabels,
  paneRanges,
  resolveLayout,
  type LayoutOptions,
  type SavedLayout,
} from '../layout.ts'
import { useConfirm } from '../useConfirm.ts'
import Modal from './Modal.vue'

const props = defineProps<{
  networks: Network[]
  active?: Address
  watching?: Address
  options: LayoutOptions
  layouts: SavedLayout[]
  temporary: boolean
}>()
const focus = defineModel<boolean>('focus', { required: true })
const members = defineModel<boolean>('members', { required: true })
const emit = defineEmits<{
  replace: [layouts: SavedLayout[]]
  restore: [active: Address, watching?: Address]
  close: []
}>()
const ask = useConfirm()
const name = ref('')
const problem = ref('')
const widthProblem = ref('')
const busy = ref(false)
const canSave = computed(
  () =>
    props.active &&
    availableRoom(props.networks, props.active) &&
    (!props.watching || availableRoom(props.networks, props.watching)),
)
let closed = false
onBeforeUnmount(() => {
  closed = true
})

async function save() {
  if (busy.value || !canSave.value || !props.active) return
  const title = name.value.trim()
  if (!layoutName(title)) {
    problem.value = 'Choose a name of up to 40 characters without control characters.'
    return
  }
  const { active, watching, layouts } = props
  const existing = layouts.find((item) => item.name.toLowerCase() === title.toLowerCase())
  if (existing) {
    const replace = await ask({
      title: 'Replace layout?',
      message: 'Your current workspace will replace “' + existing.name + '” in this browser.',
      action: 'Replace layout',
      danger: true,
    })
    if (!replace) return
  } else if (layouts.length >= layoutLimit) {
    problem.value =
      'Delete a layout before adding another. This browser can keep ' + layoutLimit + '.'
    return
  }
  busy.value = true
  problem.value = ''
  try {
    const entry: SavedLayout = {
      name: title,
      members: members.value,
      focus: focus.value,
      options: layoutOptions(props.options),
      active: await layoutKey(active),
      watching: watching && (await layoutKey(watching)),
    }
    if (closed || !canSave.value || active !== props.active || watching !== props.watching) return
    if (props.layouts !== layouts) {
      problem.value = 'Saved layouts changed in another tab. Check the list and try again.'
      return
    }
    emit('replace', [entry, ...layouts.filter((item) => item !== existing)])
    name.value = ''
  } catch {
    problem.value = 'This browser cannot save chat references.'
  } finally {
    busy.value = false
  }
}

async function restore(item: SavedLayout) {
  if (busy.value) return
  busy.value = true
  problem.value = ''
  try {
    const rooms = await resolveLayout(props.networks, item)
    if (closed) return
    if (
      !rooms ||
      !availableRoom(props.networks, rooms.active) ||
      (rooms.watching && !availableRoom(props.networks, rooms.watching))
    ) {
      problem.value =
        'A chat in this layout is closed or sensitive. Your current layout is unchanged.'
      return
    }
    members.value = item.members
    focus.value = item.focus
    Object.assign(props.options, item.options)
    emit('restore', rooms.active, rooms.watching)
  } catch {
    problem.value = 'This browser cannot restore chat references.'
  } finally {
    busy.value = false
  }
}

function resize(pane: keyof typeof paneRanges, event: Event) {
  const input = event.target as HTMLInputElement
  if (!input.validity.valid) {
    widthProblem.value = `${paneLabels[pane]} needs a whole number from ${input.min} to ${input.max}.`
    input.value = String(props.options[pane] ?? '')
    return
  }
  widthProblem.value = ''
  props.options[pane] = input.value ? input.valueAsNumber : undefined
}

function reset() {
  widthProblem.value = ''
  Object.assign(props.options, layoutOptions())
  focus.value = false
  members.value = true
}

async function remove(item: SavedLayout) {
  const approved = await ask({
    title: 'Delete layout?',
    message:
      'This removes “' + item.name + '” from this browser. Your current workspace will stay open.',
    action: 'Delete layout',
    danger: true,
  })
  if (!approved || !props.layouts.includes(item)) return
  problem.value = ''
  emit(
    'replace',
    props.layouts.filter((layout) => item !== layout),
  )
}
</script>

<template>
  <Modal title="Workspace layouts" @close="emit('close')">
    <div class="stack">
      <div v-if="temporary" class="alert" role="status">
        Browser storage is unavailable. Changes last until you reload.
      </div>
      <label class="row"
        ><span class="grow">Density</span>
        <select class="control" v-model="options.density">
          <option value="theme">Use theme</option>
          <option value="compact">Compact</option>
          <option value="comfortable">Comfortable</option>
          <option value="spacious">Spacious</option>
        </select>
      </label>
      <label class="row"
        ><span class="grow">Timestamps</span>
        <select class="control" v-model="options.clock">
          <option value="theme">Use theme</option>
          <option value="12h">12-hour</option>
          <option value="24h">24-hour</option>
          <option value="hidden">Hidden</option>
        </select>
      </label>
      <label class="check"
        ><input type="checkbox" v-model="options.group" />Group consecutive messages by
        sender</label
      >
      <label class="check"
        ><input type="checkbox" v-model="members" />Show members on wide screens</label
      >
      <label v-if="active" class="check"><input type="checkbox" v-model="focus" />Focus mode</label>
      <p class="small">
        Focus mode hides side panels until you exit. Drag a divider on desktop to resize a panel.
      </p>
      <details>
        <summary>Panel widths</summary>
        <p class="small">Leave a field blank for the default. Panels shrink to fit the screen.</p>
        <label v-for="([min, max], pane) in paneRanges" :key="pane" class="row">
          <span class="grow"
            >{{ paneLabels[pane] }}
            <small>({{ min }}–{{ max }} {{ pane === 'split' ? '%' : 'px' }})</small></span
          >
          <input
            type="number"
            class="control"
            :min="min"
            :max="max"
            :value="options[pane]"
            @change="resize(pane, $event)"
          />
        </label>
        <p v-if="widthProblem" class="alert" role="alert">{{ widthProblem }}</p>
      </details>
      <div class="actions">
        <button type="button" class="quiet" @click="reset">Reset appearance</button>
        <span class="grow"></span
        ><button type="button" class="button" @click="emit('close')">Done</button>
      </div>
      <h3 class="eyebrow">Saved on this browser</h3>
      <p class="small">
        Save which chats to show, panel widths and display choices. Choose a name you’re comfortable
        keeping on this browser.
      </p>
      <form v-if="canSave" class="row" @submit.prevent="save">
        <input
          class="control grow"
          required
          v-model="name"
          placeholder="Layout name"
          aria-label="Layout name"
          autocomplete="off"
          maxlength="40"
        />
        <button class="button primary" :disabled="busy || !name.trim()">Save layout</button>
      </form>
      <p v-else class="small">Select a chat without sensitive mode to save a layout.</p>
      <p v-if="problem" class="alert" role="alert">{{ problem }}</p>
      <div v-for="item in layouts" :key="item.name" class="row">
        <button
          type="button"
          class="button saved grow"
          :title="item.name"
          :disabled="busy"
          @click="restore(item)"
        >
          <Maximize2 v-if="item.focus" /><Columns2 v-else />
          <span class="sr-only">Apply layout</span>
          <span class="grow truncate">{{ item.name }}</span>
          <span class="small">{{ item.focus ? 'Focus' : item.watching ? 'Split' : 'Single' }}</span>
        </button>
        <button
          type="button"
          class="icon"
          :aria-label="'Delete layout ' + item.name"
          :disabled="busy"
          @click="remove(item)"
        >
          <Trash2 />
        </button>
      </div>
    </div>
  </Modal>
</template>

<style scoped>
.stack {
  grid-template-columns: minmax(0, 1fr);
}
summary {
  cursor: pointer;
  font-weight: 600;
}
details > :not(summary) {
  margin-top: 10px;
}
details input {
  width: 6em;
}
details small {
  display: inline-block;
}
select.control {
  width: min(55%, 174px);
}
.saved {
  flex: 1;
  min-width: 0;
  text-align: left;
}
@media (max-width: 360px) {
  form {
    flex-wrap: wrap;
  }
  form .grow {
    flex-basis: 100%;
  }
}
</style>
