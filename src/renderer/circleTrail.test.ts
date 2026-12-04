import { describe, expect, it } from 'vitest'
import { appendTrailPoint, boundingBox, growTo, maybeSpawnSparks, pruneTrail, stepSparks, type Spark, type TrailPoint } from './circleTrail'

describe('circleTrail helpers', () => {
  it('filters closely spaced points and accumulates travel distance', () => {
    const trail: TrailPoint[] = []
    expect(appendTrailPoint(trail, { x: 10, y: 10, at: 0 }, 2)).toEqual({ added: true, distance: 0 })
    expect(appendTrailPoint(trail, { x: 11, y: 10, at: 5 }, 2)).toEqual({ added: false, distance: 0 })
    expect(appendTrailPoint(trail, { x: 14, y: 10, at: 10 }, 2)).toEqual({ added: true, distance: 4 })
    expect(trail).toHaveLength(2)
  })

  it('keeps fresh tail points plus one older anchor point and drops stale ones', () => {
    const trail = [
      { x: 0, y: 0, at: 100 },
      { x: 10, y: 0, at: 200 },
      { x: 20, y: 0, at: 350 },
      { x: 30, y: 0, at: 450 }
    ]
    const pruned = pruneTrail(trail, 500, 200)
    expect(pruned.map((p) => p.at)).toEqual([200, 350, 450])
    expect(pruneTrail(trail, 900, 200)).toEqual([])
  })

  it('spawns capped sparks on fast sweeps and advances/expires them', () => {
    const sparks: Spark[] = []
    maybeSpawnSparks(sparks, { x: 0, y: 0, at: 100 }, { x: 60, y: 0, at: 116 }, 116, 4, () => 0.5)
    expect(sparks.length).toBeGreaterThan(0)
    expect(sparks.length).toBeLessThanOrEqual(4)

    // Slow movement shouldn't spawn sparks.
    const countBefore = sparks.length
    maybeSpawnSparks(sparks, { x: 60, y: 0, at: 200 }, { x: 62, y: 0, at: 300 }, 300, 4, () => 0.5)
    expect(sparks).toHaveLength(countBefore)

    const stepped = stepSparks(sparks, 0.016, 132)
    expect(stepped.length).toBe(sparks.length)
    expect(stepSparks(sparks, 0.016, 600)).toEqual([])
  })

  it('computes and grows bounding boxes symmetrically', () => {
    const box = boundingBox([
      { x: 10, y: 20 },
      { x: 18, y: 24 }
    ])
    expect(box).toEqual({ left: 10, top: 20, right: 18, bottom: 24 })
    expect(growTo(box, 32)).toEqual({ left: -2, top: 6, right: 30, bottom: 38 })
  })
})
