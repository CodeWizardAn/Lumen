import { runInPage } from './browserPage'

/**
 * The tab they are looking at as a map: what can be pressed or typed into, the text, headings and described
 * images, each with the rectangle the page itself has drawn it in. A web page knows exactly where its own
 * elements are, so nothing here is estimated from a picture.
 *
 * What is listed is decided by what the page declares each element to be (a link, a button, a field, its ARIA
 * role), never by which site it is. Elements inside web components (shadow roots) are included, as pages hide
 * half their controls there.
 */

export interface PageMapItem {
  kind: 'control' | 'field' | 'text' | 'heading' | 'image'
  /** The tag or ARIA role: "button", "a", "input", "h2". */
  role: string
  name: string
  /** In screen points, like the mouse. */
  box: { x: number; y: number; width: number; height: number }
}

export type PageMap = { ok: true; items: PageMapItem[] } | { ok: false; reason: 'not-a-browser' | 'turned-off' | 'no-page' | 'unreadable' }

/** A long page holds thousands of text runs; only what is on screen is kept, and at most this many. */
const MAX_PAGE_ITEMS = 500
const MAX_NAME_LENGTH = 160

/** Runs in the page. One line, so it survives the trip through AppleScript. */
export const PAGE_MAP_SCRIPT = [
  '(function(){',
  `var cap=${MAX_PAGE_ITEMS},max=${MAX_NAME_LENGTH},out=[],vw=innerWidth,vh=innerHeight;`,
  "var sel='a[href],button,input:not([type=hidden]),textarea,select,summary,[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[role=radio],[role=switch],[role=option],[role=textbox],[role=searchbox],[role=combobox],[contenteditable=\"\"],[contenteditable=true],[tabindex]:not([tabindex=\"-1\"])';",
  'function vis(r){return r.width>=2&&r.height>=2&&r.bottom>0&&r.right>0&&r.top<vh&&r.left<vw}',
  "function flat(s){return String(s||'').replace(/\\s+/g,' ').trim().slice(0,max)}",
  'function push(kind,role,name,r){name=flat(name);if(!name||out.length>=cap)return;out.push({kind:kind,role:role,name:name,box:{x:r.left,y:r.top,width:r.width,height:r.height}})}',
  "function isField(e){var t=e.tagName.toLowerCase(),r=e.getAttribute('role')||'';if(t==='input')return !/^(button|submit|reset|checkbox|radio|image|range|color|file)$/i.test(e.type||'');return t==='textarea'||e.isContentEditable||/^(textbox|searchbox|combobox)$/.test(r)}",
  "function label(e){return e.getAttribute('aria-label')||e.getAttribute('title')||e.getAttribute('alt')||e.getAttribute('placeholder')||''}",
  'function walk(root){',
  'root.querySelectorAll(sel).forEach(function(e){if(out.length>=cap)return;var r=e.getBoundingClientRect();if(!vis(r))return;',
  "var role=e.getAttribute('role')||e.tagName.toLowerCase();",
  "if(isField(e)){var l=label(e)||e.getAttribute('name')||'',v=flat(e.value!==undefined&&e.tagName.toLowerCase()!=='div'?e.value:e.innerText);push('field',role,l&&v?l+': '+v:(l||v||'field'),r);return}",
  "push('control',role,label(e)||e.innerText||e.value||'',r)});",
  'var w=document.createTreeWalker(root,NodeFilter.SHOW_TEXT),n;',
  'while((n=w.nextNode())&&out.length<cap){var s=n.nodeValue;if(!s||!s.trim())continue;var p=n.parentElement;if(!p||p.closest(sel))continue;',
  'var g=document.createRange();g.selectNodeContents(n);var r=g.getBoundingClientRect();if(!vis(r))continue;',
  "var t=p.tagName.toLowerCase();push(/^h[1-6]$/.test(t)?'heading':'text',t,s,r)}",
  "root.querySelectorAll('img[alt]').forEach(function(e){if(e.closest(sel))return;var r=e.getBoundingClientRect();if(vis(r))push('image','img',e.getAttribute('alt'),r)});",
  'root.querySelectorAll(\'*\').forEach(function(e){if(e.shadowRoot&&out.length<cap)walk(e.shadowRoot)})}',
  'walk(document);',
  'return JSON.stringify({ok:true,screenX:screenX,screenY:screenY,outerWidth:outerWidth,outerHeight:outerHeight,innerWidth:innerWidth,innerHeight:innerHeight,dpr:devicePixelRatio,items:out})',
  '})()'
].join('')

interface RawPageMap {
  ok?: boolean
  screenX?: number
  screenY?: number
  outerWidth?: number
  outerHeight?: number
  innerWidth?: number
  innerHeight?: number
  dpr?: number
  items?: Array<{ kind?: string; role?: string; name?: string; box?: { x?: number; y?: number; width?: number; height?: number } }>
}

const KINDS = new Set<PageMapItem['kind']>(['control', 'field', 'text', 'heading', 'image'])

/**
 * Reads the map of the tab in the window they looked at. `scaleFactor` is the display's (2 on a Retina screen):
 * with it the page's zoom is known (its devicePixelRatio is zoom × scaleFactor), so page pixels become points.
 *
 * Where the page sits inside the browser window is worked out from the window's outer and inner sizes, which
 * assumes the browser's bars are above the page; a side panel or bottom bar shifts it. buildScreenMap corrects
 * that against the words macOS reads off the screen (see alignToScreenText in screenMap.ts).
 */
export async function readPageMap(bundleId: string | undefined, windowTitle: string | null | undefined, scaleFactor: number): Promise<PageMap> {
  const result = await runInPage(bundleId, PAGE_MAP_SCRIPT, windowTitle, { onlyThatWindow: true })
  if ('error' in result) return { ok: false, reason: result.error === 'turned-off' ? 'turned-off' : result.error === 'no-page' ? 'no-page' : 'not-a-browser' }
  return parsePageMap(result.value, scaleFactor)
}

export function parsePageMap(value: string, scaleFactor: number): PageMap {
  let raw: RawPageMap
  try {
    raw = JSON.parse(value) as RawPageMap
  } catch {
    return { ok: false, reason: 'unreadable' }
  }
  if (raw.ok !== true || !Array.isArray(raw.items)) return { ok: false, reason: 'unreadable' }
  const zoom = typeof raw.dpr === 'number' && raw.dpr > 0 && scaleFactor > 0 ? raw.dpr / scaleFactor : 1
  const left = numberOr(raw.screenX, 0)
  const top = numberOr(raw.screenY, 0) + Math.max(0, numberOr(raw.outerHeight, 0) - numberOr(raw.innerHeight, 0) * zoom)
  const items: PageMapItem[] = []
  for (const item of raw.items) {
    const box = item.box
    if (!item.name || !box || typeof box.x !== 'number' || typeof box.y !== 'number' || typeof box.width !== 'number' || typeof box.height !== 'number') continue
    const kind = KINDS.has(item.kind as PageMapItem['kind']) ? (item.kind as PageMapItem['kind']) : 'text'
    items.push({
      kind,
      role: typeof item.role === 'string' ? item.role : '',
      name: item.name,
      box: { x: left + box.x * zoom, y: top + box.y * zoom, width: box.width * zoom, height: box.height * zoom }
    })
  }
  return { ok: true, items }
}

function numberOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}
