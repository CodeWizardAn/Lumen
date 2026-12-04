import { execFile } from 'node:child_process'
import { SAFARI_IDS, isBrowser } from './browserLink'

/**
 * Pressing things on a web page, by what they say rather than where they are.
 *
 * A screenshot is a picture: a button in it is twenty pixels wide and the model has to guess at its
 * middle, which is how Wiser used to click the paragraph under the Download button. The page itself
 * knows better. Every browser worth the name can be asked to run a line of JavaScript in the tab the
 * person is looking at, so Wiser asks the page for the button called "Download" and the page presses
 * its own button. No coordinates, no mouse, nothing to miss.
 *
 * Chromium browsers (Chrome, Brave, Edge, Vivaldi, Arc) share one set of scripting words; Safari has
 * its own. Both need the person to allow it once:
 *   Chrome  View > Developer > Allow JavaScript from Apple Events
 *   Safari  Settings > Developer > Allow JavaScript from Apple Events
 * Until they do, the browser says so and Wiser tells them which switch to turn on, rather than
 * failing quietly. macOS also asks once, per browser, whether Wiser may control it at all.
 */

const RUN_TIMEOUT_MS = 4_000
/**
 * How long a page gets to finish loading before Wiser looks anyway. Past this it
 * is better to answer about a half-drawn page than to keep the person waiting.
 */
const PAGE_READY_TIMEOUT_MS = 6_000
const PAGE_READY_POLL_MS = 250
/** Names that are plainly not a thing to press, so a near-match on them is worse than no match. */
const MAX_NEAREST = 12
/** A page can hold tens of thousands of elements; the search stops well before it costs anything. */
const MAX_ELEMENTS = 4_000

export type PagePress =
  | { ok: true; pressed: string }
  | { ok: false; reason: 'not-a-browser' | 'turned-off' | 'no-page' | 'nothing-called-that'; nearest?: string[] }

/** Puts `text` into a JavaScript string, then into an AppleScript one: both layers, in that order. */
function intoScript(javascript: string): string {
  return javascript.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
}

/**
 * Runs one line of JavaScript in the tab they are looking at and gives back whatever it returned.
 * Null when the browser would not run it; `turned-off` when the switch is the reason.
 */
export async function runInPage(
  bundleId: string | undefined,
  javascript: string,
  /**
   * The title of the window Wiser read and photographed, when it knows it. Without this the browser is
   * asked for its "front window", which is the browser's idea of which window is in front and not
   * necessarily the one the question was asked about: with three windows open, a press meant for a post
   * on X was sent to a Google Meet call instead, and the page honestly reported that it had no "Like" —
   * it had a microphone and a hang-up button. Given the title, the window that was actually looked at is
   * found by it, and the front window is only the fallback.
   */
  windowTitle?: string | null,
  /**
   * Only that window: when no tab matches its title, nothing runs, instead of the browser's front window. For reading
   * a page's map, where another window's page would put things where they are not (a Google Meet app window can't be
   * matched, and the front window behind it was read instead). Presses keep the fallback: a title that changed a
   * moment ago ("(1) YouTube") must not stop a press.
   */
  options: { onlyThatWindow?: boolean } = {}
): Promise<{ value: string } | { error: 'turned-off' | 'no-page' | 'refused' }> {
  if (process.platform !== 'darwin' || !bundleId || !isBrowser(bundleId)) return { error: 'refused' }
  const code = intoScript(javascript)
  const isSafari = SAFARI_IDS.has(bundleId)
  const wanted = windowTitle?.trim() ? intoScript(windowTitle.trim()) : null
  // Each window's own tab is asked for its title, and the first whose title is the one Wiser looked at
  // runs the script. `try` around each window because a window can close while this is being asked.
  const byTitle = !wanted
    ? []
    : isSafari
      ? [
          'repeat with w from 1 to count of windows',
          'try',
          'set t to name of current tab of window w',
          `if t is not "" and "${wanted}" starts with t then`,
          `return do JavaScript "${code}" in current tab of window w`,
          'end if',
          'end try',
          'end repeat'
        ]
      : [
          'repeat with w from 1 to count of windows',
          'try',
          'set t to title of active tab of window w',
          // The window's name is the tab's title and then the browser's own ("… - Google Chrome – Yash"), so it is
          // the tab whose title the name starts with. Asked for equality, no tab ever matched, and every page read
          // and press went to whichever window the browser called front (25 Nov: YouTube was read from another one).
          `if t is not "" and "${wanted}" starts with t then`,
          // A private window stays private: Wiser does not read or touch what is in one.
          'try',
          'if mode of window w is "incognito" then return "WISER_PRIVATE"',
          'end try',
          `return execute active tab of window w javascript "${code}"`,
          'end if',
          'end try',
          'end repeat'
        ]
  // `application id` only ever names a browser already running, so nothing is launched to do this.
  const notMatched = wanted && options.onlyThatWindow ? ['return "WISER_NO_SUCH_WINDOW"'] : []
  const script = isSafari
    ? [`tell application id "${bundleId}"`, ...byTitle, ...notMatched, `return do JavaScript "${code}" in current tab of window 1`, 'end tell']
    : [
        `tell application id "${bundleId}"`,
        ...byTitle,
        ...notMatched,
        'try',
        'if mode of front window is "incognito" then return "WISER_PRIVATE"',
        'end try',
        `return execute active tab of front window javascript "${code}"`,
        'end tell'
      ]
  const output = await new Promise<{ stdout: string } | { stderr: string }>((resolve) =>
    execFile('osascript', script.flatMap((line) => ['-e', line]), { timeout: RUN_TIMEOUT_MS }, (error, stdout, stderr) =>
      resolve(error ? { stderr: String(stderr || error.message) } : { stdout })
    )
  )
  if ('stderr' in output) {
    // Both browsers name the switch in their refusal; that is the one error worth telling them about.
    if (/Apple Events/i.test(output.stderr)) return { error: 'turned-off' }
    return { error: /window 1|front window|Invalid index/i.test(output.stderr) ? 'no-page' : 'refused' }
  }
  const value = output.stdout.trim()
  if (value === 'WISER_PRIVATE' || value === 'WISER_NO_SUCH_WINDOW') return { error: 'no-page' }
  return { value }
}

/** What the page says about itself when asked: `readyState|how much text is on it`. */
const READY_SCRIPT = '(function(){try{return document.readyState+"|"+(document.body?document.body.innerText.trim().length:0)}catch(e){return "error|0"}})()'

/**
 * Waits until the tab they are looking at has actually finished loading, and says so.
 *
 * Opening a page and screenshotting it a moment later gets a blank page or a spinner, and the model
 * then does the only honest thing it can with that picture: it says the page is still loading and
 * hands the waiting back to the person ("give it a second"). Nobody wants an assistant that asks
 * them to wait. The page knows when it is ready, so Wiser asks it instead of guessing at a delay.
 *
 * `cannot-tell` when the front app is not a browser, or the person has not allowed JavaScript from
 * Apple Events: then the caller falls back to waiting a fixed moment, as before.
 */
export async function waitForPageReady(bundleId: string | undefined, timeoutMs = PAGE_READY_TIMEOUT_MS): Promise<'ready' | 'still-loading' | 'cannot-tell'> {
  const startedAt = Date.now()
  let sawAnAnswer = false
  for (;;) {
    const result = await runInPage(bundleId, READY_SCRIPT)
    if ('error' in result) return sawAnAnswer ? 'still-loading' : 'cannot-tell'
    sawAnAnswer = true
    const [readyState, textLength] = result.value.split('|')
    // Loaded, and with something on it: a complete page with no text at all is still drawing.
    if (readyState === 'complete' && Number(textLength) > 0) return 'ready'
    if (Date.now() - startedAt >= timeoutMs) return 'still-loading'
    await new Promise((resolve) => setTimeout(resolve, PAGE_READY_POLL_MS))
  }
}

/**
 * The page's own search for the thing they named: an exact name first, then the one that plainly
 * contains it, so "Download" never presses "Download the app" while a plain "Download" is there.
 * Only things a person could actually press, and only ones they can see.
 */
function pressScript(text: string, locateOnly = false): string {
  const wanted = JSON.stringify(text.trim().toLowerCase())
  // Modern pages hide half their buttons inside web components, and querySelectorAll does not look in
  // there, so the search goes through every shadow root as well. Capped, because some pages are vast.
  return (
    '(function(){' +
    `var want=${wanted};var cap=${MAX_ELEMENTS};var locateOnly=${locateOnly ? 'true' : 'false'};var seen=[];` +
    "var want_roles='a,button,input[type=submit],input[type=button],input:not([type=hidden]),textarea,select,[role=button],[role=link],[role=tab],[role=menuitem],[role=textbox],[role=searchbox],summary';" +
    'var walk=function(root){' +
    'if(seen.length>cap)return;' +
    'var here=root.querySelectorAll(want_roles);' +
    'for(var i=0;i<here.length;i++){var r=here[i].getBoundingClientRect();var st=getComputedStyle(here[i]);' +
    "if(r.width>0&&r.height>0&&st.visibility!=='hidden'&&st.display!=='none')seen.push(here[i]);}" +
    'var all=root.querySelectorAll("*");' +
    'for(var j=0;j<all.length&&seen.length<=cap;j++){if(all[j].shadowRoot)walk(all[j].shadowRoot);}' +
    '};' +
    'walk(document);' +
    "var nameOf=function(el){return ((el.innerText||el.value||el.getAttribute('aria-label')||el.title||'')+'').trim();};" +
    'var allNamesOf=function(el){' +
    "var arr=[];var t1=(el.innerText||'').trim();var t2=(el.value||'').trim();" +
    "var t3=(el.getAttribute('aria-label')||'').trim();var t4=(el.title||'').trim();" +
    'if(t1)arr.push(t1);if(t2&&t2!==t1)arr.push(t2);if(t3&&t3!==t1)arr.push(t3);if(t4&&t4!==t1&&t4!==t3)arr.push(t4);' +
    'return arr;' +
    '};' +
    'var distToViewport=function(el){' +
    'var r=el.getBoundingClientRect();var vh=window.innerHeight||800;' +
    'if(r.bottom>=0&&r.top<=vh)return 0;' +
    'if(r.top>vh)return r.top-vh;' +
    'return (vh-r.bottom)*10;' +
    '};' +
    'var cleanWant=want.replace(/\\b(button|btn|link|icon|the|this|that|a|an|post|on|to)\\b/gi," ").replace(/\\s+/g," ").trim()||want;' +
    "var wantWord=cleanWant==='light'?'like':cleanWant;" +
    'var hasWord=function(haystack,needle){' +
    'if(!haystack||!needle)return false;' +
    'var parts=haystack.toLowerCase().split(/[^a-z0-9_]+/);' +
    'for(var i=0;i<parts.length;i++){if(parts[i]===needle)return true;}' +
    'return false;' +
    '};' +
    'var bestHit=null;var bestScore=1e9;' +
    'for(var k=0;k<seen.length;k++){' +
    'var el=seen[k];var names=allNamesOf(el);if(!names.length)continue;' +
    'var d=distToViewport(el);var tier=0;' +
    'for(var ti=0;ti<names.length;ti++){' +
    'var n=names[ti].toLowerCase();' +
    'if(n===want||n===cleanWant||(wantWord&&n===wantWord)){tier=1;break;}' +
    'if(hasWord(n,wantWord||cleanWant)){if(!tier||tier>2)tier=2;}' +
    'else if(cleanWant.length>=3&&n.indexOf(cleanWant)>=0){if(!tier||tier>3)tier=3;}' +
    '}' +
    'if(tier>0&&(!locateOnly||d===0)){' +
    'var score=tier*1000000+d;' +
    'if(score<bestScore){bestScore=score;bestHit=el;}' +
    '}' +
    '}' +
    'var hit=bestHit;' +
    'if(!hit){var near=[];for(var m=0;m<seen.length&&near.length<' +
    MAX_NEAREST +
    ';m++){var w=nameOf(seen[m]);if(w)near.push(w.slice(0,40));}' +
    'return JSON.stringify({ok:false,nearest:near});}' +
    'if(locateOnly){' +
    'var hr=hit.getBoundingClientRect();' +
    // Page pixels and the window's numbers; turned into screen points outside (pageBoxOnScreen), where the zoom is known.
    'return JSON.stringify({ok:true,label:nameOf(hit).slice(0,80),box:{x:hr.left,y:hr.top,width:hr.width,height:hr.height},' +
    'screenX:window.screenX||0,screenY:window.screenY||0,outerHeight:window.outerHeight||0,innerHeight:window.innerHeight||0,dpr:window.devicePixelRatio||0});' +
    '}' +
    "try{hit.scrollIntoView({block:'center',inline:'center',behavior:'instant'});}catch(e){}" +
    'try{hit.focus();}catch(e){}' +
    "try{hit.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true,view:window}));" +
    "hit.dispatchEvent(new MouseEvent('mouseup',{bubbles:true,cancelable:true,view:window}));}catch(e){}" +
    'hit.click();' +
    'return JSON.stringify({ok:true,pressed:nameOf(hit).slice(0,80)});' +
    '})()'
  )
}

export type PageLocate =
  | { ok: true; label: string; box: { x: number; y: number; width: number; height: number } }
  | { ok: false; reason: 'not-a-browser' | 'turned-off' | 'no-page' | 'nothing-called-that'; nearest?: string[] }

/** Finds the visible element called `text` on the page and returns its screen rectangle without pressing it. */
/**
 * A rectangle in page pixels, as screen points. A zoomed page (Chrome keeps a zoom per site) has page pixels that are
 * not points: unscaled, the pointer sat on another of LeetCode's buttons than the Run it pressed (26 Nov). Its
 * devicePixelRatio is zoom × the display's scale, so the zoom is known; the same reckoning as the screen map's (pageMap.ts).
 */
export function pageBoxOnScreen(
  page: { box: { x: number; y: number; width: number; height: number }; screenX?: number; screenY?: number; outerHeight?: number; innerHeight?: number; dpr?: number },
  scaleFactor: number
): { x: number; y: number; width: number; height: number } {
  const zoom = page.dpr && page.dpr > 0 && scaleFactor > 0 ? page.dpr / scaleFactor : 1
  const left = page.screenX ?? 0
  const top = (page.screenY ?? 0) + Math.max(0, (page.outerHeight ?? 0) - (page.innerHeight ?? 0) * zoom)
  return { x: left + page.box.x * zoom, y: top + page.box.y * zoom, width: page.box.width * zoom, height: page.box.height * zoom }
}

/** `scaleFactorAt`: the scale of the display at a point (2 on a Retina screen), to know the page's zoom from. */
export async function locateInPage(
  bundleId: string | undefined,
  text: string,
  windowTitle: string | null | undefined,
  scaleFactorAt: (x: number, y: number) => number
): Promise<PageLocate> {
  if (!isBrowser(bundleId)) return { ok: false, reason: 'not-a-browser' }
  // Its rectangle is only true of the window they are looking at.
  const result = await runInPage(bundleId, pressScript(text, true), windowTitle, { onlyThatWindow: true })
  if ('error' in result) {
    return { ok: false, reason: result.error === 'turned-off' ? 'turned-off' : result.error === 'no-page' ? 'no-page' : 'not-a-browser' }
  }
  try {
    const answer = JSON.parse(result.value) as {
      ok: boolean
      label?: string
      box?: { x?: number; y?: number; width?: number; height?: number }
      nearest?: string[]
      screenX?: number
      screenY?: number
      outerHeight?: number
      innerHeight?: number
      dpr?: number
    }
    if (
      answer.ok &&
      answer.box &&
      typeof answer.box.x === 'number' &&
      typeof answer.box.y === 'number' &&
      typeof answer.box.width === 'number' &&
      typeof answer.box.height === 'number' &&
      answer.box.width > 0 &&
      answer.box.height > 0
    ) {
      const page = { ...answer, box: { x: answer.box.x, y: answer.box.y, width: answer.box.width, height: answer.box.height } }
      return { ok: true, label: answer.label ?? text, box: pageBoxOnScreen(page, scaleFactorAt(answer.screenX ?? 0, answer.screenY ?? 0)) }
    }
    return { ok: false, reason: 'nothing-called-that', nearest: answer.nearest ?? [] }
  } catch {
    return { ok: false, reason: 'not-a-browser' }
  }
}

/** Presses the thing on the page called `text`, and says what it pressed. */
export async function pressInPage(bundleId: string | undefined, text: string, windowTitle?: string | null): Promise<PagePress> {
  if (!isBrowser(bundleId)) return { ok: false, reason: 'not-a-browser' }
  const result = await runInPage(bundleId, pressScript(text), windowTitle)
  if ('error' in result) {
    return { ok: false, reason: result.error === 'turned-off' ? 'turned-off' : result.error === 'no-page' ? 'no-page' : 'not-a-browser' }
  }
  try {
    const answer = JSON.parse(result.value) as { ok: boolean; pressed?: string; nearest?: string[] }
    if (answer.ok && answer.pressed !== undefined) return { ok: true, pressed: answer.pressed }
    return { ok: false, reason: 'nothing-called-that', nearest: answer.nearest ?? [] }
  } catch {
    return { ok: false, reason: 'not-a-browser' }
  }
}

/**
 * Scrolls the active tab in `direction`: 'down', 'up', 'top', or 'bottom'.
 */
export async function scrollPage(
  bundleId: string | undefined,
  direction: 'down' | 'up' | 'top' | 'bottom',
  amount: 'page' | 'half' | 'line' = 'page',
  windowTitle?: string | null
): Promise<{ ok: boolean }> {
  if (process.platform === 'win32') {
    const delta = direction === 'down' ? -500 : direction === 'up' ? 500 : direction === 'top' ? 2000 : -2000
    const script = `
      Add-Type -TypeDefinition @"
        using System;
        using System.Runtime.InteropServices;
        public class WinScroll {
          [DllImport("user32.dll")] public static extern void mouse_event(uint flags, uint dx, uint dy, int data, UIntPtr extra);
        }
"@ -ErrorAction SilentlyContinue
      [WinScroll]::mouse_event(0x0800, 0, 0, ${delta}, [UIntPtr]::Zero)
    `
    await new Promise<void>((resolve) => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { timeout: 2_000 }, () => resolve()))
    return { ok: true }
  }
  if (!isBrowser(bundleId)) return { ok: false }
  const script =
    '(function(){' +
    `var dir=${JSON.stringify(direction)};` +
    `var amt=${JSON.stringify(amount)};` +
    'var h=window.innerHeight||800;' +
    "var mult=amt==='line'?120:(amt==='half'?h*0.45:h*0.8);" +
    'var target=document.scrollingElement||document.documentElement||document.body||window;' +
    "if(dir==='top'){window.scrollTo({top:0,behavior:'smooth'});if(target.scrollTo)target.scrollTo({top:0,behavior:'smooth'});}" +
    "else if(dir==='bottom'){var max=document.documentElement?document.documentElement.scrollHeight:999999;window.scrollTo({top:max,behavior:'smooth'});if(target.scrollTo)target.scrollTo({top:max,behavior:'smooth'});}" +
    "else if(dir==='up'){window.scrollBy({top:-mult,behavior:'smooth'});if(target.scrollBy)target.scrollBy({top:-mult,behavior:'smooth'});}" +
    "else{window.scrollBy({top:mult,behavior:'smooth'});if(target.scrollBy)target.scrollBy({top:mult,behavior:'smooth'});}" +
    'return JSON.stringify({ok:true});' +
    '})()'
  const result = await runInPage(bundleId, script, windowTitle)
  return { ok: !('error' in result) }
}

/** Finds the first running supported browser bundle ID if any. */
export async function findRunningBrowser(): Promise<string | null> {
  if (process.platform === 'win32') {
    return new Promise((resolve) => {
      execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', '(Get-Process chrome, msedge, brave, vivaldi -ErrorAction SilentlyContinue | Select-Object -First 1).ProcessName'],
        { timeout: RUN_TIMEOUT_MS },
        (_error, stdout) => {
          const found = stdout ? stdout.trim().split('\n')[0]?.trim() : null
          resolve(found && isBrowser(found) ? found : null)
        }
      )
    })
  }
  if (process.platform !== 'darwin') return null
  const candidates = ['com.google.Chrome', 'com.apple.Safari', 'com.brave.Browser', 'com.microsoft.edgemac', 'com.thebrowser.Browser']
  const script = candidates.map((id) => `try\nif application id "${id}" is running then return "${id}"\nend try`).join('\n')
  return new Promise((resolve) => {
    execFile('osascript', ['-e', script], { timeout: RUN_TIMEOUT_MS }, (_error, stdout) => {
      const found = stdout ? stdout.trim().split('\n')[0]?.trim() : null
      resolve(found && isBrowser(found) ? found : null)
    })
  })
}

export const WELL_KNOWN_SITES: Record<string, string> = {
  linkedin: 'https://www.linkedin.com',
  youtube: 'https://www.youtube.com',
  github: 'https://github.com',
  google: 'https://www.google.com',
  gmail: 'https://mail.google.com',
  twitter: 'https://x.com',
  x: 'https://x.com',
  reddit: 'https://www.reddit.com',
  facebook: 'https://www.facebook.com',
  instagram: 'https://www.instagram.com',
  claude: 'https://claude.ai',
  chatgpt: 'https://chatgpt.com',
  notion: 'https://www.notion.so',
  figma: 'https://www.figma.com',
  slack: 'https://slack.com',
  amazon: 'https://www.amazon.com',
  netflix: 'https://www.netflix.com',
  spotify: 'https://open.spotify.com'
}

export function isNewTabRequest(text: string): boolean {
  const trimmed = text.trim().toLowerCase()
  return (
    /^(open\s+|create\s+|make\s+)?(a\s+|an\s+)?(new\s+|blank\s+|empty\s+)?tab(s)?$/i.test(trimmed) ||
    /^(new|blank|empty)(\s*tab)?$/i.test(trimmed)
  )
}

export function resolveToUrl(text: string): string | null {
  const trimmed = text.trim().toLowerCase()
  if (/^https?:\/\/\S+$/i.test(trimmed)) return text.trim()
  if (WELL_KNOWN_SITES[trimmed]) return WELL_KNOWN_SITES[trimmed]
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/.*)?$/i.test(trimmed)) {
    return `https://${trimmed}`
  }
  const stripped = trimmed
    .replace(/^(open|go\s*to|navigate\s*to|launch|create)\s+/i, '')
    .replace(/\b(in\s+)?(a\s+|an\s+)?(new\s+|blank\s+|empty\s+)?tab(s)?$/i, '')
    .replace(/^(a\s+|an\s+|the\s+)/i, '')
    .replace(/^(new\s+|blank\s+|empty\s+)?tab(s)?\s*(for|to|of)?\s*/i, '')
    .replace(/\s*tab$/i, '')
    .trim()
  if (stripped) {
    if (/^https?:\/\/\S+$/i.test(stripped)) return stripped
    if (WELL_KNOWN_SITES[stripped]) return WELL_KNOWN_SITES[stripped]
    if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/.*)?$/i.test(stripped)) {
      return `https://${stripped}`
    }
  }
  return null
}

/**
 * Opens a new tab in the browser, optionally navigating to `url`.
 */
export async function openNewTab(bundleId: string | undefined, url?: string): Promise<{ ok: boolean }> {
  if (process.platform === 'win32') {
    const targetUrl = url?.trim() || 'about:blank'
    const browserExe = bundleId?.endsWith('.exe') ? bundleId : (bundleId ? `${bundleId}.exe` : 'start')
    return new Promise((resolve) => {
      execFile('cmd.exe', ['/c', 'start', browserExe, targetUrl], { timeout: RUN_TIMEOUT_MS }, (error) => {
        resolve({ ok: !error })
      })
    })
  }
  if (process.platform !== 'darwin' || !bundleId || !isBrowser(bundleId)) {
    return { ok: false }
  }
  const isSafari = SAFARI_IDS.has(bundleId)
  const targetUrl = url?.trim() ? intoScript(url.trim()) : null
  const script = isSafari
    ? [
        `tell application id "${bundleId}"`,
        'if (count of windows) = 0 then',
        targetUrl ? `make new document with properties {URL:"${targetUrl}"}` : 'make new document',
        'else',
        'tell window 1',
        targetUrl ? `set newTab to make new tab with properties {URL:"${targetUrl}"}` : 'set newTab to make new tab',
        'set current tab to newTab',
        'end tell',
        'end if',
        'activate',
        'return "WISER_NEW_TAB_OK"',
        'end tell'
      ]
    : [
        `tell application id "${bundleId}"`,
        'if (count of windows) = 0 then',
        targetUrl ? `make new window with properties {URL:"${targetUrl}"}` : 'make new window',
        'else',
        'tell window 1',
        targetUrl ? `make new tab with properties {URL:"${targetUrl}"}` : 'make new tab',
        'end tell',
        'end if',
        'activate',
        'return "WISER_NEW_TAB_OK"',
        'end tell'
      ]
  const output = await new Promise<string | null>((resolve) =>
    execFile('osascript', script.flatMap((line) => ['-e', line]), { timeout: RUN_TIMEOUT_MS }, (error, stdout) => resolve(error ? null : stdout))
  )
  return { ok: output?.trim() === 'WISER_NEW_TAB_OK' }
}

export type TabSwitch = { ok: true; title: string } | { ok: false; reason: 'not-a-browser' | 'no-such-tab'; open?: string[] }

/**
 * Brings the tab they named to the front, by what its page is called or where it is from ("X",
 * "x.com", "the one from x.com"). A tab is not part of any page, so no search of the document can find
 * one: the browser is asked directly, which is exact and needs nothing turned on.
 */
export async function switchToTab(bundleId: string | undefined, text: string): Promise<TabSwitch> {
  if (process.platform !== 'darwin' || !isBrowser(bundleId)) return { ok: false, reason: 'not-a-browser' }
  const want = intoScript(text.trim())
  const isSafari = SAFARI_IDS.has(bundleId!)
  const titleWord = isSafari ? 'name' : 'title'
  const script = [
    `tell application id "${bundleId}"`,
    'set titles to {}',
    'repeat with w from 1 to count of windows',
    'repeat with t from 1 to count of tabs of window w',
    `set oneTab to tab t of window w`,
    `set oneTitle to ${titleWord} of oneTab`,
    'set end of titles to oneTitle',
    // AppleScript's `contains` ignores case, which is what a person means by "the X tab".
    `if (oneTitle contains "${want}") or (URL of oneTab contains "${want}") then`,
    isSafari ? 'set current tab of window w to oneTab' : 'set active tab index of window w to t',
    'set index of window w to 1',
    'activate',
    'return "WISER_OK:" & oneTitle',
    'end if',
    'end repeat',
    'end repeat',
    // `set text item delimiters` is the app's own property inside a tell block, and Chrome refuses it
    // (-10006), which used to throw this whole script away: a tab that really was not open came back as
    // "not a browser" with no list, so the one message that could have helped was never built. Joined by
    // hand instead, which no app can refuse.
    'set joined to ""',
    'repeat with oneTitle in titles',
    // `tab` inside a tell block is the app's own tab class, not a tab character: the separator is written out.
    'set joined to joined & oneTitle & "\\t"',
    'end repeat',
    'return "WISER_NONE:" & joined',
    'end tell'
  ]
  const output = await new Promise<string | null>((resolve) =>
    execFile('osascript', script.flatMap((line) => ['-e', line]), { timeout: RUN_TIMEOUT_MS }, (error, stdout) => resolve(error ? null : stdout))
  )
  const answer = output?.trim() ?? ''
  if (answer.startsWith('WISER_OK:')) return { ok: true, title: answer.slice('WISER_OK:'.length).slice(0, 120) }
  if (answer.startsWith('WISER_NONE:')) {
    const open = answer.slice('WISER_NONE:'.length).split('\t').map((title) => title.trim().slice(0, 50)).filter(Boolean)
    return { ok: false, reason: 'no-such-tab', open: open.slice(0, 12) }
  }
  return { ok: false, reason: 'not-a-browser' }
}

/**
 * Every tab the browser has open, as the browser itself names them.
 *
 * This goes up with the question, because without it the model has to guess whether a name it is given is a tab at
 * all. It used to guess: asked for a bookmark by name, it would call switch_tab, be told truthfully that no such tab
 * is open, and stop there — the turn ends on a failed action and nothing asks it to try another way. Knowing the real
 * list up front, a name that is not in it is plainly not a tab, and the routes that remain are the app's own controls.
 * Nothing here is matched or decided: the titles are reported as given and the model draws its own conclusion.
 */
export async function openTabs(bundleId: string | undefined): Promise<string[]> {
  if (process.platform !== 'darwin' || !isBrowser(bundleId)) return []
  const isSafari = SAFARI_IDS.has(bundleId!)
  const script = [
    `tell application id "${bundleId}"`,
    'set titles to {}',
    'repeat with w from 1 to count of windows',
    'repeat with t from 1 to count of tabs of window w',
    `set end of titles to ${isSafari ? 'name' : 'title'} of tab t of window w`,
    'end repeat',
    'end repeat',
    // Joined by hand: see switchToTab, where asking the app for text item delimiters threw the answer away.
    'set joined to ""',
    'repeat with oneTitle in titles',
    // `tab` inside a tell block is the app's own tab class, not a tab character: the separator is written out.
    'set joined to joined & oneTitle & "\\t"',
    'end repeat',
    'return joined',
    'end tell'
  ]
  const output = await new Promise<string | null>((resolve) =>
    execFile('osascript', script.flatMap((line) => ['-e', line]), { timeout: RUN_TIMEOUT_MS }, (error, stdout) => resolve(error ? null : stdout))
  )
  return (output?.trim() ?? '')
    .split('\t')
    .map((title) => title.trim().slice(0, 120))
    .filter(Boolean)
    .slice(0, MAX_TABS_REPORTED)
}

/** Enough to cover how many tabs anyone really keeps, without spending the question's tokens on a wall of titles. */
const MAX_TABS_REPORTED = 30

/** What to say when the browser's switch is off: the exact path, because it is two clicks away. */
export function howToTurnItOn(bundleId: string | undefined): string {
  return SAFARI_IDS.has(bundleId ?? '')
    ? "Safari won't let me press things on a page yet. Turn on Settings > Developer > Allow JavaScript from Apple Events and ask me again."
    : "Chrome won't let me press things on a page yet. Turn on View > Developer > Allow JavaScript from Apple Events and ask me again."
}
