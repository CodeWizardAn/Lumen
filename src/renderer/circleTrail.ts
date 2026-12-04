/**
 * Pure geometry and trail dynamics for the "Circle to ask" ink ribbon and comet tail.
 * Kept free of DOM/IPC globals so it stays easy to unit test.
 */

export interface TrailPoint {
  x: number
  y: number
  at: number
}

export interface StrokeBox {
  left: number
  top: number
  right: number
  bottom: number
}

export interface Spark {
  x: number
  y: number
  vx: number
  vy: number
  size: number
  bornAt: number
  lifeMs: number
}

export const TAIL_MAX_AGE_MS = 260
export const HOVER_TAIL_MAX_AGE_MS = 180
const MIN_SPARK_SPEED_PX_PER_SEC = 280
const SPARK_LIFE_MS = 240

/** Adds a point when the pointer moved at least `minSpacingPx`; returns whether it was kept and step distance. */
export function appendTrailPoint(trail: TrailPoint[], point: TrailPoint, minSpacingPx: number): { added: boolean; distance: number } {
  const last = trail[trail.length - 1]
  if (!last) {
    trail.push(point)
    return { added: true, distance: 0 }
  }
  const distance = Math.hypot(point.x - last.x, point.y - last.y)
  if (distance < minSpacingPx) return { added: false, distance: 0 }
  trail.push(point)
  return { added: true, distance }
}

/** Keeps trail points within `maxAgeMs` of `now` (plus one older anchor point so the tail never pops). */
export function pruneTrail(trail: readonly TrailPoint[], now: number, maxAgeMs: number): TrailPoint[] {
  const cutoff = now - maxAgeMs
  let firstFresh = trail.findIndex((point) => point.at >= cutoff)
  if (firstFresh === -1) return []
  if (firstFresh > 0) firstFresh -= 1
  return trail.slice(firstFresh)
}

/** Spawns subtle ink embers behind fast sweeps, capped at `maxSparks`. */
export function maybeSpawnSparks(
  sparks: Spark[],
  previous: TrailPoint,
  next: TrailPoint,
  now: number,
  maxSparks: number,
  random: () => number = Math.random
): void {
  const dtSeconds = Math.max(0.004, (next.at - previous.at) / 1000)
  const dx = next.x - previous.x
  const dy = next.y - previous.y
  const distance = Math.hypot(dx, dy)
  const speed = distance / dtSeconds
  if (speed < MIN_SPARK_SPEED_PX_PER_SEC || distance <= 0) return

  const count = speed > 900 ? 2 : 1
  const dirX = dx / distance
  const dirY = dy / distance
  const normalX = -dirY
  const normalY = dirX

  for (let i = 0; i < count; i++) {
    if (sparks.length >= maxSparks) sparks.shift()
    const spread = (random() - 0.5) * 90
    const backSpeed = 24 + random() * 44
    sparks.push({
      x: next.x - dirX * 4 + normalX * (random() - 0.5) * 4,
      y: next.y - dirY * 4 + normalY * (random() - 0.5) * 4,
      vx: -dirX * backSpeed + normalX * spread,
      vy: -dirY * backSpeed + normalY * spread,
      size: 1.2 + random() * 1.4,
      bornAt: now,
      lifeMs: SPARK_LIFE_MS * (0.75 + random() * 0.4)
    })
  }
}

/** Advances active sparks with smooth air drag and drops expired ones. */
export function stepSparks(sparks: readonly Spark[], dtSeconds: number, now: number): Spark[] {
  const drag = Math.exp(-5.5 * dtSeconds)
  const alive: Spark[] = []
  for (const spark of sparks) {
    if (now - spark.bornAt >= spark.lifeMs) continue
    alive.push({
      ...spark,
      x: spark.x + spark.vx * dtSeconds,
      y: spark.y + spark.vy * dtSeconds,
      vx: spark.vx * drag,
      vy: spark.vy * drag
    })
  }
  return alive
}

export function boundingBox(points: readonly Pick<TrailPoint, 'x' | 'y'>[]): StrokeBox {
  let left = Infinity
  let top = Infinity
  let right = -Infinity
  let bottom = -Infinity
  for (const point of points) {
    if (point.x < left) left = point.x
    if (point.y < top) top = point.y
    if (point.x > right) right = point.x
    if (point.y > bottom) bottom = point.y
  }
  return { left, top, right, bottom }
}

export function growTo(box: StrokeBox, minSize: number): StrokeBox {
  const centerX = (box.left + box.right) / 2
  const centerY = (box.top + box.bottom) / 2
  const halfWidth = Math.max(box.right - box.left, minSize) / 2
  const halfHeight = Math.max(box.bottom - box.top, minSize) / 2
  return { left: centerX - halfWidth, top: centerY - halfHeight, right: centerX + halfWidth, bottom: centerY + halfHeight }
}

/** Traces a smooth midpoint quadratic curve onto a canvas context. */
export function traceSmoothPath(context: CanvasRenderingContext2D, points: readonly Pick<TrailPoint, 'x' | 'y'>[]): void {
  if (points.length === 0) return
  const first = points[0]!
  context.beginPath()
  context.moveTo(first.x, first.y)
  if (points.length === 1) {
    context.lineTo(first.x + 0.01, first.y)
    return
  }
  for (let index = 1; index < points.length - 1; index += 1) {
    const current = points[index]!
    const next = points[index + 1]!
    context.quadraticCurveTo(current.x, current.y, (current.x + next.x) / 2, (current.y + next.y) / 2)
  }
  const last = points[points.length - 1]!
  context.lineTo(last.x, last.y)
}
