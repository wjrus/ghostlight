<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import type { EpicRuntime, ScriptFile, ScriptInfo } from '../../../contract.ts'
import { errorText, get } from '../api.ts'
import { outline, runtimeNames, type Definition } from '../script-tools.ts'

const props = defineProps<{ draft: ScriptFile; scripts: ScriptInfo[]; epic?: EpicRuntime }>()
const emit = defineEmits<{ jump: [definition: Definition] }>()
const query = ref('')
const kind = ref('')
const include = ref(false)
const others = shallowRef<Definition[]>([])
const loading = ref(false)
const problem = ref('')
const signature = computed(() =>
  JSON.stringify(props.scripts.map((item) => [item.name, item.updatedAt])),
)
watch([include, signature], async ([enabled], _, cleanup) => {
  others.value = []
  problem.value = ''
  loading.value = false
  if (!enabled) return
  const request = new AbortController()
  cleanup(() => request.abort())
  loading.value = true
  try {
    const files: Definition[] = []
    for (const script of props.scripts) {
      if (script.name === props.draft.name && props.draft.updatedAt) continue
      const file = await get(
        'script',
        { name: script.name },
        AbortSignal.any([request.signal, AbortSignal.timeout(15000)]),
      )
      if (request.signal.aborted) return
      files.push(...outline(file.content, file))
    }
    others.value = files
  } catch (error) {
    if (!request.signal.aborted) problem.value = errorText(error)
  } finally {
    if (!request.signal.aborted) loading.value = false
  }
})
const local = computed(() => outline(props.draft.content))
const declarations = computed(() => [...local.value, ...others.value])
const live = computed(() => (props.epic ? runtimeNames(props.epic) : []))
function filter<T extends { name: string; kind: string; detail?: string; file?: string }>(
  items: T[],
) {
  const text = query.value
    .trim()
    .replace(/^[/\$]/, '')
    .toLowerCase()
  return items.filter(
    (item) =>
      (!kind.value || kind.value === item.kind) &&
      [item.name, item.detail, item.file].some((value) => value?.toLowerCase().includes(text)),
  )
}
const links = computed(() => {
  const map = new Map<string, Definition>()
  for (const item of declarations.value) {
    const key = item.kind + ':' + item.name.toLowerCase()
    if (!map.has(key)) map.set(key, item)
  }
  return map
})
const found = computed(() => filter(declarations.value))
const state = computed(() =>
  filter(live.value).map((item) => ({
    ...item,
    definition: links.value.get(item.kind + ':' + item.name.toLowerCase()),
  })),
)
const limit = 80
</script>
<template>
  <section class="explore stack" aria-label="Script definitions and interpreter">
    <div class="row criteria">
      <input
        class="control grow"
        type="search"
        v-model="query"
        placeholder="Search EPIC5 names…"
        aria-label="Search EPIC5 names"
        autocapitalize="none"
        spellcheck="false"
        autocomplete="off"
      />
      <select class="control" v-model="kind" aria-label="Filter EPIC5 names">
        <option value="">All names</option>
        <option
          v-for="item of ['Alias', 'Hook', 'Setting', 'Variable', 'Action', 'Form']"
          :key="item"
        >
          {{ item }}
        </option>
      </select>
    </div>
    <label class="check"
      ><input type="checkbox" v-model="include" /> Search other saved scripts too</label
    >
    <p v-if="problem" class="alert" role="alert">{{ problem }}</p>
    <div class="columns">
      <div>
        <h3 class="eyebrow">Definitions · {{ found.length }}</h3>
        <div class="entries">
          <p v-if="loading" role="status" class="small">Reading saved scripts…</p>
          <button
            type="button"
            v-for="item in found.slice(0, limit)"
            :key="(item.file || '') + ':' + item.line"
            class="entry"
            @click="emit('jump', item)"
          >
            <span>{{ item.name }}</span><small
              >{{ item.kind }} · {{ item.file || 'Draft' }} · Line {{ item.line }}</small
            >
          </button>
          <p v-if="!found.length && !loading" class="small">No literal definitions found.</p>
        </div>
      </div>
      <div>
        <h3 class="eyebrow">Live in EPIC5 · {{ state.length }}</h3>
        <div class="entries" tabindex="0" role="region" aria-label="Live EPIC5 names">
          <template v-for="(item, i) of state.slice(0, limit)" :key="i">
            <button
              v-if="item.definition"
              type="button"
              class="entry"
              :title="
                'Go to ' + (item.definition.file || 'draft') + ' line ' + item.definition.line
              "
              @click="emit('jump', item.definition)"
            >
              <span>{{ item.name }}</span><small
                >{{ item.kind }}{{ item.detail ? ' · ' + item.detail : '' }} · Definition ↗</small
              >
            </button>
            <div v-else class="entry">
              <span>{{ item.name }}</span><small
                >{{ item.kind }}{{ item.detail ? ' · ' + item.detail : '' }}</small
              >
            </div>
          </template>
          <p v-if="!state.length" class="small">
            {{ epic ? 'No live names match.' : 'Connect to IRC to see live names.' }}
          </p>
        </div>
      </div>
    </div>
    <p class="small">
      Choose a definition to move to its line. EPIC5 can create names dynamically. Values and hook
      patterns stay private.
    </p>
    <p v-if="found.length > limit || state.length > limit" role="status" class="small">
      Showing the first {{ limit }} in each list. Narrow the search for more.
    </p>
  </section>
</template>
<style scoped>
.explore {
  gap: 12px;
  grid-template-columns: minmax(0, 1fr);
}
.criteria select {
  width: auto;
  max-width: 45%;
}
.columns {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}
.entries {
  background: var(--input);
  border-radius: var(--round);
  overflow: auto;
  max-height: min(350px, 38dvh);
  margin-top: 10px;
  overscroll-behavior: contain;
}
.entry,
.entries p {
  padding: 9px 12px;
  display: block;
  width: 100%;
  text-align: left;
  overflow-wrap: anywhere;
}
.entry + .entry {
  border-top: 1px solid var(--line);
}
.entry span {
  display: block;
  font: 14px var(--mono);
}
.entry small {
  color: var(--subtle);
}
button.entry span {
  color: var(--mint);
}
button.entry:hover {
  background: var(--raised);
}
@media (max-width: 720px) {
  .columns {
    grid-template-columns: minmax(0, 1fr);
  }
  .entries {
    max-height: 180px;
  }
  .criteria {
    flex-wrap: wrap;
  }
  .criteria input {
    flex-basis: 210px;
  }
  .criteria select {
    flex: auto;
    max-width: 100%;
  }
}
</style>
