<script setup lang="ts">
import { ChevronDown, ChevronRight } from '@lucide/vue'
import { useId } from 'vue'
import type { Message } from '../../../contract.ts'
import { timestamp } from '../chat.ts'
import { useAppearance } from '../useLayout.ts'
import type { ReplyLine } from '../replies.ts'
import ReplyTable from './ReplyTable.vue'
import WhoisFields from './WhoisFields.vue'

defineProps<{
  message: Message
  line: ReplyLine
  caption?: string
  seconds: boolean
  open: boolean | undefined
  last?: 'complete' | 'partial'
}>()
const emit = defineEmits<{ channel: [name: string]; toggle: [event: MouseEvent] }>()
const appearance = useAppearance()
const title = useId()
</script>

<template>
  <div class="reply-frame" :class="line.type">
    <div v-if="open !== undefined" class="heading" :class="{ closed: !open }">
      <span :id="title"
        ><strong>{{ line.type.toUpperCase() }}</strong> <bdi>{{ caption }}</bdi></span
      >
      <time :datetime="new Date(message.time).toISOString()">{{
        timestamp(message.time, seconds, appearance.clock === '12h')
      }}</time>
      <button
        type="button"
        :aria-expanded="open"
        :aria-label="(open ? 'Hide ' : 'Show ') + line.type.toUpperCase() + ' output'"
        :aria-describedby="title"
        @click="emit('toggle', $event)"
      >
        <ChevronDown v-if="open" /><ChevronRight v-else />
      </button>
    </div>
    <div
      v-if="open !== false"
      class="reply"
      :class="{
        'reply-end': last === 'complete',
        'reply-partial': last === 'partial',
        'with-actions': $slots.default,
      }"
    >
      <span v-if="last === 'complete'" class="sr-only">{{ message.text }}</span>
      <WhoisFields
        v-else-if="line.type === 'whois'"
        :nick="line.nick"
        :text="message.text"
        @channel="emit('channel', $event)"
      />
      <ReplyTable v-else :line="line" :heading="open" @channel="emit('channel', $event)" />
      <slot />
    </div>
  </div>
</template>

<style scoped>
/* Adjacent rows share a frame but keep their own scroll anchors and actions. */
.reply-frame {
  --rule: 3px double color-mix(in srgb, var(--mint) 62%, var(--chat-bg));
  margin-inline: clamp(8px, 2cqi, 18px);
  max-width: 108ch;
  font: max(13px, var(--font-size) - 1px) / 1.5 var(--mono);
  overflow-wrap: anywhere;
  color: var(--output);
}
.whois {
  max-width: 76ch;
}
.heading {
  position: relative;
  display: flex;
  align-items: center;
  width: 100%;
  min-height: 32px;
  margin-top: 5px;
  padding: 0 1.5ch;
  color: var(--mint);
}
.heading::before,
.reply-end::before {
  content: '';
  position: absolute;
  inset: 50% 0 0;
  border: var(--rule);
  border-bottom: 0;
}
.heading.closed::before {
  border-inline: 0;
}
.heading > * {
  z-index: 1;
  background: var(--chat-bg);
}
.heading span {
  display: flex;
  align-items: center;
  gap: 1ch;
  margin-right: auto;
  padding-inline: 0.6ch 1ch;
  color: var(--ink);
  font-weight: bold;
}
.heading strong {
  flex: none;
  background: var(--mint);
  color: var(--mint-dark);
  padding-inline: 0.65ch;
  letter-spacing: 0.08em;
}
.heading time {
  padding-inline: 1ch;
  flex: none;
}
.heading button {
  flex: none;
  width: 24px;
  height: 24px;
  padding: 3px;
}
.heading button::after {
  content: '';
  position: absolute;
  inset: 0;
}
.reply {
  position: relative;
  border-inline: var(--rule);
  min-height: 24px;
  padding-inline: 1ch;
}
.with-actions {
  padding-right: 36px;
}
.heading:hover,
.reply:hover {
  background: var(--hover);
}
.reply-partial {
  border-bottom: var(--rule);
  margin-bottom: 6px;
  padding-bottom: 6px;
}
.reply-end {
  border: 0;
  padding: 0;
}
.reply-end::before {
  inset: 0 0 50%;
  border-top: 0;
  border-bottom: var(--rule);
}
.reply-end :slotted(.message-action) {
  right: 1.5ch;
  background: var(--chat-bg);
}
@media (hover: hover) {
  .reply:not(:hover, :focus-within) :slotted(.message-action:not(.saved)) {
    opacity: 0;
  }
}
@media (max-width: 740px) {
  .heading {
    min-height: 40px;
  }
  .with-actions:not(.reply-end) {
    min-height: 32px;
  }
}
</style>
