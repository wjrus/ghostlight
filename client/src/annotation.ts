export type Tool = 'redact' | 'highlight' | 'arrow' | 'draw' | 'crop'
export interface Point {
  x: number
  y: number
}
export interface Box extends Point {
  width: number
  height: number
}
export interface Stroke {
  tool: Tool
  from: Point
  to: Point
  path: Point[]
  color: string
  width: number
}

export function clampPoint(x: number, y: number, box: Box): Point {
  return {
    x: Math.max(box.x, Math.min(x, box.x + box.width)),
    y: Math.max(box.y, Math.min(y, box.y + box.height)),
  }
}

export function boxBetween({ from, to }: Stroke): Box {
  // Whole-pixel boundaries cover partially selected edge pixels too.
  const x = Math.floor(Math.min(from.x, to.x))
  const y = Math.floor(Math.min(from.y, to.y))
  return {
    x,
    y,
    width: Math.ceil(Math.max(from.x, to.x)) - x,
    height: Math.ceil(Math.max(from.y, to.y)) - y,
  }
}

export function viewport(source: { width: number; height: number }, steps: Stroke[]): Box {
  const crop = steps.findLast((step) => step.tool === 'crop')
  return crop ? boxBetween(crop) : { x: 0, y: 0, width: source.width, height: source.height }
}

export function drawStroke(ctx: CanvasRenderingContext2D, step: Stroke) {
  const { from, to, width, tool } = step
  if (tool === 'crop') return
  if (tool === 'redact' || tool === 'highlight') {
    const box = boxBetween(step)
    ctx.fillStyle = tool === 'redact' ? '#000' : '#ffdf3080'
    ctx.fillRect(box.x, box.y, box.width, box.height)
    return
  }
  ctx.strokeStyle = step.color
  ctx.lineWidth = width
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.beginPath()
  ctx.moveTo(from.x, from.y)
  for (const p of step.path) ctx.lineTo(p.x, p.y)
  ctx.lineTo(to.x, to.y)
  if (tool === 'arrow') {
    const angle = Math.atan2(to.y - from.y, to.x - from.x)
    const length = Math.min(Math.hypot(to.x - from.x, to.y - from.y) * 0.5, width * 5)
    for (const shift of [-0.55, 0.55]) {
      ctx.moveTo(to.x, to.y)
      ctx.lineTo(to.x - length * Math.cos(angle + shift), to.y - length * Math.sin(angle + shift))
    }
  }
  ctx.stroke()
}

// Repaint from the immutable original, retaining only small drawing commands
// for undo. The exported canvas has exactly the dimensions of the final crop.
export function render(
  canvas: HTMLCanvasElement,
  source: ImageBitmap,
  steps: Stroke[],
  pending?: Stroke,
  cursor?: Point,
) {
  const box = viewport(source, steps)
  const { x, y, width, height } = box
  if (canvas.width !== width) canvas.width = width
  if (canvas.height !== height) canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas unavailable')
  ctx.clearRect(0, 0, width, height)
  ctx.drawImage(source, x, y, width, height, 0, 0, width, height)
  ctx.save()
  ctx.translate(-x, -y)
  for (const step of steps) drawStroke(ctx, step)
  if (pending?.tool === 'crop') {
    const crop = boxBetween(pending)
    ctx.fillStyle = '#0009'
    ctx.beginPath()
    ctx.rect(x, y, width, height)
    ctx.rect(crop.x, crop.y, crop.width, crop.height)
    ctx.fill('evenodd')
    ctx.strokeStyle = '#fff'
    ctx.lineWidth = Math.max(1, width / 600)
    ctx.strokeRect(crop.x, crop.y, crop.width, crop.height)
  } else if (pending) drawStroke(ctx, pending)
  if (cursor) {
    const radius = Math.max(4, width / 70)
    ctx.beginPath()
    ctx.moveTo(cursor.x - radius, cursor.y)
    ctx.lineTo(cursor.x + radius, cursor.y)
    ctx.moveTo(cursor.x, cursor.y - radius)
    ctx.lineTo(cursor.x, cursor.y + radius)
    ctx.strokeStyle = '#000'
    ctx.lineWidth = radius / 3
    ctx.stroke()
    ctx.strokeStyle = '#fff'
    ctx.lineWidth = radius / 7
    ctx.stroke()
  }
  ctx.restore()
}
