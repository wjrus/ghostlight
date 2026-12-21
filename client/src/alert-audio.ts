import { onBeforeUnmount, onMounted, watch } from 'vue'
import { deviceAlerts, type Tone } from './alert-device.ts'

const pitches = { chime: [660, 880], bell: [740], drop: [590, 440] }
let audio: AudioContext | undefined
let last = -Infinity

function stop() {
  void audio?.close().catch(() => {})
  audio = undefined
  last = -Infinity
}

// Browsers require an interaction after loading. Never queue an alert on a
// suspended context, since it could otherwise play much later on a key press.
async function activate() {
  if (!audio || audio.state === 'closed') audio = new AudioContext()
  if (audio.state !== 'running') await audio.resume()
}

export function canPlayTone() {
  return audio?.state === 'running'
}

function synthesize(tone: Tone, preview = false) {
  const ctx = audio
  if (!ctx || ctx.state !== 'running' || tone === 'off') return false
  const time = ctx.currentTime
  if (!preview && time - last < 0.75) return true
  if (!preview) last = time
  pitches[tone].forEach((frequency, index) => {
    const start = time + index * 0.12
    const oscillator = ctx.createOscillator()
    const gain = ctx.createGain()
    oscillator.frequency.value = frequency
    gain.gain.setValueAtTime(0, start)
    gain.gain.linearRampToValueAtTime(0.055, start + 0.01)
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.32)
    oscillator.connect(gain).connect(ctx.destination)
    oscillator.start(start)
    oscillator.stop(start + 0.33)
  })
  return true
}

export function playTone() {
  try {
    return synthesize(deviceAlerts.value.tone)
  } catch {
    return false
  }
}

export async function previewTone(tone: Tone) {
  try {
    await activate()
    return synthesize(tone, true)
  } catch {
    return false
  }
}

export function useAlertAudio() {
  function unlock(event?: Event) {
    if (event && !event.isTrusted) return
    if (deviceAlerts.value.tone !== 'off' && !canPlayTone()) void activate().catch(() => {})
  }
  watch(
    () => deviceAlerts.value.tone,
    (tone) => {
      if (tone === 'off') stop()
      else if (navigator.userActivation?.hasBeenActive) unlock()
    },
  )
  onMounted(() => {
    window.addEventListener('click', unlock, true)
    window.addEventListener('keydown', unlock, true)
    window.addEventListener('pagehide', stop)
  })
  onBeforeUnmount(() => {
    window.removeEventListener('click', unlock, true)
    window.removeEventListener('keydown', unlock, true)
    window.removeEventListener('pagehide', stop)
    stop()
  })
}
