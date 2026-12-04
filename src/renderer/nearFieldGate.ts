/**
 * Telling the speaker apart from the room.
 *
 * A spectral voice detector cannot do this, because the people around the speaker are
 * also speaking: their energy sits in the same band, crosses zero at the same rate and
 * carries the same pitch. Every acoustic test for "is this a voice" says yes to all of
 * them, which is correct and useless. In a room full of people the detector latches onto
 * whoever is loudest nearby and the transcript comes back carrying half of someone
 * else's sentence.
 *
 * The one thing that does separate them is distance, which arrives as level. A mouth
 * about 5 cm from the microphone against a voice about 2 m away is a ratio of roughly
 * forty to one in pressure by the inverse square law, while the quietest and loudest
 * syllables inside one person's sentence span about eight to one. Those two ranges do
 * not overlap, so a gate placed between them keeps every syllable the speaker utters and
 * drops voices that are merely in the same room.
 *
 * Both reference levels are measured from the signal as it arrives, so this calibrates
 * itself to the actual room rather than to any assumption about it:
 *
 *   - the room is followed from the frames this gate rejects, which are exactly the
 *     silence and the far voices, so a loud sentence can never drag the floor up above
 *     itself and a genuinely noisy room is still measured as noisy;
 *   - the near voice is followed from the frames it admits, rising quickly so the speaker
 *     is found within a syllable or two and falling slowly so a pause does not lose them.
 *
 * Until a near voice has been established clearly above the room, the gate stays open.
 * A quiet room has nothing to separate and must not be made harder to talk into.
 */

/**
 * How far below the near voice a frame may sit and still be the same person. Between the
 * eight to one span of one voice's own syllables and the forty to one of near against far.
 */
export const NEAR_FIELD_RANGE = 14
/**
 * The near voice has to stand this far above the room before the gate is believed. Below
 * it there is no near voice to compare against, only a room, so nothing is rejected for
 * being far away.
 */
export const ESTABLISHED_OVER_ROOM = 6
/** Climbing to a voice: within a syllable, so the first word is not spent calibrating. */
const NEAR_RISE = 0.4
/** Leaving one: slow enough to hold through a pause, quick enough to follow a move. */
const NEAR_FALL = 0.004
/** Following the room down to a quieter one. */
const ROOM_FALL = 0.2
/** Following it up, slower, so one slammed door is not mistaken for a noisy room. */
const ROOM_RISE = 0.02

export interface NearFieldGateOptions {
  /** Starting guess at the room, followed from there. */
  roomLevel?: number
  /** Loudest frame this gate will admit relative to the near voice. */
  nearFieldRange?: number
  /** How far the near voice must stand above the room before being trusted. */
  establishedOverRoom?: number
}

/** What the gate decided and what it believes, for the log. Never decides anything. */
export interface NearFieldReport {
  roomLevel: number
  nearLevel: number
  /** True once a near voice stands clearly above the room, so far voices are being dropped. */
  established: boolean
  /** Frames that sounded like a voice and were dropped for being too far away. */
  farVoiceFrames: number
}

export class NearFieldGate {
  private room: number
  private near = 0
  private farVoiceFrames = 0
  private readonly nearFieldRange: number
  private readonly establishedOverRoom: number

  constructor(options: NearFieldGateOptions = {}) {
    this.room = options.roomLevel ?? 0.003
    this.nearFieldRange = options.nearFieldRange ?? NEAR_FIELD_RANGE
    this.establishedOverRoom = options.establishedOverRoom ?? ESTABLISHED_OVER_ROOM
  }

  get roomLevel(): number {
    return this.room
  }

  get nearLevel(): number {
    return this.near
  }

  /** True once there is a near voice to measure against. While false nothing is rejected as far. */
  get established(): boolean {
    return this.near > this.room * this.establishedOverRoom
  }

  /**
   * Whether this frame is the person the microphone belongs to.
   *
   * @param level     Loudness of the frame in the speech band.
   * @param voiceLike Whether the acoustic tests already called it a voice.
   * @param speaking  Whether the detector is mid-phrase. A trailing syllable is not the room.
   */
  admit(level: number, voiceLike: boolean, speaking = false): boolean {
    const safeLevel = Number.isFinite(level) && level > 0 ? level : 0
    // Mid-phrase, a quiet frame is the speaker's own soft syllable (an unvoiced start, a trailing word), not
    // someone across the room: cutting it there ended phrases early and dropped words even in a silent room.
    // Distance decides only whether a new phrase begins, which is where another person's voice gets in.
    const far = !speaking && this.established && safeLevel * this.nearFieldRange < this.near
    const admitted = voiceLike && !far

    if (admitted) {
      const rate = safeLevel > this.near ? NEAR_RISE : NEAR_FALL
      this.near += (safeLevel - this.near) * rate
      return true
    }

    if (voiceLike) this.farVoiceFrames += 1
    // Only what the gate turned away describes the room, and only between phrases, so
    // neither the speaker's own sentence nor the quiet tail of it can raise the floor.
    if (!speaking) {
      const rate = safeLevel < this.room ? ROOM_FALL : ROOM_RISE
      this.room += (safeLevel - this.room) * rate
    }
    return false
  }

  report(): NearFieldReport {
    return {
      roomLevel: this.room,
      nearLevel: this.near,
      established: this.established,
      farVoiceFrames: this.farVoiceFrames
    }
  }

  reset(): void {
    this.near = 0
    this.farVoiceFrames = 0
  }
}
