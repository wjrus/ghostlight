<script setup lang="ts">
import { Pencil, Plus, Trash2, ArrowDownToLine } from '@lucide/vue'
import { computed, ref, shallowRef } from 'vue'
import {
  readTemplates,
  saveTemplates,
  templateIssue,
  templateLimit,
  type Template,
} from '../compose-tools.ts'
import { useConfirm } from '../useConfirm.ts'
import Modal from './Modal.vue'
import { useStage } from '../useStage.ts'

const identity = useStage().value?.identity
const ask = useConfirm()
defineProps<{ warning: string }>()
const emit = defineEmits<{ close: []; insert: [template: Template] }>()
const items = shallowRef<Template[]>([])
const error = ref('')
const available = ref(true)
try {
  items.value = readTemplates(identity)
} catch {
  available.value = false
  error.value = 'Could not read templates in this browser.'
}
const editing = ref<number>()
const name = ref('')
const text = ref('')
const template = computed(() => ({ name: name.value.trim(), text: text.value }))
const issue = computed(() => {
  const message = templateIssue(template.value)
  if (message) return message
  if (
    items.value.some(
      (item, index) =>
        index !== editing.value && item.name.toLowerCase() === template.value.name.toLowerCase(),
    )
  )
    return 'Choose a different name.'
  return ''
})
function edit(index?: number) {
  error.value = ''
  editing.value = index
  const item = index === undefined ? undefined : items.value[index]
  name.value = item?.name ?? ''
  text.value = item?.text ?? ''
}
async function save(remove = false) {
  const index = editing.value
  if (index === undefined || (!remove && issue.value)) return
  const next = items.value.slice()
  if (remove) {
    const item = next[index]
    if (!item) return
    const approved = await ask({
      title: 'Delete template?',
      message: 'This removes “' + item.name + '” from this browser.',
      action: 'Delete template',
      danger: true,
    })
    if (!approved || items.value[index] !== item) return
    next.splice(index, 1)
  } else next[index] = template.value
  error.value = saveTemplates(items.value, next, identity)
  if (!error.value) {
    items.value = next
    edit()
  }
}
</script>
<template>
  <Modal title="Message templates" @close="emit('close')">
    <div class="stack" @paste.stop @drop.stop.prevent @keydown.enter.stop>
      <p class="small">Templates stay in this browser, even after sign-out. Don’t save secrets.</p>
      <p v-if="error || warning" class="alert" role="alert">{{ error || warning }}</p>
      <template v-if="editing === undefined">
        <div v-if="items.length" class="library">
          <div v-for="(item, index) in items" :key="item.name" class="row item">
            <button
              type="button"
              class="row insert grow"
              :aria-label="'Insert ' + item.name"
              @click="emit('insert', item)"
            >
              <span class="grow">
                <strong class="truncate">{{ item.name }}</strong>
                <span class="small truncate">{{ item.text }}</span>
              </span>
              <ArrowDownToLine />
            </button>
            <button
              type="button"
              class="icon"
              :aria-label="'Edit ' + item.name"
              @click="edit(index)"
            >
              <Pencil />
            </button>
          </div>
        </div>
        <p v-if="available && !items.length" class="note">
          Save a frequent reply and insert it at the cursor. Review the draft before sending.
        </p>
        <div class="actions" v-if="available">
          <span class="small grow">{{ items.length }} / {{ templateLimit }}</span>
          <button
            type="button"
            class="button primary"
            :disabled="items.length >= templateLimit"
            @click="edit(items.length)"
          >
            <Plus /> New template
          </button>
        </div>
      </template>
      <template v-else>
        <label class="field"
          ><span>Template name</span
          ><input
            v-model="name"
            maxlength="40"
            autofocus
            autocomplete="off"
            placeholder="Greeting"
            @keydown.enter.prevent
        /></label>
        <label class="field"
          ><span>Message</span
          ><input
            v-model="text"
            maxlength="400"
            autocomplete="off"
            placeholder="Welcome to {chat}, {cursor}!"
            @keydown.enter.prevent="save()"
        /></label>
        <ul class="tokens small">
          <li><code>{chat}</code> Current chat</li>
          <li><code>{nick}</code> Your nickname</li>
          <li><code>{selection}</code> Selected text</li>
          <li><code>{cursor}</code> Cursor position after insertion</li>
        </ul>
        <p v-if="name && text && issue" role="alert" class="alert">{{ issue }}</p>
        <div class="actions">
          <button
            type="button"
            class="icon danger"
            aria-label="Delete template"
            v-if="editing < items.length"
            @click="save(true)"
          >
            <Trash2 />
          </button>
          <button type="button" class="quiet" @click="edit()">Cancel</button>
          <button type="button" class="button primary" :disabled="!!issue" @click="save()">
            Save template
          </button>
        </div>
      </template>
    </div>
  </Modal>
</template>
<style scoped>
.library {
  display: grid;
  min-width: 0;
}
.item {
  min-width: 0;
  border-bottom: 1px solid var(--line);
}
.insert {
  padding: 10px 8px;
  text-align: left;
  border-radius: var(--round);
}
.insert:hover {
  background: var(--hover);
}
.insert .truncate {
  display: block;
}
.insert .lucide,
code {
  color: var(--mint);
}
.tokens {
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr);
  gap: 6px 12px;
  list-style: none;
  padding: 0;
}
.tokens li {
  display: grid;
  grid-column: 1 / -1;
  grid-template-columns: subgrid;
}
.danger {
  margin-right: auto;
}
</style>
