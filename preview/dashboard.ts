/// <reference path="../src/renderer/assets.d.ts" />
import '../src/renderer/tokens.css'
import '../src/renderer/cards.css'
import '../src/renderer/dashboard.css'
import type { ActivityEntry } from '../src/shared/activity'
import type { AnswerCard, DashboardSettings, DashboardSnapshot, ScrapsSnapshot, WiserDashboardBridge } from '../src/shared/ipc'
import { buildFallbackThread, inferScrapCategory, type ScrapItem } from '../src/shared/scraps'
import shell from '../src/renderer/dashboard.html?raw'

/**
 * The real history window (src/renderer/dashboard.ts) in a browser, with a stand-in for the main process holding
 * some made-up history. `?empty=1` starts with none, `?off=1` with keeping switched off.
 * Open it at /dashboard.html (`npm run preview:ui`).
 */

const params = new URLSearchParams(location.search)
const MINUTE = 60_000
const HOUR = 60 * MINUTE
const now = Date.now()
/** `hoursAgo`, but never before the start of today for the first few, so "Today" always has entries. */
const ago = (minutes: number): number => now - minutes * MINUTE

const diagram: AnswerCard = {
  kind: 'diagram',
  title: 'How a stack works',
  steps: ['A vertical container holds items in order.', 'Push adds a new element on top.', 'Pop takes the top element off.'],
  svg: `<svg viewBox="0 0 400 240" xmlns="http://www.w3.org/2000/svg">
    <g data-step="1"><rect x="150" y="60" width="100" height="150" rx="10" fill="none" stroke="#5b5bd6" stroke-width="3"/><text x="200" y="230" text-anchor="middle" font-size="14" fill="#333">stack</text></g>
    <g data-step="2"><rect x="162" y="150" width="76" height="34" rx="6" fill="#5b5bd6" opacity="0.85"/><text x="200" y="172" text-anchor="middle" font-size="13" fill="#fff">A</text><path d="M60 80 H140" stroke="#e5352b" stroke-width="3" marker-end="url(#a)"/><text x="60" y="70" font-size="13" fill="#333">push</text></g>
    <g data-step="3"><rect x="162" y="108" width="76" height="34" rx="6" fill="#5b5bd6"/><text x="200" y="130" text-anchor="middle" font-size="13" fill="#fff">B</text><path d="M260 120 H340" stroke="#16a34a" stroke-width="3"/><text x="300" y="110" font-size="13" fill="#333">pop</text></g>
  </svg>`
}

const entries: ActivityEntry[] = [
  // A conversation Wiser took as one subject though it was two (split it from the second question).
  { id: 't1', at: ago(3.5), kind: 'ask', via: 'voice', heard: 'How do I insert a table?', said: 'Open Insert, top left.' },
  { id: 't2', at: ago(3), kind: 'ask', via: 'voice', heard: "What is Bernoulli's equation?", said: 'Along a streamline, pressure plus kinetic energy plus potential energy per volume stays the same.', thread: 't1' },
  { id: 't3', at: ago(2.5), kind: 'ask', via: 'voice', heard: 'Where is it used?', said: 'Aeroplane wings, carburettors and the venturi meter.', thread: 't1' },
  {
    id: 'a1',
    at: ago(6),
    kind: 'ask',
    via: 'voice',
    heard: 'Construct a Turing machine for checking palindromes of strings of even length. Explain this.',
    said: 'A Turing machine can check an even palindrome by comparing the two ends and crossing them off, one pair at a time. It reads the first symbol, remembers it, walks to the far end and checks the last symbol matches. If it does, it erases both and repeats on what is left; if anything is left over or a pair differs, it rejects. When the tape is empty, every pair matched, so it accepts. Because the length is even, no single middle symbol is ever left behind.',
    cards: [
      {
        kind: 'steps',
        title: 'Even-length palindrome machine',
        steps: ['Read the first symbol and mark it with a blank.', 'Move right to the end of the string to find the matching symbol.', 'Replace the matching symbol with a blank and return to the start.', 'Repeat until all symbols are checked, then halt in an accepting state.'],
        answer: 'Match the ends, cross them out, repeat'
      }
    ]
  },
  {
    id: 'a2',
    at: ago(42),
    kind: 'ask',
    via: 'typed',
    heard: 'Make a table of quarterly revenue and give me the growth',
    said: 'Revenue grew in three of four quarters; Q3 dipped 6.7%.',
    cards: [
      {
        kind: 'table',
        title: 'Revenue by quarter',
        columns: ['Quarter', 'Revenue (₹ cr)', 'Growth'],
        rows: [
          ['Q1', '12', '—'],
          ['Q2', '15', '+25%'],
          ['Q3', '14', '−6.7%'],
          ['Q4', '19', '+35.7%']
        ]
      }
    ],
    did: ['Typed 212 characters']
  },
  { id: 'd1', at: ago(75), kind: 'dictation', heard: 'Quick update. First, design is done. Second, the server is deployed. Third, testers start on Friday.', audioMs: 9_400 },
  {
    id: 'a3',
    at: ago(130),
    kind: 'ask',
    via: 'voice',
    heard: 'Isko draw karke samjhao',
    said: 'Achha, dekho, yeh stack ka flow hai. Pehle container, phir push, phir pop.',
    cards: [diagram]
  },
  { id: 'x1', at: ago(190), kind: 'action', did: ['Opened Sheets', 'Clicked "Share"', 'Typed 38 characters'] },
  { id: 'x2', at: ago(330), kind: 'action', did: ['Opened github.com', 'Clicked "New pull request"', 'Typed 142 characters', 'Pressed cmd+return'] },
  {
    id: 'x3',
    at: ago(60 * 25 + 10),
    kind: 'action',
    did: ['Opened Notes', 'Selected text', 'Pressed cmd+b', 'Changed text (24 characters)', 'Clicked "Format"', 'Clicked "Bulleted list"', 'Typed 96 characters', 'Wrote 212 characters of code', 'Pressed cmd+shift+.', 'Opened a page', 'Clicked "Done"']
  },
  { id: 'x4', at: ago(60 * 24 * 3 + 5), kind: 'action', did: ['Planned a tidy of Downloads'] },
  { id: 'a4', at: ago(260), kind: 'ask', via: 'typed', heard: 'Explain step 2', failed: "This hour's free limit was reached" },
  { id: 'a5', at: ago(60 * 26), kind: 'ask', via: 'voice', heard: 'What is this page about?', said: 'It is a design brief for a mobile onboarding flow: three screens, a permissions step and a first-run tour.' },
  { id: 'd2', at: ago(60 * 27), kind: 'dictation', heard: 'Hey Priya, can we move the call to four thirty? I have a clash with the design review.', audioMs: 5_800 },
  { id: 'a6', at: ago(60 * 24 * 3 + 40), kind: 'ask', via: 'voice', heard: 'Fix the bug in this file', said: 'The loop never reaches the last item, so I changed the bound to less than or equal.', did: ['Changed text (24 characters)'] },
  { id: 'd3', at: ago(60 * 24 * 5), kind: 'dictation', heard: 'Reminder to self: renew the domain before the twentieth.' }
].sort((a, b) => b.at - a.at) as ActivityEntry[]

const sampleCrop =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="240" viewBox="0 0 480 240"><rect width="480" height="240" fill="#FDFCF8"/><circle cx="150" cy="115" r="56" fill="#DC4B2F" opacity="0.16"/><rect x="44" y="42" width="176" height="148" rx="18" fill="#fff" stroke="#DFDEDA" stroke-width="2"/><text x="64" y="92" font-family="system-ui" font-size="16" font-weight="600" fill="#26231E">Warm studio hero</text><text x="64" y="118" font-family="system-ui" font-size="13" fill="#7A756E">#FDFCF8 paper + #DC4B2F</text><rect x="248" y="42" width="188" height="148" rx="18" fill="#181817"/><text x="270" y="94" font-family="system-ui" font-size="15" font-weight="600" fill="#fff">Comet circle crop</text><circle cx="342" cy="140" r="24" fill="none" stroke="#ffc83d" stroke-width="4"/></svg>`
  )

/** A made-up page screenshot (a header band, a title and a few lines) so the board has pictures of different shapes. */
function sampleShot(hue: number, label: string): string {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="${hue % 2 ? 420 : 380}" viewBox="0 0 640 ${hue % 2 ? 420 : 380}">` +
    `<rect width="640" height="420" fill="hsl(${hue} 30% 96%)"/><rect width="640" height="120" fill="hsl(${hue} 55% 78%)"/>` +
    `<text x="32" y="74" font-family="Helvetica, Arial" font-size="34" font-weight="700" fill="hsl(${hue} 40% 20%)">${label}</text>` +
    `<rect x="32" y="156" width="360" height="14" rx="7" fill="hsl(${hue} 20% 70%)"/><rect x="32" y="186" width="300" height="14" rx="7" fill="hsl(${hue} 20% 78%)"/>` +
    `<rect x="32" y="232" width="250" height="120" rx="12" fill="hsl(${hue} 50% 88%)"/><rect x="306" y="232" width="250" height="120" rx="12" fill="hsl(${hue} 45% 82%)"/></svg>`
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`
}

const initialScraps: ScrapItem[] = [
  {
    id: 's1',
    at: ago(8),
    category: 'inspo',
    title: 'Warm paper + vermilion collage hero',
    note: 'Scattered physical artifacts on #FDFCF8 warm cream with one bold #DC4B2F character accent instead of SaaS cards.',
    sourceApp: 'Safari',
    imageDataUrl: sampleCrop
  },
  {
    id: 's2',
    at: ago(38),
    category: 'idea',
    title: 'Apartment tool-library micro-rental',
    audioFile: 's2.voice.webm',
    audioMs: 14_200,
    said: "okay save this, startup idea, a tool library for apartment buildings, like nobody actually needs their own drill, you use it twice a year, so just a locker in the lobby and you scan to borrow",
    note: 'A shared-tools idea: one locker per building instead of everyone owning a drill they use twice a year. Worth checking whether societies already pool things like this.',
    sourceApp: 'Wiser Voice'
  },
  {
    id: 's3',
    at: ago(115),
    category: 'to-read',
    title: 'Iwata Asks: Making the Wii',
    url: 'https://www.nintendo.com/en-gb/Iwata-Asks/Iwata-Asks-Wii/',
    note: 'Re-read the hardware simplicity chapters before scripting the Video 2 showcase.',
    sourceApp: 'Chrome'
  },
  {
    id: 's4',
    at: ago(60 * 19),
    category: 'fix',
    title: 'Electron overlay click-through reset',
    note: 'Remember to call setIgnoreMouseEvents(true, { forward: true }) when unarming the circle pen.',
    sourceApp: 'Code'
  },
  {
    id: 's5',
    at: ago(60 * 28),
    category: 'quote',
    title: 'Technology peaceful as a Ghibli film',
    note: '“Are you trying to feel special, or trying to be genuinely useful?”',
    sourceApp: 'Notes'
  },
  {
    id: 's6',
    at: ago(60 * 44),
    category: 'to-do',
    title: 'Film 45s Circle-to-Save reel',
    note: 'Record circling a real jacket + recalling it back in VS Code + opening Scrapbook pinboard.',
    sourceApp: 'Wiser Hub'
  },
  {
    id: 's7',
    at: ago(60 * 52),
    category: 'to-read',
    title: 'Linear’s changelog layout',
    url: 'https://linear.app/changelog',
    note: 'Big dated headings, one screenshot per entry, almost no chrome. Worth copying for our release notes.',
    sourceApp: 'Chrome',
    imageDataUrl: sampleShot(250, 'Changelog')
  },
  {
    id: 's8',
    at: ago(60 * 60),
    category: 'quote',
    title: 'Ira Glass on taste',
    said: 'Your taste is why your work disappoints you. Everybody who does creative work gets into it because they have good taste, but there is a gap, and the way through is to do a lot of work.',
    note: 'Taste outruns skill at the start; volume closes the gap.',
    sourceApp: 'Notes'
  },
  {
    id: 's9',
    at: ago(60 * 71),
    category: 'inspo',
    title: 'Pricing cards that tilt',
    note: 'Three cards fanned, the middle one raised, a little hand-written aside pointing at it.',
    sourceApp: 'Safari',
    imageDataUrl: sampleShot(320, 'Pricing')
  },
  {
    id: 's10',
    at: ago(60 * 80),
    category: 'idea',
    title: 'Weekly recap as a postcard',
    note: 'Instead of a list, the week as one card with the biggest thing kept on the front.',
    sourceApp: 'Wiser Voice'
  },
  {
    id: 's11',
    at: ago(60 * 96),
    category: 'fix',
    title: 'Notarization checklist',
    note: 'Apple Developer account, Developer ID certificate, hardened runtime, notarytool submit, staple. Not before launch.',
    sourceApp: 'Code'
  },
  {
    id: 's12',
    at: ago(60 * 110),
    category: 'inspo',
    title: 'Dusk hills hero',
    note: 'Soft purple sky, deep green hills, mist between them. Huge tight display type on top.',
    sourceApp: 'Safari',
    imageDataUrl: sampleShot(30, 'Hills')
  }
]

let scrapsState: ScrapItem[] = params.get('empty') ? [] : [...initialScraps]

let state: DashboardSnapshot = { entries: params.get('empty') ? [] : entries, keeping: !params.get('off') }
let settingsState: DashboardSettings = {
  name: 'Yash',
  use: 'code',
  voice: 'odysseus',
  microphone: 'auto',
  buddyOpacity: 1,
  motion: 'system',
  captureCue: 'brief',
  morningReminder: 'on',
  weeklyRecap: 'on',
  dictationLanguage: 'as-spoken',
  spokenLanguages: ['en', 'hinglish'],
  customWords: ['Supabase', 'Kubernetes', 'Aarav Mehta'],
  spokenShortcuts: [{ say: 'my sign-off', write: 'Thanks,\nAarav' }],
  dictationMemory: 'off',
  conversationMemory: 'on',
  historyKeep: 'forever',
  dictationRecordings: 'off',
  dictationEngine: 'cloud',
  tutorMode: 'off',
  vaultFolder: params.get('vault') === '1' ? '/Users/you/Documents/Notes' : null,
  updateCheck: 'on',
  updateAvailable: params.get('update') === '1' ? '0.5.0' : null,
  // ?signin=1: signing in is switched on; ?account=1: and this Mac is signed in.
  canSignIn: params.get('signin') === '1' || params.get('account') === '1',
  account: params.get('account') === '1' ? { email: 'you@example.com', name: 'You' } : null,
  theme: params.get('dark') === '1' ? 'dark' : params.get('light') === '1' ? 'light' : 'system',
  dictationKey: 'right-alt',
  askKey: 'ctrl-alt',
  shortcuts: {
    ask: '⌃ Control + ⌥ Option',
    dictate: 'right ⌥ Option',
    handsFree: 'Double-tap right ⌥ Option',
    silent: '⌃ Control + ⇧ Shift + Space'
  }
}
const snapshot = (): DashboardSnapshot => ({ entries: [...state.entries], keeping: state.keeping })
const scrapsSnapshot = (): ScrapsSnapshot => ({
  scraps: [...scrapsState],
  thread: buildFallbackThread(scrapsState, Date.now()),
  buddy: 'cat',
  userName: settingsState.name
})
const listeners = new Set<() => void>()
const scrapListeners = new Set<() => void>()
const settingsListeners = new Set<() => void>()

/** A second of a quiet tone as a playable address: stands in for the planned recording of a dictation. */
function toneAddress(): string {
  const rate = 8000
  const samples = rate
  const data = new Uint8Array(44 + samples * 2)
  const view = new DataView(data.buffer)
  const write = (offset: number, value: string): void => [...value].forEach((character, index) => view.setUint8(offset + index, character.charCodeAt(0)))
  write(0, 'RIFF')
  view.setUint32(4, 36 + samples * 2, true)
  write(8, 'WAVEfmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, rate, true)
  view.setUint32(28, rate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  write(36, 'data')
  view.setUint32(40, samples * 2, true)
  for (let index = 0; index < samples; index++) view.setInt16(44 + index * 2, Math.sin((index / rate) * 2 * Math.PI * 330) * 1800, true)
  let binary = ''
  data.forEach((byte) => (binary += String.fromCharCode(byte)))
  return `data:audio/wav;base64,${btoa(binary)}`
}

const bridge: WiserDashboardBridge = {
  list: async () => snapshot(),
  entryAudio: async () => toneAddress(),
  remove: async (id) => {
    state = { ...state, entries: state.entries.filter((entry) => entry.id !== id) }
    return snapshot()
  },
  splitConversation: async (id) => {
    const entry = state.entries.find((candidate) => candidate.id === id)
    if (entry?.thread) {
      const from = entry.thread
      state = {
        ...state,
        entries: state.entries.map((other) =>
          other.id === id ? { ...other, thread: undefined } : other.thread === from && other.at >= entry.at ? { ...other, thread: id } : other
        )
      }
    }
    return snapshot()
  },
  joinConversation: async (id) => {
    const keyOf = (candidate: ActivityEntry) => candidate.thread ?? candidate.id
    const entry = state.entries.find((candidate) => candidate.id === id)
    if (entry) {
      const key = keyOf(entry)
      const startedAt = Math.min(...state.entries.filter((other) => keyOf(other) === key).map((other) => other.at))
      const previous = state.entries.filter((other) => other.kind === 'ask' && other.at < startedAt && keyOf(other) !== key).sort((a, b) => b.at - a.at)[0]
      if (previous) state = { ...state, entries: state.entries.map((other) => (keyOf(other) === key ? { ...other, thread: keyOf(previous) } : other)) }
    }
    return snapshot()
  },
  clear: async () => {
    state = { ...state, entries: [] }
    return snapshot()
  },
  setKeeping: async (keep) => {
    state = { ...state, keeping: keep }
    return snapshot()
  },
  showCard: (entryId, cardIndex) => console.log('show card', entryId, cardIndex),
  copy: (text) => console.log('copied', text.length, 'characters'),
  onChanged: (listener) => {
    listeners.add(listener)
    return () => void listeners.delete(listener)
  },
  listScraps: async () => scrapsSnapshot(),
  addScrap: async (input) => {
    const next: ScrapItem = {
      id: `s-${Date.now()}`,
      at: Date.now(),
      category: input.category ?? inferScrapCategory(input.note),
      title: input.title ?? input.note.slice(0, 48),
      note: input.note,
      sourceApp: 'Wiser Hub'
    }
    scrapsState = [next, ...scrapsState]
    return scrapsSnapshot()
  },
  removeScrap: async (id) => {
    scrapsState = scrapsState.filter((scrap) => scrap.id !== id)
    return scrapsSnapshot()
  },
  updateScrapNote: async (id, note) => {
    scrapsState = scrapsState.map((scrap) => (scrap.id === id ? { ...scrap, note } : scrap))
    return scrapsSnapshot()
  },
  showScrap: (id) => console.log('pop scrap', id),
  openScrapLink: (id) => console.log('open scrap link', id),
  openReference: (url) => console.log('open reference', url),
  showMorningReminder: async () => true,
  showWeeklyRecap: async () => true,
  scrapAudio: async () => null,
  revealScrap: async () => true,
  exportScraps: async () => 'Wiser scraps 2026-11-12',
  chooseVaultFolder: async () => {
    settingsState.vaultFolder = '/Users/you/Documents/Notes'
    return { status: 'chosen' as const }
  },
  stopVault: async () => {
    settingsState.vaultFolder = null
  },
  openUpdate: () => console.log('open the download page'),
  signIn: () => {
    // Stands in for the browser page: signed in a moment later, as the plan watch would see it.
    setTimeout(() => {
      settingsState.account = { email: 'you@example.com', name: 'You' }
      for (const listener of listeners) listener()
    }, 800)
  },
  signOut: () => {
    settingsState.account = null
    for (const listener of listeners) listener()
  },
  refreshThread: async () => buildFallbackThread(scrapsState, Date.now()),
  exploreThread: (prompt) => console.log('explore thread:', prompt),
  chat: async () => ({ ok: false, message: 'The preview has no Wiser server to answer.' }),
  onScrapsChanged: (listener) => {
    scrapListeners.add(listener)
    return () => void scrapListeners.delete(listener)
  },
  listStudyMaterials: async () => [],
  ingestStudyFile: async () => ({ ok: false, error: 'Preview mode' }),
  ingestStudyUrl: async () => ({ ok: false, error: 'Preview mode' }),
  removeStudyMaterial: async () => [],
  onStudyChanged: () => () => undefined,
  getSettings: async () => ({ ...settingsState }),
  updateSettings: async (patch) => {
    settingsState = { ...settingsState, ...patch }
    return { ...settingsState }
  },
  openTour: () => console.log('open 60-second tour'),
  openSetup: () => console.log('open setup & permissions'),
  onOpenSettings: (listener) => {
    settingsListeners.add(listener)
    return () => void settingsListeners.delete(listener)
  },
  onOpenScrapbook: () => () => undefined,
  onOpenStudy: () => () => undefined,
  generateStudyQuiz: async () => ({ ok: false, error: 'Preview mode' }),
  submitStudyQuiz: async (input) => ({
    materialId: input.materialId,
    materialTitle: input.materialTitle,
    score: 0,
    total: input.answers.length,
    peakDifficulty: input.peakDifficulty,
    weakConcepts: [],
    missingPrerequisites: [],
    gapSummary: 'Preview mode',
    revisionRecommendations: [],
    completedAt: Date.now()
  }),
  listQuizInsights: async () => ({ recentAttempts: [], topics: [], weakConcepts: [] })
}
;(window as unknown as { wiserDashboard: WiserDashboardBridge }).wiserDashboard = bridge
// For scripted screenshots: add an entry or open settings as the app would.
;(window as unknown as { preview: unknown }).preview = {
  add: (entry: ActivityEntry) => {
    state = { ...state, entries: [entry, ...state.entries] }
    listeners.forEach((listener) => listener())
  },
  openSettings: () => settingsListeners.forEach((listener) => listener()),
  hours: HOUR
}

// The window's own markup, from the real page.
const parsed = new DOMParser().parseFromString(shell, 'text/html')
document.body.replaceChildren(...Array.from(parsed.body.children).filter((node) => node.tagName !== 'SCRIPT'))

// Stand-in for what macOS draws over the window (titleBarStyle 'hiddenInset'), where it put them in the real app:
// about 14px across, centred 20px from the top, 12px from the left. It is not part of the page: it is here so the
// sidebar's corner can be checked in a browser.
if (params.get('lights') !== '0') {
  const lights = document.createElement('div')
  lights.setAttribute('aria-hidden', 'true')
  lights.style.cssText = 'position:fixed;left:12px;top:13px;display:flex;gap:9px;z-index:99999;pointer-events:none'
  for (const color of ['#ff5f57', '#febc2e', '#28c840']) {
    const dot = document.createElement('i')
    dot.style.cssText = `width:14px;height:14px;border-radius:50%;background:${color};box-shadow:inset 0 0 0 .5px rgba(0,0,0,.18)`
    lights.append(dot)
  }
  document.body.append(lights)
}
await import('../src/renderer/dashboard')
if (params.get('settings') === '1') {
  queueMicrotask(() => {
    settingsListeners.forEach((listener) => listener())
    const section = params.get('section')
    if (section) {
      setTimeout(() => document.querySelector<HTMLButtonElement>(`.settings-tab[data-section="${section}"]`)?.click(), 50)
    }
  })
}
