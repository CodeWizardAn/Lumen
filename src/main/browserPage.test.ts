import { beforeEach, describe, expect, it, vi } from 'vitest'

/** What osascript was asked to run, and what it answers. */
const runs: string[][] = []
let answer: { stdout: string } | { stderr: string } = { stdout: '{"ok":true,"pressed":"Download"}' }

vi.mock('node:child_process', () => ({
  execFile: (_file: string, args: string[], _options: unknown, done: (error: Error | null, stdout: string, stderr: string) => void) => {
    runs.push(args)
    if ('stderr' in answer) done(new Error('failed'), '', answer.stderr)
    else done(null, answer.stdout, '')
  }
}))

const { pressInPage, switchToTab, openTabs, howToTurnItOn, scrollPage, openNewTab, isNewTabRequest, resolveToUrl, findRunningBrowser } = await import('./browserPage')

const CHROME = 'com.google.Chrome'
const SAFARI = 'com.apple.Safari'

describe.skipIf(process.platform !== 'darwin')('pressing a thing on the page by its name', () => {
  beforeEach(() => {
    runs.length = 0
    answer = { stdout: '{"ok":true,"pressed":"Download"}' }
  })

  it('asks the page itself, and says what it pressed', async () => {
    expect(await pressInPage(CHROME, 'Download')).toEqual({ ok: true, pressed: 'Download' })
    const script = runs[0]!.join(' ')
    // Chrome's own words, and the name the user said, carried into the page's search.
    expect(script).toContain('execute active tab of front window javascript')
    expect(script).toContain('download')
    // No coordinates anywhere near this.
    expect(script).not.toMatch(/\bclick at\b|CGEvent|cliclick/)
  })

  it('uses Safari’s words for Safari', async () => {
    await pressInPage(SAFARI, 'Sign in')
    expect(runs[0]!.join(' ')).toContain('do JavaScript')
  })

  /**
   * The press used to go to whichever window the browser called frontmost, which with several windows
   * open is not the one the question was asked about: a "Like" meant for a post on X was sent to a
   * Google Meet call, and the page truthfully reported that it had no Like, only a hang-up button.
   */
  it('presses in the window Wiser looked at, not whichever one the browser calls frontmost', async () => {
    await pressInPage(CHROME, 'Like', 'Yash on X: "shipping" / X')
    const script = runs[0]!.join(' ')
    // The window is found by the title of its own active tab, before the front window is considered.
    expect(script).toContain('repeat with w from 1 to count of windows')
    expect(script).toContain('title of active tab of window w is')
    expect(script).toContain('Yash on X')
    expect(script).toContain('execute active tab of window w javascript')
    // A window that cannot be reached by that title still falls back, so nothing is worse than before.
    expect(script).toContain('execute active tab of front window javascript')
    // The private-window rule follows the window that is actually used.
    expect(script).toContain('if mode of window w is "incognito"')
  })

  it('looks a window up by name in Safari’s words', async () => {
    await pressInPage(SAFARI, 'Sign in', 'Example Domain')
    const script = runs[0]!.join(' ')
    expect(script).toContain('name of current tab of window w is')
    expect(script).toContain('do JavaScript')
  })

  it('asks the front window as before when it does not know which window it looked at', async () => {
    await pressInPage(CHROME, 'Download', null)
    const script = runs[0]!.join(' ')
    expect(script).not.toContain('repeat with w from 1 to count of windows')
    expect(script).toContain('execute active tab of front window javascript')
  })

  it('does not let a window title break out of the script either', async () => {
    await pressInPage(CHROME, 'Like', 'a "title" with \\ quotes')
    const script = runs[0]!.join(' ')
    expect(script).toContain('\\"title\\"')
    expect(script).not.toMatch(/[^\\]"title"/)
  })

  it('leaves a private window alone', async () => {
    const script = (await pressInPage(CHROME, 'Download'), runs[0]!.join(' '))
    expect(script).toContain('incognito')
  })

  it('says which switch to turn on when the browser refuses', async () => {
    answer = { stderr: "Executing JavaScript through AppleScript is turned off. To turn it on, from the menu bar, go to View > Developer > Allow JavaScript from Apple Events." }
    expect(await pressInPage(CHROME, 'Download')).toEqual({ ok: false, reason: 'turned-off' })
    expect(howToTurnItOn(CHROME)).toContain('View > Developer')
    expect(howToTurnItOn(SAFARI)).toContain('Settings > Developer')
  })

  it('hands back what the page can see when nothing is called that', async () => {
    answer = { stdout: '{"ok":false,"nearest":["Sign in","Start free trial"]}' }
    expect(await pressInPage(CHROME, 'Download')).toEqual({ ok: false, reason: 'nothing-called-that', nearest: ['Sign in', 'Start free trial'] })
  })

  it('does nothing at all outside a browser', async () => {
    expect(await pressInPage('com.apple.Notes', 'Download')).toEqual({ ok: false, reason: 'not-a-browser' })
    expect(runs).toEqual([])
  })

  it('does not let a name break out of the script', async () => {
    const said = 'say "hi" \\ then'
    await pressInPage(CHROME, said)
    const script = runs[0]!.join(' ')
    // Undo the AppleScript layer: what is left must be the JavaScript, with the name safely inside a string.
    const code = script.slice(script.indexOf('javascript "') + 'javascript "'.length, script.lastIndexOf('"'))
    const javascript = code.replace(/\\"/g, '"').replace(/\\\\/g, '\\')
    expect(javascript).toContain(`var want=${JSON.stringify(said.toLowerCase())}`)
  })
})

describe.skipIf(process.platform !== 'darwin')('switching to a tab they already have open', () => {
  beforeEach(() => {
    runs.length = 0
  })

  it('asks the browser, not the page, and says which tab it moved to', async () => {
    answer = { stdout: 'WISER_OK:(1) Home / X' }
    expect(await switchToTab(CHROME, 'x.com')).toEqual({ ok: true, title: '(1) Home / X' })
    const script = runs[0]!.join(' ')
    // The browser's own words for tabs; nothing is searched for inside the document.
    expect(script).toContain('active tab index of window w to t')
    expect(script).not.toContain('querySelectorAll')
  })

  it('uses Safari\u2019s words for Safari', async () => {
    answer = { stdout: 'WISER_OK:Home' }
    await switchToTab(SAFARI, 'x.com')
    const script = runs[0]!.join(' ')
    expect(script).toContain('set current tab of window w to oneTab')
    expect(script).toContain('name of oneTab')
  })

  it('lists the tabs that are open when none of them is the one asked for', async () => {
    answer = { stdout: 'WISER_NONE:Gmail\tProgate\tYouTube' }
    expect(await switchToTab(CHROME, 'figma')).toEqual({ ok: false, reason: 'no-such-tab', open: ['Gmail', 'Progate', 'YouTube'] })
  })

  it('does nothing outside a browser', async () => {
    expect(await switchToTab('com.apple.Notes', 'x.com')).toEqual({ ok: false, reason: 'not-a-browser' })
    expect(runs).toEqual([])
  })
})

describe.skipIf(process.platform !== 'darwin')('what the browser has open', () => {
  beforeEach(() => {
    runs.length = 0
  })

  it('reports every tab as the browser names them', async () => {
    answer = { stdout: 'Progate\tInbox - Gmail\tbrijr/gui\t\n' }
    expect(await openTabs(CHROME)).toEqual(['Progate', 'Inbox - Gmail', 'brijr/gui'])
  })

  it('asks Safari for a tab’s name, which is what Safari calls it', async () => {
    answer = { stdout: 'Progate\t' }
    await openTabs(SAFARI)
    expect(runs[0]!.join(' ')).toContain('name of tab')
  })

  it('is empty for an app that is not a browser, without asking anything', async () => {
    expect(await openTabs('com.apple.TextEdit')).toEqual([])
    expect(runs).toHaveLength(0)
  })

  it('is empty when the browser will not answer, so the question still goes', async () => {
    answer = { stderr: 'no' }
    expect(await openTabs(CHROME)).toEqual([])
  })

  /**
   * Both of these cost real debugging. Inside a `tell application` block an app owns the names, so
   * `text item delimiters` is its property (Chrome refuses it, -10006, and the whole script is thrown
   * away) and `tab` is its tab class, not a tab character. Either one silently empties the answer.
   */
  it('never asks the app for text item delimiters, which Chrome refuses', async () => {
    answer = { stdout: 'a\t' }
    await openTabs(CHROME)
    answer = { stdout: 'WISER_NONE:a\t' }
    await switchToTab(CHROME, 'nothing of this name')
    for (const run of runs) expect(run.join(' ')).not.toContain('text item delimiters')
  })

  it('never joins titles with a bare `tab`, which is the app’s own class in there', async () => {
    answer = { stdout: 'a\t' }
    await openTabs(CHROME)
    answer = { stdout: 'WISER_NONE:a\t' }
    await switchToTab(CHROME, 'nothing of this name')
    for (const run of runs) expect(run.join(' ')).not.toMatch(/&\s*tab\b/)
  })

  it('lists what is open when the tab they named is not, which is the useful half of a miss', async () => {
    answer = { stdout: 'WISER_NONE:Progate\tInbox - Gmail\t' }
    expect(await switchToTab(CHROME, 'celestia')).toEqual({ ok: false, reason: 'no-such-tab', open: ['Progate', 'Inbox - Gmail'] })
  })
})

describe.skipIf(process.platform !== 'darwin')('scrolling the page', () => {
  beforeEach(() => {
    runs.length = 0
    answer = { stdout: '{"ok":true}' }
  })

  it('scrolls down in the browser', async () => {
    expect(await scrollPage(CHROME, 'down', 'page')).toEqual({ ok: true })
    const script = runs[0]!.join(' ')
    expect(script).toContain('window.scrollBy')
    expect(script).toContain('mult')
  })

  it('scrolls up, top, and bottom', async () => {
    await scrollPage(CHROME, 'up', 'half')
    expect(runs[0]!.join(' ')).toContain('-mult')

    runs.length = 0
    await scrollPage(CHROME, 'top')
    expect(runs[0]!.join(' ')).toContain('window.scrollTo({top:0')

    runs.length = 0
    await scrollPage(CHROME, 'bottom')
    expect(runs[0]!.join(' ')).toContain('scrollHeight')
  })

  it('does nothing outside a browser', async () => {
    expect(await scrollPage('com.apple.Notes', 'down')).toEqual({ ok: false })
    expect(runs).toHaveLength(0)
  })
})

describe.skipIf(process.platform !== 'darwin')('opening a new tab in the browser', () => {
  beforeEach(() => {
    runs.length = 0
    answer = { stdout: 'WISER_NEW_TAB_OK' }
  })

  it('opens a new tab in Chrome', async () => {
    expect(await openNewTab(CHROME)).toEqual({ ok: true })
    const script = runs[0]!.join(' ')
    expect(script).toContain('make new tab')
    expect(script).toContain('activate')
  })

  it('opens a new tab in Safari with a URL', async () => {
    expect(await openNewTab(SAFARI, 'https://www.linkedin.com')).toEqual({ ok: true })
    const script = runs[0]!.join(' ')
    expect(script).toContain('make new tab with properties {URL:"https://www.linkedin.com"}')
    expect(script).toContain('set current tab to newTab')
  })

  it('does nothing outside a browser', async () => {
    expect(await openNewTab('com.apple.Notes')).toEqual({ ok: false })
    expect(runs).toHaveLength(0)
  })

  it('finds running browser', async () => {
    answer = { stdout: 'com.google.Chrome\n' }
    expect(await findRunningBrowser()).toBe(CHROME)
  })
})

describe('recognizing new tab requests', () => {
  it('identifies phrases asking for a new tab', () => {
    expect(isNewTabRequest('open a new tab')).toBe(true)
    expect(isNewTabRequest('open new tab')).toBe(true)
    expect(isNewTabRequest('new tab')).toBe(true)
    expect(isNewTabRequest('a new tab')).toBe(true)
    expect(isNewTabRequest('open tab')).toBe(true)
    expect(isNewTabRequest('create a tab')).toBe(true)
    expect(isNewTabRequest('blank tab')).toBe(true)
    expect(isNewTabRequest('empty tab')).toBe(true)

    expect(isNewTabRequest('LinkedIn tab')).toBe(false)
    expect(isNewTabRequest('switch to Gmail')).toBe(false)
    expect(isNewTabRequest('YouTube')).toBe(false)
  })
})

describe('resolving text to URLs', () => {
  it('resolves websites and conversational tab requests to URLs', () => {
    expect(resolveToUrl('linkedin')).toBe('https://www.linkedin.com')
    expect(resolveToUrl('LinkedIn tab')).toBe('https://www.linkedin.com')
    expect(resolveToUrl('the LinkedIn tab')).toBe('https://www.linkedin.com')
    expect(resolveToUrl('open a new tab for LinkedIn')).toBe('https://www.linkedin.com')
    expect(resolveToUrl('open LinkedIn in a new tab')).toBe('https://www.linkedin.com')
    expect(resolveToUrl('YouTube tab')).toBe('https://www.youtube.com')
    expect(resolveToUrl('open youtube')).toBe('https://www.youtube.com')
    expect(resolveToUrl('github.com')).toBe('https://github.com')
    expect(resolveToUrl('https://example.com/test')).toBe('https://example.com/test')
    expect(resolveToUrl('reddit.com tab')).toBe('https://reddit.com')

    expect(resolveToUrl('random nonexistent thing')).toBe(null)
  })
})
