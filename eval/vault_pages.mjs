// Captures the real web pages the vault test (eval/vault.py) uses, as a Retina screen (1600x900 points = 3200x1800 pixels), and the box of the one
// thing someone would circle on each. Run once:  node eval/vault_pages.mjs   (needs Google Chrome; Node 22+)
// Writes eval/vault_pages/<name>.png and <name>.json ({ ring: [left, top, right, bottom] in points, text, title }).
// Add a word to capture only the pages whose name has it:  node eval/vault_pages.mjs bookmarks
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const OUT = join(dirname(fileURLToPath(import.meta.url)), 'vault_pages')
mkdirSync(OUT, { recursive: true })

const BOOKMARKS = [['Gmail', '#ea4335'], ['Calendar', '#4285f4'], ['Drive', '#fbbc04'], ['Notion', '#222'], ['GitHub', '#24292f'], ['Figma', '#a259ff'], ['Linear', '#5e6ad2'], ['Docs', '#1a73e8'], ['Maps', '#34a853'], ['YouTube', '#ff0000']]
const BOOKMARKS_URL = 'data:text/html;charset=utf-8,' + encodeURIComponent(`<!doctype html><meta charset="utf-8"><style>
  body { margin: 0; font: 13px -apple-system, "Helvetica Neue", Arial, sans-serif; background: #fff; color: #202124 }
  .tabs { height: 40px; background: #dee1e6; display: flex; align-items: flex-end; padding-left: 80px }
  .tab { width: 220px; height: 32px; background: #fff; border-radius: 8px 8px 0 0; padding: 8px 14px; box-sizing: border-box }
  .bar { height: 44px; background: #fff; display: flex; align-items: center; gap: 10px; padding: 0 14px }
  .url { flex: 1; height: 30px; border-radius: 15px; background: #f1f3f4; padding: 6px 16px; box-sizing: border-box; color: #5f6368 }
  .bookmarks { height: 32px; background: #fff; border-bottom: 1px solid #dadce0; display: flex; align-items: center; gap: 4px; padding: 0 12px }
  .chip { display: flex; align-items: center; gap: 6px; padding: 4px 8px; border-radius: 6px; white-space: nowrap }
  .dot { width: 16px; height: 16px; border-radius: 4px }
  .page { height: 700px; display: flex; flex-direction: column; align-items: center; justify-content: center; font-size: 56px; color: #4285f4 }
</style>
<div class="tabs"><div class="tab">New Tab</div></div>
<div class="bar"><span>&larr; &rarr; &#8635;</span><div class="url">Search Google or type a URL</div></div>
<div class="bookmarks">${BOOKMARKS.map(([name, colour]) => `<div class="chip" data-name="${name}"><span class="dot" style="background:${colour}"></span>${name}</div>`).join('')}</div>
<div class="page">Google</div>`)

// `ring` runs in the page and returns the element someone would circle; `scroll` brings it into view first.
const PAGES = [
  {
    name: 'hn-story',
    url: 'https://news.ycombinator.com/',
    ring: `(() => { const row = document.querySelectorAll('tr.athing')[2]; return [row.querySelector('.titleline'), row.nextElementSibling.querySelector('.subtext')] })()`
  },
  {
    name: 'hn-story-2',
    url: 'https://news.ycombinator.com/',
    ring: `(() => { const row = document.querySelectorAll('tr.athing')[5]; return [row.querySelector('.titleline'), row.nextElementSibling.querySelector('.subtext')] })()`
  },
  {
    name: 'wiki-image',
    url: 'https://en.wikipedia.org/wiki/Bauhaus',
    ring: `(() => [[...document.querySelectorAll('#mw-content-text img')].find((image) => image.width > 180 && image.height > 120)])()`
  },
  {
    name: 'github-issue',
    url: 'https://github.com/cjpais/Handy/issues/1710',
    ring: `(() => [document.querySelector('bdi.js-issue-title') || document.querySelector('h1')])()`
  },
  {
    name: 'wiki-quote',
    url: 'https://en.wikiquote.org/wiki/Steve_Jobs',
    scroll: true,
    ring: `(() => [[...document.querySelectorAll('#mw-content-text li')].find((item) => item.innerText.includes('rather do that than make'))])()`
  },
  // A page with nothing circled: a note to self made over whatever happens to be on screen.
  { name: 'wiki-plain', url: 'https://en.wikipedia.org/wiki/Typography', ring: null },
  // A browser's bookmarks bar: a row of look-alike chips, one circled, to be opened or clicked ("open this").
  { name: 'bookmarks-notion', url: BOOKMARKS_URL, ring: `(() => [document.querySelector('[data-name="Notion"]')])()` },
  { name: 'bookmarks-figma', url: BOOKMARKS_URL, ring: `(() => [document.querySelector('[data-name="Figma"]')])()` }
]

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', [
  '--headless=new', '--remote-debugging-port=9341', `--user-data-dir=${mkdtempSync(join(tmpdir(), 'wiser-vault-pages-'))}`,
  '--window-size=1600,900', '--hide-scrollbars', 'about:blank'
], { stdio: 'ignore' })
let targets
for (let attempt = 0; attempt < 40; attempt++) {
  try { targets = await (await fetch('http://127.0.0.1:9341/json')).json(); if (targets.length) break } catch {}
  await sleep(250)
}
const socket = new WebSocket(targets.find((target) => target.type === 'page').webSocketDebuggerUrl)
await new Promise((resolve) => (socket.onopen = resolve))
let nextId = 0
const waiting = new Map()
socket.onmessage = (message) => { const data = JSON.parse(message.data); if (data.id && waiting.has(data.id)) { waiting.get(data.id)(data); waiting.delete(data.id) } }
const send = (method, params = {}) => new Promise((resolve) => { const id = ++nextId; waiting.set(id, resolve); socket.send(JSON.stringify({ id, method, params })) })
const run = async (expression) => (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result?.result?.value

await send('Page.enable')
await send('Runtime.enable')
await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 2, mobile: false })
await send('Network.enable')
await send('Network.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36' })

// `node eval/vault_pages.mjs bookmarks` captures only the pages whose name contains that, so the others (a news page that changes by the hour) stay as they were.
for (const page of PAGES.filter((page) => !process.argv[2] || page.name.includes(process.argv[2]))) {
  await send('Page.navigate', { url: page.url })
  await sleep(4500)
  let info = { ring: null, text: '' }
  if (page.ring) {
    if (page.scroll) await run(`(() => { const [element] = ${page.ring}; element.scrollIntoView({ block: 'center' }) })()`)
    await sleep(600)
    // A slow page: give it up to ten more seconds to have the thing on it.
    for (let attempt = 0; attempt < 7; attempt++) {
      if (await run(`(() => { try { return ${page.ring}.filter(Boolean).length > 0 } catch { return false } })()`)) break
      await sleep(1500)
    }
    info = await run(`(() => {
      const elements = ${page.ring}.filter(Boolean)
      if (!elements.length) return null
      const boxes = elements.map((element) => element.getBoundingClientRect())
      return {
        ring: [Math.min(...boxes.map((box) => box.left)), Math.min(...boxes.map((box) => box.top)), Math.max(...boxes.map((box) => box.right)), Math.max(...boxes.map((box) => box.bottom))],
        text: elements.map((element) => element.innerText || element.alt || '').join(' ').replace(/\\s+/g, ' ').trim().slice(0, 400)
      }
    })()`)
    if (!info) { console.log(`${page.name}: nothing to circle found`); continue }
  }
  const title = await run('document.title')
  const shot = await send('Page.captureScreenshot', { format: 'png' })
  writeFileSync(join(OUT, `${page.name}.png`), Buffer.from(shot.result.data, 'base64'))
  writeFileSync(join(OUT, `${page.name}.json`), JSON.stringify({ ...info, title }, null, 2))
  console.log(`${page.name}: ${title}${info.ring ? ` | ring ${info.ring.map(Math.round)} | "${info.text.slice(0, 70)}"` : ' | nothing circled'}`)
}
socket.close()
chrome.kill()
