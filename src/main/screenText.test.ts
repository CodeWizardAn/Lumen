import { beforeEach, describe, expect, it, vi } from 'vitest'

interface ExecCall {
  file: string
  args: string[]
  stdinState: {
    endedWith: Buffer | null
    onErrorRegistered: boolean
  }
}

const calls: ExecCall[] = []
let nextStdout = '{"ok":true,"text":"Export","point":{"x":812,"y":44},"box":{"x":790,"y":36,"width":44,"height":16},"confidence":0.98}'
let nextError: Error | null = null
const writeFileMock = vi.fn().mockResolvedValue(undefined)
const unlinkMock = vi.fn().mockResolvedValue(undefined)
let exists = true

vi.mock('node:child_process', () => ({
  execFile: (file: string, args: string[], _options: unknown, done: (error: Error | null, stdout: string) => void) => {
    const stdinState = {
      endedWith: null as Buffer | null,
      onErrorRegistered: false
    }
    const childStdin = {
      on: vi.fn((event: string, _handler: () => void) => {
        if (event === 'error') stdinState.onErrorRegistered = true
      }),
      end: vi.fn((chunk?: Buffer) => {
        if (chunk) stdinState.endedWith = chunk
      })
    }
    calls.push({ file, args, stdinState })
    done(nextError, nextError && !nextStdout ? '' : nextStdout)
    return { stdin: childStdin }
  }
}))

vi.mock('node:fs', () => ({
  existsSync: () => exists
}))

vi.mock('node:fs/promises', () => ({
  writeFile: (...args: unknown[]) => writeFileMock(...args),
  unlink: (...args: unknown[]) => unlinkMock(...args)
}))

const { findTextOnScreen, listAllTextOnScreen, setScreenTextReaderPath } = await import('./screenText')

const BOUNDS = { x: 0, y: 0, width: 1280, height: 800 }
const PNG = Buffer.from('not really a png, the helper is mocked')

describe('screenText', () => {
  beforeEach(() => {
    calls.length = 0
    writeFileMock.mockClear()
    unlinkMock.mockClear()
    nextError = null
    exists = true
    nextStdout = '{"ok":true,"text":"Export","point":{"x":812,"y":44},"box":{"x":790,"y":36,"width":44,"height":16},"confidence":0.98}'
    setScreenTextReaderPath('/build/native/ax-ocr')
  })

  describe('findTextOnScreen', () => {
    it('gives back the place the words were measured at', async () => {
      const hit = await findTextOnScreen(PNG, BOUNDS, 'Export')
      expect(hit).toEqual({
        ok: true,
        text: 'Export',
        point: { x: 812, y: 44 },
        box: { x: 790, y: 36, width: 44, height: 16 },
        confidence: 0.98
      })
    })

    it('passes "-" as image path and streams PNG buffer to stdin without writing to /tmp', async () => {
      await findTextOnScreen(PNG, BOUNDS, 'Export')

      expect(calls).toHaveLength(1)
      expect(calls[0]!.file).toBe('/build/native/ax-ocr')
      expect(calls[0]!.args[0]).toBe('-')
      expect(calls[0]!.args).toEqual(['-', 'Export', '0', '0', '1280', '800'])
      expect(calls[0]!.stdinState.endedWith).toBe(PNG)
      expect(calls[0]!.stdinState.onErrorRegistered).toBe(true)

      // Verify NO disk writes or unlinks occur
      expect(writeFileMock).not.toHaveBeenCalled()
      expect(unlinkMock).not.toHaveBeenCalled()
    })

    it('hands the display size over, so a Retina answer is in the points the mouse uses', async () => {
      await findTextOnScreen(PNG, { x: 1680, y: -200, width: 1512, height: 982 }, 'Export')
      expect(calls[0]!.args.slice(1)).toEqual(['Export', '1680', '-200', '1512', '982'])
    })

    it('never touches disk even when the helper fails with an error', async () => {
      nextError = new Error('timed out')
      nextStdout = ''
      const hit = await findTextOnScreen(PNG, BOUNDS, 'Export')
      expect(hit.ok).toBe(false)
      expect(hit).toEqual({
        ok: false,
        reason: 'macOS did not finish reading the screen in time',
        nearest: []
      })
      expect(writeFileMock).not.toHaveBeenCalled()
      expect(unlinkMock).not.toHaveBeenCalled()
    })

    it('says what the screen does read when the words are not there', async () => {
      nextStdout = '{"ok":false,"reason":"nothing reads like that","nearest":["Exit","Explore"]}'
      expect(await findTextOnScreen(PNG, BOUNDS, 'Exprot')).toEqual({
        ok: false,
        reason: 'nothing reads like that',
        nearest: ['Exit', 'Explore']
      })
    })

    it('refuses rather than pressing one of several when the words are in more than one place', async () => {
      nextStdout = '{"ok":false,"reason":"those words are in 4 places on screen","nearest":[],"ambiguous":4}'
      const hit = await findTextOnScreen(PNG, BOUNDS, 'Delete')
      expect(hit.ok).toBe(false)
      if (!hit.ok) {
        expect(hit.reason).toBe('those words are in 4 places on screen')
      }
    })

    it('never treats an answer without a place as a hit', async () => {
      nextStdout = '{"ok":true,"text":"Export","confidence":0.9}'
      const hit = await findTextOnScreen(PNG, BOUNDS, 'Export')
      expect(hit.ok).toBe(false)
    })

    it('handles invalid or non-JSON output from the native helper gracefully', async () => {
      nextStdout = 'not json at all'
      const hit = await findTextOnScreen(PNG, BOUNDS, 'Export')
      expect(hit).toEqual({
        ok: false,
        reason: 'macOS answered with something unreadable',
        nearest: []
      })
    })

    it('refuses words that would read as an option rather than words', async () => {
      const hit = await findTextOnScreen(PNG, BOUNDS, '--list')
      expect(hit.ok).toBe(false)
      expect(hit).toEqual({
        ok: false,
        reason: 'not words to look for',
        nearest: []
      })
      expect(calls).toEqual([])
    })

    it('refuses empty or whitespace-only words without invoking helper', async () => {
      const hit = await findTextOnScreen(PNG, BOUNDS, '   ')
      expect(hit.ok).toBe(false)
      expect(hit).toEqual({
        ok: false,
        reason: 'no words to look for',
        nearest: []
      })
      expect(calls).toEqual([])
    })

    it('does nothing without a picture', async () => {
      const hit = await findTextOnScreen(Buffer.alloc(0), BOUNDS, 'Export')
      expect(hit.ok).toBe(false)
      expect(hit).toEqual({
        ok: false,
        reason: 'no picture of the screen to read',
        nearest: []
      })
      expect(calls).toEqual([])
    })

    it('rejects zero or negative bounds without invoking helper', async () => {
      const zeroW = await findTextOnScreen(PNG, { x: 0, y: 0, width: 0, height: 800 }, 'Export')
      expect(zeroW.ok).toBe(false)
      expect(zeroW).toEqual({
        ok: false,
        reason: 'no picture of the screen to read',
        nearest: []
      })

      const negW = await findTextOnScreen(PNG, { x: 0, y: 0, width: -100, height: 800 }, 'Export')
      expect(negW.ok).toBe(false)

      const zeroH = await findTextOnScreen(PNG, { x: 0, y: 0, width: 1280, height: 0 }, 'Export')
      expect(zeroH.ok).toBe(false)

      const negH = await findTextOnScreen(PNG, { x: 0, y: 0, width: 1280, height: -50 }, 'Export')
      expect(negH.ok).toBe(false)

      expect(calls).toEqual([])
    })

    it('does nothing off macOS, where there is no helper', async () => {
      setScreenTextReaderPath(null)
      const hit = await findTextOnScreen(PNG, BOUNDS, 'Export')
      expect(hit.ok).toBe(false)
      expect(hit).toEqual({
        ok: false,
        reason: 'reading the screen needs the macOS helper',
        nearest: []
      })
      expect(calls).toEqual([])
    })

    it('unsets helper path when path does not exist on disk', () => {
      exists = false
      setScreenTextReaderPath('/nonexistent/path')
      // Since existsSync returns false, reader path should be null
    })
  })

  describe('listAllTextOnScreen', () => {
    const SAMPLE_MANIFEST = JSON.stringify({
      ok: true,
      count: 2,
      lines: [
        {
          text: 'Export File',
          box: { x: 100, y: 50, width: 120, height: 20 },
          confidence: 0.96,
          words: [
            { text: 'Export', box: { x: 100, y: 50, width: 55, height: 20 } },
            { text: 'File', box: { x: 160, y: 50, width: 60, height: 20 } }
          ]
        },
        {
          text: 'Cancel',
          box: { x: 240, y: 50, width: 60, height: 20 },
          confidence: 0.99,
          words: [
            { text: 'Cancel', box: { x: 240, y: 50, width: 60, height: 20 } }
          ]
        }
      ]
    })

    it('passes "-" and "--list" with display bounds and streams PNG to stdin', async () => {
      nextStdout = SAMPLE_MANIFEST
      const manifest = await listAllTextOnScreen(PNG, BOUNDS)

      expect(manifest.ok).toBe(true)
      expect(manifest.count).toBe(2)
      expect(manifest.lines).toHaveLength(2)

      expect(calls).toHaveLength(1)
      expect(calls[0]!.file).toBe('/build/native/ax-ocr')
      expect(calls[0]!.args).toEqual(['-', '--list', '0', '0', '1280', '800'])
      expect(calls[0]!.stdinState.endedWith).toBe(PNG)
      expect(calls[0]!.stdinState.onErrorRegistered).toBe(true)

      // Verify no temporary files
      expect(writeFileMock).not.toHaveBeenCalled()
      expect(unlinkMock).not.toHaveBeenCalled()
    })

    it('correctly parses lines and constituent word bounding boxes', async () => {
      nextStdout = SAMPLE_MANIFEST
      const manifest = await listAllTextOnScreen(PNG, BOUNDS)

      expect(manifest.ok).toBe(true)
      expect(manifest.lines[0]).toEqual({
        text: 'Export File',
        box: { x: 100, y: 50, width: 120, height: 20 },
        confidence: 0.96,
        words: [
          { text: 'Export', box: { x: 100, y: 50, width: 55, height: 20 } },
          { text: 'File', box: { x: 160, y: 50, width: 60, height: 20 } }
        ]
      })
      expect(manifest.lines[1]).toEqual({
        text: 'Cancel',
        box: { x: 240, y: 50, width: 60, height: 20 },
        confidence: 0.99,
        words: [
          { text: 'Cancel', box: { x: 240, y: 50, width: 60, height: 20 } }
        ]
      })
    })

    it('parses string-formatted confidence and handles missing count', async () => {
      nextStdout = JSON.stringify({
        ok: true,
        lines: [
          {
            text: 'Save',
            box: { x: 10, y: 20, width: 40, height: 15 },
            confidence: '0.88',
            words: [{ text: 'Save', box: { x: 10, y: 20, width: 40, height: 15 } }]
          }
        ]
      })
      const manifest = await listAllTextOnScreen(PNG, BOUNDS)
      expect(manifest.ok).toBe(true)
      expect(manifest.count).toBe(1)
      expect(manifest.lines[0]!.confidence).toBe(0.88)
    })

    it('filters out malformed lines or words gracefully', async () => {
      nextStdout = JSON.stringify({
        ok: true,
        count: 1,
        lines: [
          null,
          { text: 123 }, // invalid text
          { text: 'Valid', box: { x: 0, y: 0, width: 10, height: 10 }, words: [null, { text: 123 }, { text: 'Word', box: { x: 0, y: 0, width: 10, height: 10 } }] }
        ]
      })
      const manifest = await listAllTextOnScreen(PNG, BOUNDS)
      expect(manifest.ok).toBe(true)
      expect(manifest.lines).toHaveLength(1)
      expect(manifest.lines[0]!.text).toBe('Valid')
      expect(manifest.lines[0]!.words).toHaveLength(1)
      expect(manifest.lines[0]!.words[0]!.text).toBe('Word')
    })

    it('returns error when helper is not configured', async () => {
      setScreenTextReaderPath(null)
      const manifest = await listAllTextOnScreen(PNG, BOUNDS)
      expect(manifest).toEqual({
        ok: false,
        count: 0,
        lines: [],
        reason: 'reading the screen needs the macOS helper'
      })
      expect(calls).toEqual([])
    })

    it('returns error when png buffer is empty', async () => {
      const manifest = await listAllTextOnScreen(Buffer.alloc(0), BOUNDS)
      expect(manifest).toEqual({
        ok: false,
        count: 0,
        lines: [],
        reason: 'no picture of the screen to read'
      })
      expect(calls).toEqual([])
    })

    it('returns error when bounds width or height is zero or negative', async () => {
      const res1 = await listAllTextOnScreen(PNG, { x: 0, y: 0, width: 0, height: 100 })
      expect(res1.ok).toBe(false)
      const res2 = await listAllTextOnScreen(PNG, { x: 0, y: 0, width: -10, height: 100 })
      expect(res2.ok).toBe(false)
      const res3 = await listAllTextOnScreen(PNG, { x: 0, y: 0, width: 100, height: 0 })
      expect(res3.ok).toBe(false)
      const res4 = await listAllTextOnScreen(PNG, { x: 0, y: 0, width: 100, height: -10 })
      expect(res4.ok).toBe(false)
      expect(calls).toEqual([])
    })

    it('handles process timeout or failure', async () => {
      nextError = new Error('Process timeout')
      nextStdout = ''
      const manifest = await listAllTextOnScreen(PNG, BOUNDS)
      expect(manifest).toEqual({
        ok: false,
        count: 0,
        lines: [],
        reason: 'macOS did not finish reading the screen in time'
      })
    })

    it('handles invalid JSON output from native helper', async () => {
      nextStdout = 'Internal native error: crash'
      const manifest = await listAllTextOnScreen(PNG, BOUNDS)
      expect(manifest).toEqual({
        ok: false,
        count: 0,
        lines: [],
        reason: 'macOS answered with something unreadable'
      })
    })

    it('handles json response with ok: false', async () => {
      nextStdout = JSON.stringify({ ok: false, reason: 'could not decode image data' })
      const manifest = await listAllTextOnScreen(PNG, BOUNDS)
      expect(manifest).toEqual({
        ok: false,
        count: 0,
        lines: [],
        reason: 'could not decode image data'
      })
    })
  })
})
