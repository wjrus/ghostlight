<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import { ArrowDown } from '@lucide/vue'
import type { StageLine } from '../../../demo/contract.ts'
import { nicknameColor } from './conversations.ts'

const props = defineProps<{ target: string; nick: string; lines: StageLine[]; search: string }>()
const following = defineModel<boolean>('following', { required: true })
defineEmits<{ message: [nick: string] }>()
const transcript = ref<HTMLElement>()
const clock = new Intl.DateTimeFormat([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
function scrolled() {
  const log = transcript.value
  if (log) following.value = log.scrollHeight - log.clientHeight - log.scrollTop < 24
}
function latest() {
  const log = transcript.value
  if (log) log.scrollTop = log.scrollHeight
}
watch(
  () => [props.lines.at(-1)?.id, props.search] as const,
  () => {
    if (following.value) void nextTick(latest)
  },
  { immediate: true },
)
defineExpose({ latest })
</script>

<template>
  <div class="feed">
    <div
      class="log"
      ref="transcript"
      role="log"
      :aria-label="'Messages in ' + target"
      tabindex="0"
      @scroll.passive="scrolled"
    >
      <p class="welcome">
        <template v-if="search"
          >Found {{ lines.length }} {{ lines.length === 1 ? 'message' : 'messages' }} in
          {{ target }}.</template
        >
        <template v-else
          >You’re <bdi class="self">{{ nick }}</bdi> ·
          {{ target.startsWith('#') ? 'Channel' : 'Direct message' }} ·
          <bdi>{{ target }}</bdi></template
        >
      </p>
      <div
        v-for="item in lines"
        :key="item.id"
        class="line"
        :class="{ action: item.action, system: item.system }"
      >
        <time
          :datetime="new Date(item.at).toISOString()"
          :title="new Date(item.at).toLocaleString()"
          >{{ clock.format(item.at) }}</time
        >
        <template v-if="item.system"
          ><bdi class="text">{{ item.text }}</bdi></template
        >
        <template v-else>
          <button
            type="button"
            class="nick truncate"
            :class="nicknameColor(item.nick)"
            :title="item.nick"
            :aria-label="'Message ' + item.nick"
            :disabled="item.self"
            @click="$emit('message', item.nick)"
          >
            <bdi>{{ item.action ? '* ' : '' }}{{ item.nick }}</bdi>
          </button>
          <bdi class="text">{{ item.text }}</bdi>
        </template>
      </div>
    </div>
    <button v-if="!following" class="button jump" @click="latest">
      <ArrowDown aria-hidden="true" />Latest messages
    </button>
  </div>
</template>

<style scoped>
.feed {
  min-height: 0;
  position: relative;
}
.log {
  height: 100%;
  overflow-y: auto;
  padding-block: 10px 20px;
  overscroll-behavior: contain;
}
.log:focus-visible {
  outline-offset: -3px;
}
.welcome {
  padding: 5px 20px 12px;
  margin-bottom: 7px;
  border-bottom: 1px solid var(--line-dim);
  color: var(--subtle);
  font-size: 14px;
}
.self {
  color: var(--mint);
}
.line {
  display: grid;
  grid-template-columns: 42px clamp(7rem, 11vw, 10rem) minmax(0, 1fr);
  align-items: baseline;
  gap: 0 12px;
  padding: 4px 20px;
  line-height: 1.5;
}
.line:hover {
  background: var(--panel);
}
.line time {
  font: 12px var(--mono);
  color: var(--muted);
  text-align: right;
}
.line .nick {
  font-weight: 600;
  text-align: right;
  user-select: text;
}
.line .nick:disabled {
  opacity: 1;
  cursor: text;
}
.line .nick:hover:enabled {
  text-decoration: underline;
}
.line .text {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  unicode-bidi: plaintext;
}
.action,
.system {
  font-style: italic;
  color: var(--subtle);
}
.system .text {
  grid-column: 2/-1;
}
.jump {
  position: absolute;
  bottom: 10px;
  left: 50%;
  transform: translateX(-50%);
  white-space: nowrap;
  box-shadow: var(--shadow);
}
@container (max-width: 570px) {
  .line {
    display: block;
    padding: 5px 14px;
  }
  .line time {
    margin-right: 10px;
  }
  .line .nick {
    display: inline;
    max-width: 100%;
    margin-right: 6px;
    vertical-align: bottom;
    white-space: normal;
    overflow-wrap: anywhere;
    text-align: left;
  }
  .welcome {
    padding-inline: 14px;
  }
}
</style>
