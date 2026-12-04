import { posix, win32 } from 'node:path'
import { localDayKey, SCRAP_CATEGORY_META, type ScrapItem } from '../shared/scraps'

/**
 * A scrap as one Markdown note for a notes app (Obsidian, Notes, VS Code, anything that reads a folder of .md files):
 * a small header, their words quoted, Wiser's take, and links to the picture and recording beside it.
 */

const MAX_NAME_TITLE = 60
/**
 * Characters no file system on a Mac or Windows PC accepts in a name, control characters, and the ones that break a
 * [[link]] to the note in Obsidian ([ ] # ^ |): notes link to each other by name.
 */
const UNSAFE_NAME_CHARACTERS = /[<>:"/\\|?*[\]#^\u0000-\u001f]/g

/** "2026-11-12 Onboarding is too slow (a1b2c3d4).md": dated, readable, and never the same for two notes. */
export function datedNoteFileName(at: number, title: string, id: string, fallback: string): string {
  const safe = title.replace(UNSAFE_NAME_CHARACTERS, ' ').replace(/\s+/g, ' ').trim()
  // Windows drops a trailing dot or space from a name, so none is left to be dropped.
  const short = safe.slice(0, MAX_NAME_TITLE).replace(/[. ]+$/, '') || fallback
  return `${localDayKey(at)} ${short} (${id.replace(/[^A-Za-z0-9]/g, '').slice(0, 8)}).md`
}

export function scrapNoteFileName(scrap: Pick<ScrapItem, 'id' | 'at' | 'title'>): string {
  return datedNoteFileName(scrap.at, scrap.title, scrap.id, 'Scrap')
}

/** A [[link]] to a note by its file name, as Obsidian writes one. */
export function noteLink(fileName: string): string {
  return `[[${fileName.replace(/\.md$/, '')}]]`
}

/** A value for a note's header, quoted. */
export function yaml(value: string): string {
  return `"${value.replace(/\s+/g, ' ').replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
}

export function scrapNote(scrap: ScrapItem): string {
  const meta = SCRAP_CATEGORY_META[scrap.category]
  const header = [
    '---',
    `title: ${yaml(scrap.title)}`,
    `type: ${meta.singular}`,
    `saved: ${new Date(scrap.at).toISOString()}`,
    ...(scrap.sourceApp ? [`source: ${yaml(scrap.sourceApp)}`] : []),
    ...(scrap.url ? [`url: ${yaml(scrap.url)}`] : []),
    `tags: [wiser, ${scrap.category}]`,
    `wiser_id: ${yaml(scrap.id)}`,
    '---',
    ''
  ]
  const lines = [...header, `# ${scrap.title.replace(/\s+/g, ' ').trim()}`, '']
  if (scrap.said && scrap.said !== scrap.note) lines.push(...scrap.said.split('\n').map((line) => `> ${line}`), '')
  lines.push(scrap.note, '')
  if (scrap.imageFile) lines.push(`![${scrap.title.replace(/[[\]]/g, '')}](media/${encodeURIComponent(scrap.imageFile)})`, '')
  if (scrap.audioFile) lines.push(`[Your voice (${Math.round((scrap.audioMs ?? 0) / 1000)} s)](media/${encodeURIComponent(scrap.audioFile)})`, '')
  return lines.join('\n')
}

/**
 * Where a vault folder may be: somewhere in their own home folder, or on an external drive. Never the root of a disk or a
 * system folder, since Wiser writes (and, for notes it wrote and they never touched, deletes) files there.
 */
export function isVaultFolderAllowed(folder: string, home: string, platform: NodeJS.Platform = process.platform): boolean {
  // The path rules of the system it is for (a Windows path means nothing to the Mac's rules, and the other way round).
  const paths = platform === 'win32' ? win32 : posix
  if (!paths.isAbsolute(folder)) return false
  const target = paths.resolve(folder)
  const base = paths.resolve(home)
  if (target === base || target.startsWith(base + paths.sep)) return true
  if (platform === 'darwin') return target.startsWith('/Volumes/') && target.split('/').length > 3
  if (platform === 'win32') return /^[A-Za-z]:\\.+/.test(target)
  return false
}
