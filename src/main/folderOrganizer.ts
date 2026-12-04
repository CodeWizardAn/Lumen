import { randomUUID } from 'node:crypto'
import { access, mkdir, readdir, readFile, rename, rmdir, stat, writeFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { app } from 'electron'

/**
 * Tidies one of the user's own folders into subfolders by kind of file, in two
 * steps: a plan the user sees on a card (nothing moves), then the moves when
 * they press Apply. It only moves, never deletes or overwrites; leaves
 * subfolders, hidden files, files it doesn't recognise and downloads still in
 * progress where they are; and logs every move so Undo can put it all back,
 * even after Wiser restarts.
 */

export type OrganizableFolder = 'downloads' | 'desktop' | 'documents'

export interface FolderGroup {
  /** The subfolder the files go into, e.g. "Images". */
  name: string
  count: number
  /** A few of the file names, for the card. */
  examples: string[]
}

export interface FolderPlan {
  id: string
  folderLabel: string
  groups: FolderGroup[]
  fileCount: number
}

interface PlannedMove {
  fileName: string
  group: string
}

interface AppliedMove {
  from: string
  to: string
}

interface UndoRecord {
  planId: string
  moves: AppliedMove[]
  createdFolders: string[]
}

const FOLDER_LABELS: Record<OrganizableFolder, string> = { downloads: 'Downloads', desktop: 'Desktop', documents: 'Documents' }
/** Kinds of file and their folders, checked in order (screenshots before other images). */
const GROUPS: Array<{ name: string; extensions: string[]; namePattern?: RegExp }> = [
  { name: 'Screenshots', extensions: ['png', 'jpg', 'jpeg', 'heic', 'webp'], namePattern: /^(screen ?shot|screenshot|cleanshot|screen recording)/i },
  { name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'heic', 'heif', 'svg', 'bmp', 'tif', 'tiff', 'ico', 'avif', 'raw', 'psd'] },
  { name: 'Videos', extensions: ['mp4', 'mov', 'm4v', 'avi', 'mkv', 'webm'] },
  { name: 'Audio', extensions: ['mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'aiff'] },
  { name: 'PDFs', extensions: ['pdf'] },
  { name: 'Documents', extensions: ['doc', 'docx', 'txt', 'rtf', 'md', 'pages', 'odt', 'epub'] },
  { name: 'Spreadsheets', extensions: ['xls', 'xlsx', 'csv', 'tsv', 'numbers', 'ods'] },
  { name: 'Presentations', extensions: ['ppt', 'pptx', 'key', 'odp'] },
  { name: 'Installers', extensions: ['dmg', 'pkg', 'mpkg', 'exe', 'msi', 'appimage', 'deb'] },
  { name: 'Archives', extensions: ['zip', 'rar', '7z', 'tar', 'gz', 'tgz', 'bz2', 'xz'] },
  { name: 'Code', extensions: ['js', 'ts', 'tsx', 'jsx', 'py', 'ipynb', 'java', 'c', 'cpp', 'h', 'go', 'rs', 'rb', 'php', 'swift', 'kt', 'sql', 'sh', 'json', 'yml', 'yaml', 'xml', 'html', 'css'] },
  { name: 'Fonts', extensions: ['ttf', 'otf', 'woff', 'woff2'] }
]
/** Partial downloads: moving one would break the download. */
const IN_PROGRESS_EXTENSIONS = new Set(['crdownload', 'part', 'partial', 'download', 'tmp', 'opdownload'])
/** Anything changed this recently may still be being written. */
const RECENTLY_CHANGED_MS = 60_000
/** A folder with more loose files than this is planned in part; the rest wait for the next tidy. */
const MAX_FILES_PER_PLAN = 2000
const EXAMPLES_PER_GROUP = 3

export class FolderOrganizer {
  private readonly plans = new Map<string, { folderPath: string; moves: PlannedMove[] }>()
  /** What each plan's card showed, to redraw it after Apply or Undo. */
  private readonly summaries = new Map<string, FolderPlan>()
  private readonly undoLogPath = join(app.getPath('userData'), 'organize-undo.json')

  constructor(private readonly log: (message: string) => void) {}

  /** What tidying the folder would do. Nothing is moved. */
  async plan(folder: OrganizableFolder): Promise<FolderPlan> {
    const folderPath = app.getPath(folder)
    const entries = await readdir(folderPath, { withFileTypes: true })
    const now = Date.now()
    const moves: PlannedMove[] = []
    for (const entry of entries) {
      if (moves.length >= MAX_FILES_PER_PLAN) break
      // Files only: subfolders (and apps, which are folders) stay as they are.
      if (!entry.isFile() || entry.name.startsWith('.')) continue
      const extension = extname(entry.name).slice(1).toLowerCase()
      if (IN_PROGRESS_EXTENSIONS.has(extension)) continue
      const group = GROUPS.find((candidate) => candidate.extensions.includes(extension) && (!candidate.namePattern || candidate.namePattern.test(entry.name)))
      if (!group) continue
      const { mtimeMs } = await stat(join(folderPath, entry.name))
      if (now - mtimeMs < RECENTLY_CHANGED_MS) continue
      moves.push({ fileName: entry.name, group: group.name })
    }

    const id = randomUUID()
    this.plans.set(id, { folderPath, moves })
    const groups = GROUPS.map(({ name }) => {
      const groupMoves = moves.filter((move) => move.group === name)
      return { name, count: groupMoves.length, examples: groupMoves.slice(0, EXAMPLES_PER_GROUP).map((move) => move.fileName) }
    })
      .filter((group) => group.count > 0)
      .sort((first, second) => second.count - first.count)
    // Counts only: file names stay out of the log.
    this.log(`organize: planned ${moves.length} files in ${folder} into ${groups.length} folders`)
    const summary = { id, folderLabel: FOLDER_LABELS[folder], groups, fileCount: moves.length }
    this.summaries.set(id, summary)
    return summary
  }

  summary(planId: string): FolderPlan | undefined {
    return this.summaries.get(planId)
  }

  /** Does a plan's moves. Files that changed since the plan (gone, or a name now taken) are left alone. */
  async apply(planId: string): Promise<{ moved: number; skipped: number }> {
    const plan = this.plans.get(planId)
    if (!plan) throw new Error('that plan is gone (Wiser restarted); ask again')
    this.plans.delete(planId)
    const record: UndoRecord = { planId, moves: [], createdFolders: [] }
    let skipped = 0
    for (const move of plan.moves) {
      const from = join(plan.folderPath, move.fileName)
      const groupFolder = join(plan.folderPath, move.group)
      try {
        if (!(await exists(groupFolder))) {
          await mkdir(groupFolder)
          record.createdFolders.push(groupFolder)
        }
        const to = await freePath(groupFolder, move.fileName)
        await rename(from, to)
        record.moves.push({ from, to })
      } catch {
        skipped += 1
      }
    }
    await writeFile(this.undoLogPath, JSON.stringify(record))
    this.log(`organize: moved ${record.moves.length} files, skipped ${skipped}`)
    return { moved: record.moves.length, skipped }
  }

  /** Puts the last tidy back: each file to where it was, unless something new is there now. */
  async undo(planId: string): Promise<{ restored: number }> {
    const record = JSON.parse(await readFile(this.undoLogPath, 'utf8')) as UndoRecord
    if (record.planId !== planId) throw new Error('only the most recent tidy can be undone')
    let restored = 0
    for (const move of [...record.moves].reverse()) {
      if (!(await exists(move.to)) || (await exists(move.from))) continue
      await rename(move.to, move.from).then(
        () => (restored += 1),
        () => undefined
      )
    }
    // Folders Wiser made, only if they're empty again (rmdir refuses otherwise).
    for (const folder of record.createdFolders) await rmdir(folder).catch(() => undefined)
    await writeFile(this.undoLogPath, JSON.stringify({ planId: '', moves: [], createdFolders: [] }))
    this.log(`organize: undid ${restored} moves`)
    return { restored }
  }
}

async function exists(path: string): Promise<boolean> {
  return access(path).then(
    () => true,
    () => false
  )
}

/** "report.pdf", then "report (2).pdf": a file already in the folder is never overwritten. */
async function freePath(folder: string, fileName: string): Promise<string> {
  const extension = extname(fileName)
  const stem = fileName.slice(0, fileName.length - extension.length)
  for (let copyNumber = 1; copyNumber < 1000; copyNumber += 1) {
    const candidate = join(folder, copyNumber === 1 ? fileName : `${stem} (${copyNumber})${extension}`)
    if (!(await exists(candidate))) return candidate
  }
  throw new Error('no free name')
}
