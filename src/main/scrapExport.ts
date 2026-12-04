import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { dialog, shell, type BrowserWindow } from 'electron'
import { SCRAP_CATEGORY_META, type ScrapItem } from '../shared/scraps'
import type { ScrapStore } from './scrapStore'

/**
 * Everything they saved, out of Wiser: a folder with scraps.md (to read, or open in Obsidian or Notes),
 * scraps.json (for any other tool) and media/ (the pictures and recordings). Their scrapbook is never stuck here.
 */
export async function exportScraps(store: ScrapStore, parent: BrowserWindow | null, now = new Date()): Promise<string | null> {
  const options = { title: 'Export your scrapbook', buttonLabel: 'Export here', properties: ['openDirectory', 'createDirectory'] as Array<'openDirectory' | 'createDirectory'> }
  const picked = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options)
  const where = picked.filePaths[0]
  if (picked.canceled || !where) return null

  const stamp = now.toISOString().slice(0, 10)
  let folder = join(where, `Wiser scraps ${stamp}`)
  for (let copy = 2; existsSync(folder); copy += 1) folder = join(where, `Wiser scraps ${stamp} (${copy})`)
  const media = join(folder, 'media')
  mkdirSync(media, { recursive: true })

  const scraps = store.list(false)
  for (const scrap of scraps) {
    for (const file of store.filesOf(scrap.id)) {
      try {
        copyFileSync(file, join(media, basename(file)))
      } catch {
        // A missing picture or recording doesn't stop the rest.
      }
    }
  }
  writeFileSync(join(folder, 'scraps.json'), JSON.stringify({ exportedAt: now.toISOString(), scraps }, null, 2))
  writeFileSync(join(folder, 'scraps.md'), scrapsAsMarkdown(scraps, now))
  shell.showItemInFolder(join(folder, 'scraps.md'))
  return basename(folder)
}

/** Newest first, one section each: what it is, where it came from, their words, Wiser's take, and its picture and recording. */
export function scrapsAsMarkdown(scraps: readonly ScrapItem[], now: Date): string {
  const lines = [`# Wiser scrapbook`, '', `${scraps.length} saved, exported ${now.toISOString().slice(0, 10)}.`, '']
  for (const scrap of scraps) {
    const when = new Date(scrap.at).toISOString().slice(0, 16).replace('T', ' ')
    const from = [scrap.sourceApp, scrap.url].filter(Boolean).join(' · ')
    lines.push(`## ${scrap.title}`, '', `${SCRAP_CATEGORY_META[scrap.category].singular} · ${when}${from ? ` · ${from}` : ''}`, '')
    if (scrap.said && scrap.said !== scrap.note) lines.push(...scrap.said.split('\n').map((line) => `> ${line}`), '')
    lines.push(scrap.note, '')
    if (scrap.imageFile) lines.push(`![${scrap.title}](media/${encodeURIComponent(scrap.imageFile)})`, '')
    if (scrap.audioFile) lines.push(`[Your voice (${Math.round((scrap.audioMs ?? 0) / 1000)} s)](media/${encodeURIComponent(scrap.audioFile)})`, '')
  }
  return lines.join('\n')
}
