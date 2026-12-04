import { beforeEach, describe, expect, it, vi } from 'vitest'

/** What ax-press is asked to do, and what it answers. */
const helperRuns: Array<string[]> = []
let helperAnswer = '{"ok":true,"role":"AXButton","label":"Share"}'
let helperError: Error | null = null

vi.mock('./targetAnchor', () => ({
  NEVER_READ_BUNDLE_IDS: new Set(['com.1password.1password'])
}))
vi.mock('node:child_process', () => ({
  execFile: (_file: string, args: string[], _options: unknown, done: (error: Error | null, stdout: string) => void) => {
    helperRuns.push(args)
    done(helperError, helperError ? '' : helperAnswer)
    return { stdin: null }
  }
}))
// The path only has to exist; the helper itself is mocked above.
vi.mock('node:fs', () => ({ existsSync: () => true }))

const { pressControlByName, setControlPresserPath } = await import('./axPress')

describe('pressing a control by the name the app gives it', () => {
  beforeEach(() => {
    helperRuns.length = 0
    helperAnswer = '{"ok":true,"role":"AXButton","label":"Share"}'
    helperError = null
    setControlPresserPath('/build/native/ax-press')
  })

  it('presses it and says what the app called it', async () => {
    expect(await pressControlByName(42, 'com.apple.finder', 'Share')).toEqual({ ok: true, label: 'Share', role: 'AXButton' })
    expect(helperRuns).toEqual([['42', 'Share']])
  })

  it('hands back what the window can press when nothing has that name', async () => {
    helperAnswer = '{"ok":false,"reason":"nothing called that","nearest":["Share","New Folder"]}'
    expect(await pressControlByName(42, 'com.apple.finder', 'Shair')).toEqual({
      ok: false,
      reason: 'nothing called that',
      nearest: ['Share', 'New Folder']
    })
  })

  it('never presses anything in an app Wiser does not read either', async () => {
    const result = await pressControlByName(42, 'com.1password.1password', 'Reveal')
    expect(result.ok).toBe(false)
    expect(helperRuns).toEqual([])
  })

  it('refuses a name that would read as an option rather than a control', async () => {
    const result = await pressControlByName(42, 'com.apple.finder', '--list')
    expect(result.ok).toBe(false)
    expect(helperRuns).toEqual([])
  })

  it('says so rather than claiming a press when the app never answers', async () => {
    helperError = new Error('timed out')
    const result = await pressControlByName(42, 'com.apple.finder', 'Share')
    expect(result).toEqual({ ok: false, reason: 'the app did not answer in time', nearest: [] })
  })

  it('treats an unreadable answer as a miss, never as a press', async () => {
    helperAnswer = 'not json at all'
    const result = await pressControlByName(42, 'com.apple.finder', 'Share')
    expect(result.ok).toBe(false)
  })

  it('does nothing at all off macOS, where there is no helper', async () => {
    setControlPresserPath(null)
    const result = await pressControlByName(42, 'com.apple.finder', 'Share')
    expect(result.ok).toBe(false)
    expect(helperRuns).toEqual([])
  })
})
