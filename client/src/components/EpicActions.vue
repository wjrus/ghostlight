<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import type { EpicRuntime } from '../../../contract.ts'
import { formArgument } from '../epic-actions.ts'
import Modal from './Modal.vue'

const props = defineProps<{ epic: EpicRuntime }>()
const emit = defineEmits<{ insert: [value: string] }>()
type Form = NonNullable<EpicRuntime['forms']>[number]
const actions = computed(() => props.epic.actions?.filter((a) => a.location === 'inline'))
const selected = shallowRef<Form>()
const value = ref('')
const argument = computed(() => selected.value && formArgument(selected.value, value.value))
function open(form: Form) {
  value.value = form.choices?.[0] ?? ''
  selected.value = form
}
function submit() {
  if (!selected.value || !argument.value) return
  const text = '/' + selected.value.name + ' ' + argument.value
  selected.value = undefined
  emit('insert', text)
}
watch(
  () => props.epic.forms,
  (forms) => {
    if (
      selected.value &&
      !forms?.some((form) => JSON.stringify(form) === JSON.stringify(selected.value))
    )
      selected.value = undefined
  },
)
</script>
<template>
  <div
    class="tools row"
    role="group"
    aria-label="EPIC5 script actions"
    v-if="epic.status || actions?.length || epic.forms?.length"
  >
    <span class="small">EPIC5</span>
    <span
      v-if="epic.status"
      class="indicator truncate"
      :class="epic.status.tone"
      :title="epic.status.text"
      >{{ epic.status.text }}</span
    >
    <button
      v-for="a of actions"
      :key="a.name"
      class="quiet"
      type="button"
      :title="'Insert /' + a.name"
      @click="emit('insert', '/' + a.name)"
    >
      {{ a.label }}
    </button>
    <button
      v-for="form of epic.forms"
      :key="'form:' + form.name"
      class="quiet"
      type="button"
      :title="'Prepare /' + form.name"
      @click="open(form)"
    >
      {{ form.label }}…
    </button>
  </div>
  <Modal v-if="selected" :title="'EPIC5 script · /' + selected.name" @close="selected = undefined">
    <form class="stack" @submit.prevent="submit">
      <label class="field"
        >{{ selected.label }}
        <select v-if="selected.type === 'choice'" v-model="value" class="control" autofocus>
          <option v-for="option in selected.choices" :key="option">{{ option }}</option>
        </select>
        <input
          v-else
          class="control"
          v-model="value"
          autocomplete="off"
          maxlength="120"
          autofocus
          required
          :inputmode="selected.type === 'number' ? 'decimal' : 'text'"
        />
      </label>
      <p class="small">
        This form comes from a running alias. Never enter secrets. Review the command in the chat
        input before sending.
      </p>
      <p class="small" v-if="value && !argument">
        {{
          selected.type === 'number'
            ? 'Enter a number.'
            : 'Use words, digits and simple punctuation.'
        }}
      </p>
      <div class="actions">
        <button class="button primary" type="submit" :disabled="!argument">Insert command</button>
      </div>
    </form>
  </Modal>
</template>
<style scoped>
.tools {
  flex: none;
  overflow-x: auto;
  gap: 5px;
  padding: 3px 12px;
  border-top: 1px solid var(--line);
  font-size: 13px;
}
.tools > * {
  flex: none;
  white-space: nowrap;
}
.tools .indicator {
  max-width: 65%;
  padding: 0 7px;
}
.indicator.ok {
  color: var(--mint);
}
.indicator.warn,
.indicator.error {
  color: var(--danger);
}
.tools button {
  padding: 5px 9px;
}
</style>
