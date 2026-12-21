<script setup lang="ts">
import { Download, Upload } from '@lucide/vue'
import { computed, onMounted, ref, shallowRef } from 'vue'
import { MAX_BACKUP_BYTES, type BackupTimes } from '../../../contract.ts'
import { errorText, exportBackup, get, importBackup } from '../api.ts'
import Modal from './Modal.vue'

const props = defineProps<{ restore?: boolean }>()
const emit = defineEmits<{ close: [] }>()
const status = ref<BackupTimes & { canRestore: boolean }>()
const importing = ref(!!props.restore)
const password = ref('')
const phrase = ref('')
const repeated = ref('')
const history = ref(false)
const confirm = ref('')
const file = shallowRef<File>()
const busy = ref(false)
const problem = ref('')
const success = ref('')
const done = ref(false)
const date = new Intl.DateTimeFormat([], { dateStyle: 'medium', timeStyle: 'short' })

function clear() {
  password.value = ''
  phrase.value = ''
  repeated.value = ''
  confirm.value = ''
}
function mode(value: boolean) {
  importing.value = value
  file.value = undefined
  clear()
  problem.value = ''
  success.value = ''
}
async function refresh() {
  problem.value = ''
  try {
    status.value = await get('backup')
    if (!status.value.canRestore) importing.value = false
  } catch (error) {
    problem.value = errorText(error)
  }
}

function selectFile(event: Event) {
  file.value = (event.target as HTMLInputElement).files?.[0]
  problem.value = ''
}

const issue = computed(() => {
  if (!status.value) return 'Checking backup status…'
  if (importing.value) {
    if (!file.value) return 'Choose an encrypted backup.'
    if (file.value.size > MAX_BACKUP_BYTES) return 'Choose a backup under 8 MiB.'
    if (confirm.value !== 'RESTORE') return 'Type RESTORE to confirm.'
  } else {
    if ([...phrase.value.trim()].length < 16) return 'Use at least 16 characters.'
    if (phrase.value !== repeated.value) return 'The backup passphrases do not match.'
    if (phrase.value === password.value) return 'Choose a different passphrase for backups.'
  }
  return ''
})

async function run() {
  if (busy.value || issue.value || !password.value || !phrase.value) return
  busy.value = true
  problem.value = ''
  success.value = ''
  try {
    if (importing.value && file.value) {
      const result = await importBackup(password.value, phrase.value, confirm.value, file.value)
      done.value = true
      success.value = result.loaded
        ? 'Backup restored. Review your networks and scripts before connecting.'
        : 'Backup restored. Reload to display the offline networks.'
    } else {
      const result = await exportBackup(password.value, phrase.value, history.value)
      const link = document.createElement('a')
      link.href = URL.createObjectURL(result)
      link.download = 'epic-' + new Date().toISOString().slice(0, 10) + '.epic'
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(link.href), 60000)
      success.value =
        'Backup created. Check your downloads and keep the file and its passphrase separate.'
      await refresh()
    }
  } catch (error) {
    problem.value = errorText(error)
  } finally {
    clear()
    busy.value = false
  }
}
onMounted(refresh)
</script>

<template>
  <Modal title="Backup and restore" @close="!busy && emit('close')">
    <div class="stack">
      <p v-if="problem" class="alert" role="alert">{{ problem }}</p>
      <p v-if="success" class="success" role="status">{{ success }}</p>
      <button v-if="done" class="button primary" type="button" @click="emit('close')">Done</button>
      <template v-else-if="!status">
        <button v-if="problem" type="button" class="button" @click="refresh">Retry</button>
        <p v-else role="status" class="small">Checking backup status…</p>
      </template>
      <form v-else class="stack" autocomplete="off" @submit.prevent="run">
        <div v-if="status.canRestore" class="row modes">
          <button
            type="button"
            class="button grow"
            :aria-pressed="!importing"
            :disabled="busy"
            @click="mode(false)"
          >
            Create backup
          </button>
          <button
            type="button"
            class="button grow"
            :aria-pressed="importing"
            :disabled="busy"
            @click="mode(true)"
          >
            Restore
          </button>
        </div>
        <template v-if="importing">
          <p class="small">
            Only restore your own trusted file into an empty installation. Review scripts before
            using them. Automatic connections and script loading stay off. Re-enter IRC credentials
            before connecting.
          </p>
          <label class="field"
            ><span>Encrypted backup</span>
            <input type="file" accept=".epic" required :disabled="busy" @change="selectFile" />
          </label>
        </template>
        <template v-else>
          <div class="small">
            <p v-if="status.exportedAt">Last created {{ date.format(status.exportedAt) }}</p>
            <p>
              Includes network profiles, current scripts, display settings, themes, notes, watches
              and saved searches. Scripts and notes may contain secrets.
            </p>
            <p>
              Excludes account access, IRC credentials, certificate exceptions, uploads and
              browser-only data. Restore requires an empty installation.
            </p>
          </div>
          <label class="check"
            ><input type="checkbox" v-model="history" :disabled="busy" />Include message history and
            saved messages</label
          >
          <p v-if="history" class="small">
            Includes closed chats, links and message notes. Sensitive chats are excluded. The
            encrypted file must fit under 8 MiB.
          </p>
        </template>
        <label class="field"
          ><span>Current account password</span>
          <input
            type="password"
            autocomplete="current-password"
            maxlength="512"
            v-model="password"
            :disabled="busy"
            required
          />
        </label>
        <label class="field"
          ><span>Backup passphrase</span>
          <input
            type="password"
            autocomplete="new-password"
            maxlength="512"
            v-model="phrase"
            :disabled="busy"
            required
          />
        </label>
        <label v-if="importing" class="field"
          ><span>Type RESTORE to confirm</span>
          <input required v-model="confirm" :disabled="busy" maxlength="7" spellcheck="false" />
        </label>
        <template v-else>
          <label class="field"
            ><span>Repeat backup passphrase</span>
            <input
              type="password"
              autocomplete="new-password"
              maxlength="512"
              v-model="repeated"
              :disabled="busy"
              required
            />
          </label>
          <p class="small">
            Choose a separate passphrase with at least 16 characters. If you lose it, the file
            cannot be recovered.
          </p>
        </template>
        <p class="small" role="status" v-if="issue && (importing ? file : repeated)">{{ issue }}</p>
        <div class="actions">
          <span role="status" v-if="busy" class="small grow">{{
            importing ? 'Restoring…' : 'Creating backup…'
          }}</span>
          <button
            v-if="importing"
            type="submit"
            class="button primary"
            :disabled="!!issue || busy || !password || !phrase"
          >
            <Upload /> Restore backup
          </button>
          <button
            v-else
            type="submit"
            class="button primary"
            :disabled="!!issue || busy || !password"
          >
            <Download /> Download backup
          </button>
        </div>
      </form>
    </div>
  </Modal>
</template>
<style scoped>
.modes .button {
  padding-inline: 8px;
  align-self: stretch;
}
.modes button[aria-pressed='true'] {
  color: var(--mint);
  border-color: var(--mint);
}
p + p {
  margin-top: 6px;
}
input[type='file'] {
  max-width: 100%;
}
</style>
