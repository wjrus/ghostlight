// Time from a visible live message arriving to a frame after rendering.
// A burst contributes one sample. Never retain content, IDs or addresses.
const samples: number[] = []
let frame: number | undefined
export function measureFrame() {
  if (frame !== undefined || document.hidden) return
  const start = performance.now()
  function record() {
    frame = undefined
    if (document.hidden) return
    samples.push(Math.round(performance.now() - start))
    if (samples.length > 256) samples.shift()
  }
  frame = requestAnimationFrame(() => {
    frame = requestAnimationFrame(record)
  })
  document.addEventListener('visibilitychange', dropFrame, { once: true })
}
function dropFrame() {
  document.removeEventListener('visibilitychange', dropFrame)
  if (frame !== undefined) cancelAnimationFrame(frame)
  frame = undefined
}
export function clearFrames() {
  dropFrame()
  samples.length = 0
}
export function performanceReport() {
  const sorted = samples.toSorted((a, b) => a - b)
  return {
    samples: samples.length,
    p95: sorted[Math.ceil(samples.length * 0.95) - 1] ?? 0,
    maximum: sorted.at(-1) ?? 0,
  }
}
