<script setup lang="ts">
import { Shield, ShieldAlert, ShieldCheck } from '@lucide/vue'
import { computed, ref } from 'vue'
import { validHost, type CertificateInfo } from '../../../contract.ts'
import { errorText, post } from '../api.ts'

const props = defineProps<{ host: string; port: number; fingerprint: string; changed: boolean }>()
const emit = defineEmits<{ change: [fingerprint: string] }>()
const info = ref<CertificateInfo>()
const busy = ref(false)
const verified = ref(false)
const error = ref('')

const expired = computed(() => {
  const cert = info.value
  return cert && (cert.validFrom > Date.now() || cert.validTo <= Date.now())
})

async function inspect() {
  if (busy.value || !validHost(props.host)) return
  busy.value = true
  error.value = ''
  verified.value = false
  info.value = undefined
  try {
    const result = await post('certificate', { host: props.host, port: props.port })
    if (result.host === props.host && result.port === props.port) info.value = result
  } catch (reason) {
    error.value = errorText(reason)
  } finally {
    busy.value = false
  }
}

function select(fingerprint: string) {
  emit('change', fingerprint)
  info.value = undefined
  verified.value = false
  error.value = ''
}
</script>

<template>
  <div v-if="validHost(host)" class="certificate">
    <div class="row">
      <Shield v-if="!fingerprint" /><ShieldCheck v-else />
      <span class="small grow">{{
        fingerprint ? 'Exact certificate' : 'Standard verification'
      }}</span>
      <button type="button" class="quiet" :disabled="busy" @click="inspect">
        {{ busy ? 'Checking…' : 'Inspect certificate' }}
      </button>
    </div>
    <div v-if="fingerprint" class="details small">
      <p>{{ changed ? 'Trust on save' : 'Trusted fingerprint' }} · SHA-256</p>
      <code>{{ fingerprint }}</code>
      <p>Only this certificate will be accepted for {{ host }} on port {{ port }}.</p>
      <button type="button" class="quiet" :disabled="busy" @click="select('')">
        Use standard verification
      </button>
    </div>
    <div v-if="info" class="details small" aria-live="polite">
      <div v-if="info.trusted" class="row success"><ShieldCheck /> Certificate verified</div>
      <div v-else class="row warning">
        <ShieldAlert />
        <strong>{{
          info.selfSigned ? 'Self-signed certificate' : 'Certificate verification failed'
        }}</strong>
      </div>
      <p>
        <template v-if="info.commonName"
          >Issued to <bdi>{{ info.commonName }}</bdi> ·
        </template>
        Expires {{ new Date(info.validTo).toLocaleDateString() }}
      </p>
      <p v-if="!info.matchesHost" class="warning">
        The certificate name does not match <strong>{{ host }}</strong>.
      </p>
      <p>Presented fingerprint · SHA-256</p>
      <code>{{ info.fingerprint }}</code>
      <p v-if="expired" class="danger">The certificate is outside its validity period.</p>
      <p v-else-if="info.fingerprint === fingerprint" class="success">
        Matches your trusted certificate.
      </p>
      <p v-else-if="fingerprint" class="danger">The server presented a different certificate.</p>
      <template v-if="!expired && !info.trusted && info.fingerprint !== fingerprint">
        <p>
          Compare all 32 pairs with the fingerprint from the network operator over a separate,
          trusted channel. A match lets you trust this exact certificate even if its name differs.
        </p>
        <label class="check">
          <input v-model="verified" type="checkbox" />
          I verified this fingerprint with the network operator
        </label>
        <button
          type="button"
          class="button"
          :disabled="!verified"
          @click="select(info.fingerprint)"
        >
          Trust this certificate
        </button>
      </template>
      <button type="button" class="quiet" @click="info = undefined">Close inspection</button>
    </div>
    <p v-if="error" class="alert" role="alert">{{ error }}</p>
  </div>
</template>

<style scoped>
.certificate {
  min-width: 0;
  border: 1px solid var(--line);
  border-radius: var(--round);
  padding: 4px 12px;
  background: var(--chat-bg);
  color: var(--subtle);
  overflow-wrap: anywhere;
}
.certificate .row {
  flex-wrap: wrap;
  row-gap: 0;
}
.certificate > .row .grow {
  flex-basis: 8em;
}
.certificate > .row .quiet {
  margin-inline-start: auto;
}
.details {
  display: grid;
  gap: 9px;
  padding: 12px 0;
  border-top: 1px solid var(--line);
}
.details code {
  background: var(--input);
  color: var(--ink);
  padding: 10px;
  font-size: 13px;
  border-radius: var(--round);
  user-select: all;
}
.warning {
  color: var(--gold);
}
</style>
