import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

// A pretend home folder, so the search for "wisey" runs in a temp project and never in the real one.
const home = mkdtempSync(join(tmpdir(), 'wiser-anchor-'))
vi.mock('node:os', async (importOriginal) => ({ ...(await importOriginal<typeof import('node:os')>()), homedir: () => home }))

const { findFileFromTitle, pickOtherWindows, readGroundTruth, readSelectionForQuestion, SECRET_FILE, setTextReaderPath } = await import('./targetAnchor')

const project = join(home, 'dev', 'wisey')
const write = (relativePath: string, text: string, modifiedSecondsAgo = 0): string => {
  const path = join(project, relativePath)
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, text)
  const at = Date.now() / 1000 - modifiedSecondsAgo
  utimesSync(path, at, at)
  return path
}
const anchorFor = (documentPath: string | null, windowTitle = 'auth.ts — wisey') => ({ bundleId: 'com.microsoft.VSCode', appName: 'Code', windowTitle, documentPath })
const log = (): void => {}

beforeAll(() => {
  write('src/main/auth.ts', 'export const auth = 1\n')
  write('old/auth.ts', 'old copy\n', 3600)
  write('node_modules/lib/auth.ts', 'not this one\n')
})
afterAll(() => rmSync(home, { recursive: true, force: true }))

describe('findFileFromTitle', () => {
  it('finds the file from a VS Code title, newest copy first', () => {
    expect(findFileFromTitle('● auth.ts — wisey — Visual Studio Code')).toBe(join(project, 'src/main/auth.ts'))
  })

  it('skips node_modules', () => {
    expect(findFileFromTitle('auth.ts — wisey')).not.toContain('node_modules')
  })

  it('gives nothing for titles without a file and folder', () => {
    expect(findFileFromTitle('Welcome — wisey')).toBeNull()
    expect(findFileFromTitle('auth.ts')).toBeNull()
    expect(findFileFromTitle('Visual Studio Code')).toBeNull()
  })

  it('gives nothing for a folder that is not in a project root', () => {
    expect(findFileFromTitle('auth.ts — somewhere-else')).toBeNull()
  })
})

describe('SECRET_FILE', () => {
  it.each(['.env', '.env.local', 'config/.env.production', 'id_rsa', 'id_ed25519.pub', 'server.pem', 'app.key', 'cert.p12', 'credentials.json', '.npmrc', '.netrc', 'secrets.yaml'])(
    'blocks %s',
    (path) => expect(SECRET_FILE.test(path)).toBe(true)
  )

  it.each(['env.ts', 'keys.md', 'src/environment.ts', 'credentials-form.tsx', 'secretary.py', 'README.md'])('allows %s', (path) => expect(SECRET_FILE.test(path)).toBe(false))
})

describe('readGroundTruth', () => {
  it('reads the whole file, labelled without the home folder', async () => {
    const path = write('src/app.ts', 'line 1\nline 2\n')
    const truth = await readGroundTruth(anchorFor(path, 'app.ts — wisey'), log)
    expect(truth).toEqual({ kind: 'file', label: 'wisey/src/app.ts', text: 'line 1\nline 2\n', filePath: path })
  })

  it('finds the file from the title when the app does not say', async () => {
    const truth = await readGroundTruth(anchorFor(null, 'auth.ts — wisey — Visual Studio Code'), log)
    expect(truth?.text).toBe('export const auth = 1\n')
  })

  it('masks secret-looking text in the file, keeps its line count, and never offers it for writing on disk', async () => {
    const key = `API_KEY = "${'aB3dE'.repeat(7)}"`
    const path = write('src/config.ts', `export const name = 'shop'\n${key}\nexport const port = 3000\n`)
    const lines: string[] = []
    const truth = await readGroundTruth(anchorFor(path, 'config.ts — wisey'), (message) => lines.push(message))
    expect(truth?.kind).toBe('file')
    expect(truth?.text).toBe("export const name = 'shop'\nAPI_KEY = \"[REDACTED: secret value]\"\nexport const port = 3000\n")
    expect(truth).not.toHaveProperty('filePath')
    expect(lines.join('\n')).toContain('masked secret-looking text in the open file (secret value)')
    expect(lines.join('\n')).not.toContain('aB3dE')
  })

  it('never reads secrets', async () => {
    const path = write('.env', 'API_KEY=secret\n')
    expect(await readGroundTruth(anchorFor(path, '.env — wisey'), log)).toBeNull()
  })

  it('skips files that are not text', async () => {
    const path = write('logo.png', 'not really a png')
    expect(await readGroundTruth(anchorFor(path, 'logo.png — wisey'), log)).toBeNull()
  })

  it('skips files over 200 KB', async () => {
    const path = write('big.ts', 'x'.repeat(200_001))
    expect(await readGroundTruth(anchorFor(path, 'big.ts — wisey'), log)).toBeNull()
  })

  it('gives no path to edit when the editor has unsaved changes', async () => {
    const path = write('src/dirty.ts', 'saved text\n')
    const truth = await readGroundTruth(anchorFor(path, '● dirty.ts — wisey'), log)
    expect(truth?.text).toBe('saved text\n')
    expect(truth?.filePath).toBeUndefined()
  })

  it('does nothing for apps that are not editors', async () => {
    expect(await readGroundTruth({ bundleId: 'com.google.Chrome', appName: 'Chrome', windowTitle: 'auth.ts — wisey', documentPath: null }, log)).toBeNull()
  })
})

describe('pickOtherWindows', () => {
  const display = { x: 0, y: 0, width: 1440, height: 900 }
  const line = (bundleId: string, appName: string, title: string, x: number, y: number, width: number, height: number): string =>
    [bundleId, appName, title, x, y, width, height].join('\t')
  const vsCodeLeft = line('com.microsoft.VSCode', 'Code', 'auth.ts — wisey', 0, 25, 720, 875)
  const chromeRight = line('com.google.Chrome', 'Google Chrome', 'TypeError – Stack Overflow', 720, 25, 720, 875)

  it('finds the window beside the front one in a split screen', () => {
    expect(pickOtherWindows([vsCodeLeft, chromeRight].join('\n'), 'com.microsoft.VSCode', display, new Set())).toEqual([
      { appName: 'Google Chrome', bundleId: 'com.google.Chrome', title: 'TypeError – Stack Overflow', side: 'right half' }
    ])
    expect(pickOtherWindows([chromeRight, vsCodeLeft].join('\n'), 'com.google.Chrome', display, new Set())[0]?.side).toBe('left half')
  })

  it('skips windows hidden under others, toolbars, untitled windows and Wiser', () => {
    const list = [
      line('com.microsoft.VSCode', 'Code', 'auth.ts — wisey', 0, 0, 1440, 900),
      line('com.apple.Notes', 'Notes', 'Groceries', 100, 100, 800, 600),
      line('com.apple.Terminal', 'Terminal', 'zsh', 0, 0, 1440, 40),
      line('com.apple.Finder', 'Finder', '', 900, 0, 540, 900),
      line('ai.wiser.desktop', 'Wiser', 'Ask', 0, 0, 1440, 900)
    ].join('\n')
    expect(pickOtherWindows(list, 'com.microsoft.VSCode', display, new Set(['ai.wiser.desktop']))).toEqual([])
  })

  it('keeps one window per app, the nearest first, at most three', () => {
    // Four quarters of the screen, plus a second Chrome window and a fifth app.
    const list = [
      line('com.microsoft.VSCode', 'Code', 'auth.ts — wisey', 0, 0, 720, 450),
      line('com.google.Chrome', 'Google Chrome', 'TypeError – Stack Overflow', 720, 0, 720, 450),
      line('com.google.Chrome', 'Google Chrome', 'Another window', 720, 0, 720, 450),
      line('com.tinyspeck.slackmacgap', 'Slack', 'general', 0, 450, 720, 450),
      line('com.apple.mail', 'Mail', 'Inbox', 720, 450, 720, 450),
      line('com.apple.Notes', 'Notes', 'Notes', 500, 300, 400, 300)
    ].join('\n')
    expect(pickOtherWindows(list, 'com.microsoft.VSCode', display, new Set()).map((window) => window.appName)).toEqual(['Google Chrome', 'Slack', 'Mail'])
  })

  it('labels a window that fills the screen, and one behind the front window', () => {
    const list = [line('com.apple.Notes', 'Notes', 'Small note', 300, 200, 500, 400), line('com.google.Chrome', 'Google Chrome', 'Docs', 0, 0, 1440, 900)].join('\n')
    expect(pickOtherWindows(list, 'com.apple.Notes', display, new Set())[0]?.side).toBe('behind')
    expect(pickOtherWindows(list, 'com.microsoft.VSCode', display, new Set()).map((window) => window.side)).toEqual(['left half', 'full screen'])
  })

  it('ignores windows on another display', () => {
    expect(pickOtherWindows(line('com.google.Chrome', 'Google Chrome', 'Docs', 1440, 0, 1440, 900), 'com.microsoft.VSCode', display, new Set())).toEqual([])
  })
})

// The real reader is macOS-only, and the stand-in is a shell script, which Windows can't run.
describe.skipIf(process.platform === 'win32')('reading a window\'s text', () => {
  // A stand-in for build/native/ax-reader that prints what the real one would for a Mail window.
  const reader = join(home, 'fake-ax-reader')
  const mail = { bundleId: 'com.apple.mail', appName: 'Mail', windowTitle: 'Re: Invoice', documentPath: null, pid: 4242 }
  const fakeReader = (result: unknown): void => {
    writeFileSync(reader, `#!/bin/sh\n[ "$1" = "4242" ] || exit 1\ncat <<'JSON'\n${JSON.stringify(result)}\nJSON\n`, { mode: 0o755 })
    setTextReaderPath(reader)
  }
  afterAll(() => setTextReaderPath(null))

  it('reads the asked-from window, with the field the cursor is in', async () => {
    fakeReader({ app: 'Mail', window: 'Re: Invoice', focused: { label: 'Subject', value: 'Invoice', selected: 'October' }, text: 'From: Rahul\n[Subject] Invoice' })
    // The selection is not in here: it goes with the question on its own, so an editor's window gets it too.
    expect(await readGroundTruth(mail, log, true)).toEqual({
      kind: 'text',
      label: 'Mail',
      text: '(The cursor is in: [Subject] Invoice)\nFrom: Rahul\n[Subject] Invoice'
    })
  })

  it('sends what they had selected with the question, whatever is behind the window', async () => {
    fakeReader({ focused: { selected: 'Monday at 2 PM' }, text: 'Meeting is scheduled for Monday at 2 PM.' })
    expect(await readSelectionForQuestion(mail, log)).toBe('Monday at 2 PM')
    // An editor, where the ground truth is the file on disk and the window text is never read at all.
    expect(await readSelectionForQuestion({ ...mail, bundleId: 'com.microsoft.VSCode' }, log)).toBe('Monday at 2 PM')
  })

  it('sends nothing when they have nothing selected, and never from a password manager', async () => {
    fakeReader({ focused: { selected: '   ' }, text: 'a note' })
    expect(await readSelectionForQuestion(mail, log)).toBeNull()
    fakeReader({ focused: { selected: 'hunter2' }, text: 'passwords' })
    expect(await readSelectionForQuestion({ ...mail, bundleId: 'com.1password.1password' }, log)).toBeNull()
  })

  it('masks a secret in the selection, as it does in a file', async () => {
    fakeReader({ focused: { selected: 'OPENAI_API_KEY=sk-proj-abcdefghijklmnopqrstuvwxyz0123456789' } })
    expect(await readSelectionForQuestion(mail, log)).not.toContain('abcdefghijklmnopqrstuvwxyz')
  })

  it('never reads it for a window beside the one asked from', async () => {
    fakeReader({ text: 'From: Rahul' })
    expect(await readGroundTruth(mail, log)).toBeNull()
  })

  it('never reads password managers', async () => {
    fakeReader({ text: 'all my passwords' })
    expect(await readGroundTruth({ ...mail, bundleId: 'com.1password.1password' }, log, true)).toBeNull()
  })

  it('gives nothing for an empty window, broken output or no reader', async () => {
    fakeReader({ text: '   ' })
    expect(await readGroundTruth(mail, log, true)).toBeNull()
    writeFileSync(reader, '#!/bin/sh\necho not json\n', { mode: 0o755 })
    expect(await readGroundTruth(mail, log, true)).toBeNull()
    setTextReaderPath(join(home, 'missing-reader'))
    expect(await readGroundTruth(mail, log, true)).toBeNull()
  })

  it('needs the app\'s process', async () => {
    fakeReader({ text: 'From: Rahul' })
    expect(await readGroundTruth({ ...mail, pid: undefined }, log, true)).toBeNull()
  })
})
