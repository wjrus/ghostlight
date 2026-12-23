<script setup lang="ts">
import { computed, ref } from 'vue'
import { MAX_PASTE_BYTES } from '../../../contract.ts'
import { createPaste, errorText } from '../api.ts'
import { containsSecret, messagePlan } from '../message-plan.ts'
import { useStage } from '../useStage.ts'
import Modal from './Modal.vue'
const props = defineProps<{ value: string; target: string; allowPaste: boolean }>()
const emit = defineEmits<{ close: []; send: [lines: string[]]; insert: [value: string] }>()
const hosted = useStage()
const plan = computed(() => messagePlan(props.target, props.value))
const single = computed(() =>
  props.value
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join(' '),
)
const lifetime = ref(24)
const uploading = ref(false)
const error = ref('')
const size = computed(() => new TextEncoder().encode(props.value).length)
const sensitive = computed(() => containsSecret(props.value))
async function paste() {
  if (uploading.value || !props.allowPaste || sensitive.value || size.value > MAX_PASTE_BYTES)
    return
  uploading.value = true
  try {
    const link = await createPaste(props.value, lifetime.value, hosted.value?.shareId)
    emit('insert', link)
  } catch (e) {
    error.value = errorText(e)
  } finally {
    uploading.value = false
  }
}
</script>
<template>
  <Modal title="Review message" @close="!uploading && emit('close')">
    <div class="stack">
      <p class="small">
        To <strong>{{ target }}</strong> · {{ size.toLocaleString() }} bytes
      </p>
      <p class="alert" role="alert" v-if="sensitive">
        This text may include a secret. Remove it before sharing.
      </p>
      <p class="note" v-if="plan.issue">{{ plan.issue }}</p>
      <ol v-else class="lines">
        <li v-for="(part, i) in plan.parts" :key="i">{{ part }}</li>
      </ol>
      <pre v-if="plan.issue && !sensitive" class="paste-preview">{{ value }}</pre>
      <p v-if="plan.parts.length > 1" class="small">
        Blank lines are skipped. Sends are spaced one second apart. Switching chats stops the
        remaining lines.
      </p>
      <div class="actions">
        <button type="button" class="button" :disabled="uploading" @click="emit('close')">
          Edit
        </button>
        <button
          v-if="value.includes('\n') && !single.startsWith('/')"
          type="button"
          class="button"
          :disabled="uploading"
          @click="emit('insert', single)"
        >
          Combine into one line
        </button>
        <button
          v-if="plan.parts.length"
          type="button"
          class="button primary"
          :disabled="uploading"
          @click="emit('send', plan.parts)"
        >
          Send {{ plan.parts.length }} {{ plan.parts.length === 1 ? 'line' : 'lines' }}
        </button>
      </div>
      <template v-if="allowPaste && !sensitive">
        <div class="divider"></div>
        <h3>Share a text link</h3>
        <p class="small">
          Anyone with the link can read the original text, including blank lines. Creating a paste
          uploads it now and puts the link in your draft for review.
        </p>
        <div class="actions">
          <label class="row"
            >Expires
            <select v-model="lifetime" class="control" :disabled="uploading">
              <option :value="1">1 hour</option>
              <option :value="24">1 day</option>
              <option :value="168">7 days</option>
              <option :value="720">30 days</option>
            </select>
          </label>
          <button
            type="button"
            class="button"
            :disabled="uploading || size > MAX_PASTE_BYTES"
            @click="paste"
          >
            {{ uploading ? 'Creating…' : 'Create paste' }}
          </button>
        </div>
        <p v-if="size > MAX_PASTE_BYTES" class="alert">Shorten this paste to 128 KiB.</p>
        <p class="alert" role="alert" v-if="error">{{ error }}</p>
      </template>
    </div>
  </Modal>
</template>
<style scoped>
.paste-preview {
  overflow: auto;
  max-height: 28dvh;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font: 12px/1.5 var(--mono);
}
.lines {
  list-style: decimal;
  margin: 0;
  padding: 0 0 0 2em;
  max-height: 32dvh;
  overflow: auto;
}
li {
  padding: 8px;
  border-bottom: 1px solid var(--edge);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font-family: var(--chat-font);
}
li::marker {
  color: var(--muted);
}
.divider {
  border-top: 1px solid var(--edge);
}
@media (max-width: 460px) {
  .actions > * {
    flex: 1 0 auto;
  }
  .actions select {
    flex: 1;
    width: auto;
  }
}
</style>
