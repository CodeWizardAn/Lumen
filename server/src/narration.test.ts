import { describe, expect, it } from 'vitest'
import { narrate, NarrationFeed, speakingMs, STEP_WAIT_MAX_MS, type NarrationPorts } from './narration'

/** A drawing that reaches steps at set times, and a clock that only moves when the narration waits. */
function simulation(drawing: { stepsAt: Array<[ms: number, step: number]>; overAt?: number }) {
  let time = 0
  let steps = 0
  let isOver = false
  let cancelled = false
  const said: Array<{ step: number; at: number }> = []
  const revealed: Array<{ step: number; at: number }> = []
  const advanceTo = (target: number): void => {
    time = Math.max(time, target)
    for (const [at, step] of drawing.stepsAt) if (at <= time) steps = Math.max(steps, step)
    if (drawing.overAt !== undefined && drawing.overAt <= time) isOver = true
  }
  const nextEvent = (): number => Math.min(...[...drawing.stepsAt.map(([at]) => at), ...(drawing.overAt === undefined ? [] : [drawing.overAt])].filter((at) => at > time), Number.POSITIVE_INFINITY)
  const ports: NarrationPorts = {
    drawnSteps: () => steps,
    isDrawingOver: () => isOver,
    nextChange: async (ms) => advanceTo(Math.min(nextEvent(), time + ms)),
    say: (_line, step) => said.push({ step, at: time }),
    reveal: (step) => revealed.push({ step, at: time }),
    isCancelled: () => cancelled,
    now: () => time,
    sleep: async (ms) => advanceTo(time + ms)
  }
  advanceTo(0)
  return { ports, said, revealed, cancel: () => (cancelled = true) }
}

const LINE = 'The client sends SYN to ask for a connection.'
const LINE_MS = speakingMs(LINE) + 300

describe('narrate', () => {
  it('says each line when its step is on the picture, and shows the step with it', async () => {
    const run = simulation({ stepsAt: [[1_000, 1], [9_000, 2], [14_000, 3]], overAt: 20_000 })
    await narrate([LINE, LINE, LINE], run.ports)
    expect(run.said.map((line) => line.at)).toEqual([1_000, 9_000, 14_000])
    expect(run.revealed).toEqual(run.said)
  })

  it('never talks over itself when the picture is ahead: a line waits for the voice', async () => {
    const run = simulation({ stepsAt: [[0, 3]], overAt: 1_000 })
    await narrate([LINE, LINE, LINE], run.ports)
    expect(run.said.map((line) => line.at)).toEqual([0, LINE_MS, LINE_MS * 2])
  })

  it('waits for the opening line to be spoken first', async () => {
    const run = simulation({ stepsAt: [[0, 1]], overAt: 100 })
    await narrate([LINE], run.ports, 4_000)
    expect(run.said[0]?.at).toBe(4_000)
  })

  it('says a line anyway when its step never shows up, after waiting a while', async () => {
    const run = simulation({ stepsAt: [[0, 1]] })
    await narrate([LINE, LINE], run.ports)
    expect(run.said[0]?.at).toBe(0)
    expect(run.said[1]?.at).toBe(LINE_MS + STEP_WAIT_MAX_MS)
  })

  it('carries on at the pace of speech once the drawing is over, even with steps missing', async () => {
    const run = simulation({ stepsAt: [[0, 1]], overAt: 500 })
    await narrate([LINE, LINE, LINE], run.ports)
    expect(run.said.map((line) => line.step)).toEqual([1, 2, 3])
    expect(run.said[1]!.at).toBe(LINE_MS)
  })

  it('stops when the answer has stopped listening', async () => {
    const run = simulation({ stepsAt: [[0, 3]], overAt: 100 })
    run.cancel()
    await narrate([LINE, LINE], run.ports)
    expect(run.said).toEqual([])
  })
})

describe('NarrationFeed', () => {
  it('hands over lines as they are pushed, and ends when closed', async () => {
    const feed = new NarrationFeed()
    feed.begin()
    const received: string[] = []
    const draining = feed.drain(async (line) => void received.push(line))
    feed.push('one')
    await Promise.resolve()
    feed.push('two')
    feed.close()
    await draining
    expect(received).toEqual(['one', 'two'])
  })

  it('is too late to begin once the answer text has ended', () => {
    const feed = new NarrationFeed()
    feed.seal()
    expect(feed.begin()).toBe(false)
    const begun = new NarrationFeed()
    expect(begun.begin()).toBe(true)
    begun.seal()
    expect(begun.hasBegun).toBe(true)
  })

  it('does nothing when no picture is being narrated', async () => {
    const feed = new NarrationFeed()
    await feed.drain(async () => {
      throw new Error('nothing to say')
    })
  })

  it('is given up when the answer can no longer be written to', async () => {
    const feed = new NarrationFeed()
    feed.begin()
    feed.push('one')
    await expect(
      feed.drain(async () => {
        throw new Error('hung up')
      })
    ).rejects.toThrow('hung up')
    expect(feed.hasBeenGivenUp).toBe(true)
  })
})
