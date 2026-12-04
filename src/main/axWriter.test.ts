import { beforeEach, describe, expect, it, vi } from 'vitest'

const frontBundleId = vi.fn<() => Promise<string | null>>()
/** What ax-writer is asked to do, and what it answers. */
const helperRuns: Array<{ args: string[]; stdin: string }> = []
let helperAnswer = '{"ok":true,"role":"AXTextArea","characters":4}'

vi.mock('./targetAnchor', () => ({
  frontBundleId: () => frontBundleId(),
  NEVER_READ_BUNDLE_IDS: new Set(['com.1password.1password'])
}))
vi.mock('node:child_process', () => ({
  execFile: (_file: string, args: string[], _options: unknown, done: (error: Error | null, stdout: string) => void) => {
    const run = { args, stdin: '' }
    helperRuns.push(run)
    return {
      stdin: {
        end: (text: string) => {
          run.stdin = text
          done(null, helperAnswer)
        }
      }
    }
  }
}))
// The path only has to exist; the helper itself is mocked above.
vi.mock('node:fs', () => ({ existsSync: () => true }))

const { insertTextInBackground, setTextWriterPath } = await import('./axWriter')

describe('writing dictation into the app it was spoken to', () => {
  beforeEach(() => {
    helperRuns.length = 0
    helperAnswer = '{"ok":true,"role":"AXTextArea","characters":4}'
    setTextWriterPath('/build/native/ax-writer')
  })

  it('does nothing while they are still in that app, so the words are pasted as always', async () => {
    frontBundleId.mockResolvedValue('com.apple.Notes')
    expect(await insertTextInBackground(42, 'com.apple.Notes', 'hello', () => {})).toBe(false)
    expect(helperRuns).toEqual([])
  })

  it('writes into it once they have moved to another app', async () => {
    frontBundleId.mockResolvedValue('com.apple.Terminal')
    expect(await insertTextInBackground(42, 'com.apple.Notes', 'hello', () => {})).toBe(true)
    expect(helperRuns).toHaveLength(1)
    // The process, and the words on stdin rather than in the process list.
    expect(helperRuns[0]!.args).toEqual(['42'])
    expect(helperRuns[0]!.stdin).toBe('hello')
  })

  it('leaves the words with the caller when that app will not take them', async () => {
    frontBundleId.mockResolvedValue('com.apple.Terminal')
    helperAnswer = '{"ok":false,"reason":"the cursor is not in a text field (AXWebArea)"}'
    const logged: string[] = []
    expect(await insertTextInBackground(42, 'com.apple.Notes', 'hello', (message) => logged.push(message))).toBe(false)
    expect(logged.join(' ')).toContain('not in a text field')
  })

  it('never writes into a password manager, or without somewhere to write', async () => {
    frontBundleId.mockResolvedValue('com.apple.Terminal')
    expect(await insertTextInBackground(42, 'com.1password.1password', 'hello', () => {})).toBe(false)
    expect(await insertTextInBackground(undefined, 'com.apple.Notes', 'hello', () => {})).toBe(false)
    expect(await insertTextInBackground(42, 'com.apple.Notes', '', () => {})).toBe(false)
    expect(helperRuns).toEqual([])
  })

  it('pastes as before when it cannot tell which app is in front', async () => {
    frontBundleId.mockResolvedValue(null)
    expect(await insertTextInBackground(42, 'com.apple.Notes', 'hello', () => {})).toBe(false)
    expect(helperRuns).toEqual([])
  })
})
