<script setup lang="ts">
import { FlaskConical } from '@lucide/vue'
import { ref, shallowRef, computed } from 'vue'
import type { ScriptFile, Trial } from '../../../contract.ts'
import { errorText, post } from '../api.ts'
import Modal from './Modal.vue'
const props = defineProps<{ draft: ScriptFile; busy: boolean }>()
const opened = ref(false)
const inputs = ref('')
const running = ref(false)
const problem = ref('')
const result = shallowRef<Trial>()
const commands = computed(() => inputs.value.split(/\r?\n/).filter((s) => s.trim()))
async function run() {
  if (running.value || props.busy) return
  running.value = true
  problem.value = ''
  result.value = undefined
  try {
    result.value = await post('trial', { content: props.draft.content, inputs: commands.value })
  } catch (e) {
    problem.value = errorText(e)
  } finally {
    running.value = false
  }
}
function close() {
  opened.value = false
  inputs.value = ''
  result.value = undefined
  problem.value = ''
}
</script>
<template>
  <button
    class="quiet"
    type="button"
    :disabled="busy || !draft.content.trim()"
    @click="opened = true"
  >
    <FlaskConical />Test draft
  </button>
  <Modal v-if="opened" title="Test draft" size="large" @close="!running && close()">
    <div class="stack">
      <p>
        Load this draft in a fresh EPIC5 interpreter as Alice in #lab with Bob. The test container
        has no external network access. Your saved scripts and live networks stay untouched.
      </p>
      <p class="small">
        Run only trusted code. Output may reveal secrets in your script. The test captures one
        second of output after startup, up to 200 lines or 64 KiB.
      </p>
      <label class="field"
        >Optional test inputs<textarea
          class="control"
          rows="3"
          placeholder="/echo Hello from $C"
          autocomplete="off"
          spellcheck="false"
          v-model="inputs"
          maxlength="32000"
          :disabled="running"
        ></textarea
        ><span class="small">Use one command or message per line, up to eight.</span></label
      >
      <div class="actions">
        <button
          class="button primary"
          type="button"
          :disabled="running || commands.length > 8"
          @click="run"
        >
          {{ running ? 'Running…' : 'Run in lab' }}
        </button>
      </div>
      <p v-if="problem" class="alert" role="alert">{{ problem }}</p>
      <template v-if="result">
        <p role="status">
          {{
            result.errors === undefined
              ? 'No loader report received.'
              : result.errors
                ? result.errors +
                  ' loader issue(s)' +
                  (result.line ? ' at line ' + result.line : '')
                : 'Loaded without reported errors.'
          }}
          {{
            result.stopped === 'timeout'
              ? 'Test timed out.'
              : result.stopped === 'limit'
                ? 'Output limit reached.'
                : result.stopped === 'closed'
                  ? 'Interpreter exited.'
                  : ''
          }}
        </p>
        <div class="trial" role="log" aria-label="Lab output">
          <div v-for="(entry, i) in result.lines" :key="i">
            <strong :class="entry.kind">{{
              entry.kind === 'wire' ? 'Wire' : 'EPIC5'
            }}</strong><code>{{ entry.text }}</code>
          </div>
          <p v-if="!result.lines.length">No output captured.</p>
        </div>
      </template>
    </div>
  </Modal>
</template>
<style scoped>
.trial {
  background: var(--chat-bg);
  max-height: 40dvh;
  padding: 14px;
  border-radius: var(--round);
  overflow: auto;
}
.trial div {
  display: grid;
  grid-template-columns: 48px minmax(0, 1fr);
  align-items: baseline;
  padding: 4px 0;
}
.trial code {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  unicode-bidi: plaintext;
}
.trial strong {
  color: var(--muted);
  font-size: 12px;
}
.trial .wire {
  color: var(--mint);
}
</style>
