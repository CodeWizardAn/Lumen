/**
 * Small physics helpers for the buddy's motion. Everything is stepped with the
 * real frame time, so motion looks the same at 60 Hz and 120 Hz.
 */

/** A damped spring pulling `value` toward `target`. */
export class Spring {
  value: number
  target: number
  velocity = 0

  /**
   * `dampingRatio` 1 = critically damped (arrives with no overshoot);
   * below 1 overshoots a little, which reads as a playful "pop".
   */
  constructor(
    initialValue: number,
    /** Public so a caller can retune a live spring (reduced motion stiffens it and stops the overshoot). */
    public stiffness: number,
    public dampingRatio: number
  ) {
    this.value = initialValue
    this.target = initialValue
  }

  /** Jumps straight to a value, e.g. the first frame after appearing. */
  snapTo(value: number): void {
    this.value = value
    this.target = value
    this.velocity = 0
  }

  step(deltaSeconds: number): number {
    const damping = 2 * this.dampingRatio * Math.sqrt(this.stiffness)
    // Fixed sub-steps keep stiff springs stable when a frame arrives late.
    const subSteps = Math.max(1, Math.ceil(deltaSeconds / (1 / 240)))
    const subStepSeconds = deltaSeconds / subSteps
    for (let stepIndex = 0; stepIndex < subSteps; stepIndex++) {
      const acceleration = this.stiffness * (this.target - this.value) - damping * this.velocity
      this.velocity += acceleration * subStepSeconds
      this.value += this.velocity * subStepSeconds
    }
    return this.value
  }

  isAtRest(tolerance = 0.001): boolean {
    return Math.abs(this.target - this.value) < tolerance && Math.abs(this.velocity) < tolerance * 10
  }
}

/**
 * Moves `current` toward `target` with different speeds for rising and falling,
 * like a VU meter: the buddy jumps with a syllable and settles back gently.
 */
export function followLevel(
  current: number,
  target: number,
  deltaSeconds: number,
  riseTimeSeconds: number,
  fallTimeSeconds: number
): number {
  const timeConstant = target > current ? riseTimeSeconds : fallTimeSeconds
  return current + (target - current) * (1 - Math.exp(-deltaSeconds / timeConstant))
}
