import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { inflateRawSync, inflateSync } from 'node:zlib'

export type StudySourceType = 'pdf' | 'slides' | 'notes' | 'handwritten' | 'webpage' | 'youtube'

export interface StudyMaterial {
  id: string
  title: string
  headline?: string
  sourceType: StudySourceType
  sourceUrl?: string
  text: string
  chunks: string[]
  createdAt: number
}

export interface StudyChunkMatch {
  materialId: string
  materialTitle: string
  sourceType: StudySourceType
  sourceUrl?: string
  snippet: string
  score: number
}

const MAX_MATERIALS = 120
const MAX_TEXT_LENGTH = 100_000
const CHUNK_SIZE = 750
const CHUNK_OVERLAP = 100

const STOP_WORDS = new Set([
  'a', 'an', 'the', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
  'in', 'on', 'at', 'to', 'for', 'of', 'with', 'by', 'from', 'as',
  'and', 'or', 'but', 'not', 'what', 'how', 'why', 'when', 'where',
  'which', 'who', 'this', 'that', 'these', 'those', 'can', 'could',
  'should', 'would', 'do', 'does', 'did', 'me', 'my', 'i', 'you', 'it'
])

export function chunkStudyText(raw: string): string[] {
  const clean = raw.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
  if (!clean) return []
  const chunks: string[] = []
  let start = 0
  while (start < clean.length) {
    let end = Math.min(clean.length, start + CHUNK_SIZE)
    if (end < clean.length) {
      const paraBreak = clean.lastIndexOf('\n\n', end)
      const lineBreak = clean.lastIndexOf('\n', end)
      const spaceBreak = clean.lastIndexOf(' ', end)
      if (paraBreak > start + 250) end = paraBreak
      else if (lineBreak > start + 250) end = lineBreak
      else if (spaceBreak > start + 250) end = spaceBreak
    }
    const piece = clean.slice(start, end).trim()
    if (piece) chunks.push(piece)
    if (end >= clean.length) break
    start = Math.max(end - CHUNK_OVERLAP, start + 1)
  }
  return chunks
}

/**
 * Pure-Node PPTX text extractor: reads PKZIP local file headers for `ppt/slides/slide*.xml`
 * and extracts `<a:t>` text runs in slide order.
 */
export function extractPptxText(buffer: Buffer): string {
  const slides: Array<{ num: number; text: string }> = []
  let offset = 0
  while (offset + 30 <= buffer.length) {
    if (buffer.readUInt32LE(offset) !== 0x04034b50) break
    const method = buffer.readUInt16LE(offset + 8)
    const compressedSize = buffer.readUInt32LE(offset + 18)
    const nameLen = buffer.readUInt16LE(offset + 26)
    const extraLen = buffer.readUInt16LE(offset + 28)
    const nameStart = offset + 30
    const dataStart = nameStart + nameLen + extraLen
    const fileName = buffer.subarray(nameStart, nameStart + nameLen).toString('utf8')
    const dataEnd = dataStart + compressedSize
    if (dataEnd > buffer.length) break

    const slideMatch = /^ppt\/slides\/slide(\d+)\.xml$/i.exec(fileName)
    if (slideMatch?.[1]) {
      const compressed = buffer.subarray(dataStart, dataEnd)
      let xml = ''
      try {
        xml = (method === 8 ? inflateRawSync(compressed) : compressed).toString('utf8')
      } catch {
        xml = ''
      }
      if (xml) {
        const runs = [...xml.matchAll(/<a:t[^>]*>([\s\S]*?)<\/a:t>/g)]
          .map((m) =>
            (m[1] ?? '')
              .replace(/&amp;/g, '&')
              .replace(/&lt;/g, '<')
              .replace(/&gt;/g, '>')
              .replace(/&quot;/g, '"')
              .replace(/&apos;/g, "'")
              .trim()
          )
          .filter(Boolean)
        if (runs.length > 0) {
          slides.push({ num: Number(slideMatch[1]), text: runs.join(' ') })
        }
      }
    }
    offset = dataEnd
  }
  slides.sort((a, b) => a.num - b.num)
  return slides.map((s) => `## Slide ${s.num}\n${s.text}`).join('\n\n')
}

/**
 * Pure-Node PDF text extractor: decompresses FlateDecode streams and extracts
 * literal strings from PDF `Tj` / `TJ` text operators.
 */
export function extractPdfText(buffer: Buffer): string {
  const raw = buffer.toString('latin1')
  const pieces: string[] = []
  const streamPattern = /stream\r?\n([\s\S]*?)\r?\nendstream/g

  const collectTextOps = (content: string): void => {
    const textPattern = /\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*(?:Tj|')|\[([\s\S]*?)\]\s*TJ/g
    for (const match of content.matchAll(textPattern)) {
      if (match[1] !== undefined) {
        const cleaned = unescapePdfLiteral(match[1])
        if (cleaned) pieces.push(cleaned)
      } else if (match[2] !== undefined) {
        const inner: string[] = []
        for (const lit of match[2].matchAll(/\(([^()\\]*(?:\\.[^()\\]*)*)\)/g)) {
          const cleaned = unescapePdfLiteral(lit[1] ?? '')
          if (cleaned) inner.push(cleaned)
        }
        if (inner.length > 0) pieces.push(inner.join(''))
      }
    }
  }

  for (const match of raw.matchAll(streamPattern)) {
    const startOffset = (match.index ?? 0) + match[0].indexOf(match[1] ?? '')
    const streamBytes = buffer.subarray(startOffset, startOffset + (match[1]?.length ?? 0))
    let decoded = ''
    try {
      decoded = inflateSync(streamBytes).toString('latin1')
    } catch {
      decoded = match[1] ?? ''
    }
    if (decoded.includes('BT') || decoded.includes('Tj') || decoded.includes('TJ')) {
      collectTextOps(decoded)
    }
  }

  return pieces
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Detect PDFs with custom/shifted font encodings (e.g. Identity-H glyph IDs like `&+$37(5`). */
export function looksGarbledPdfText(text: string): boolean {
  const sample = text.slice(0, 1500).trim()
  if (sample.length < 40) return true
  const nonSpace = sample.replace(/\s+/g, '')
  if (nonSpace.length === 0) return true
  const weirdSymbols = (nonSpace.match(/[&$;+<>=@#%^*~`|\\]/g) ?? []).length
  const lowercase = (nonSpace.match(/[a-z]/g) ?? []).length
  // Normal prose has plenty of lowercase letters and very few inline symbols.
  return weirdSymbols / nonSpace.length > 0.06 || lowercase / nonSpace.length < 0.25
}

function unescapePdfLiteral(input: string): string {
  return input
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, ' ')
    .replace(/\\t/g, ' ')
    .replace(/\\\(/g, '(')
    .replace(/\\\)/g, ')')
    .replace(/\\\\/g, '\\')
    .replace(/[^\x20-\x7E\n]/g, ' ')
    .trim()
}

export class KnowledgeBaseStore {
  private materials: StudyMaterial[]
  private listeners = new Set<() => void>()

  constructor(private readonly filePath: string) {
    this.materials = this.read()
  }

  list(): StudyMaterial[] {
    return [...this.materials].sort((a, b) => b.createdAt - a.createdAt)
  }

  count(): number {
    return this.materials.length
  }

  add(params: {
    title: string
    headline?: string
    sourceType: StudySourceType
    text: string
    sourceUrl?: string
  }): StudyMaterial | null {
    const cleanText = params.text.trim().slice(0, MAX_TEXT_LENGTH)
    if (!cleanText) return null
    const cleanTitle = deriveStudyHeading(cleanText, params.title).slice(0, 120) || 'Untitled Material'
    const cleanHeadline = (params.headline?.trim() || cleanStudyPreview(cleanText)).slice(0, 220)
    const chunks = chunkStudyText(cleanText)
    const material: StudyMaterial = {
      id: randomUUID(),
      title: cleanTitle,
      ...(cleanHeadline ? { headline: cleanHeadline } : {}),
      sourceType: params.sourceType,
      ...(params.sourceUrl ? { sourceUrl: params.sourceUrl } : {}),
      text: cleanText,
      chunks,
      createdAt: Date.now()
    }
    this.materials.unshift(material)
    if (this.materials.length > MAX_MATERIALS) {
      this.materials = this.materials.slice(0, MAX_MATERIALS)
    }
    this.write()
    this.notify()
    return material
  }

  remove(id: string): boolean {
    const idx = this.materials.findIndex((m) => m.id === id)
    if (idx === -1) return false
    this.materials.splice(idx, 1)
    this.write()
    this.notify()
    return true
  }

  /** Retrieve top matching chunks from uploaded materials for RAG grounding. */
  search(query: string, limit = 4): StudyChunkMatch[] {
    const terms = query
      .toLowerCase()
      .split(/[^a-z0-9_+#]+/)
      .filter((t) => t.length >= 2 && !STOP_WORDS.has(t))
    if (terms.length === 0) {
      const newest = this.list()[0]
      if (!newest || newest.chunks.length === 0) return []
      return [
        {
          materialId: newest.id,
          materialTitle: newest.title,
          sourceType: newest.sourceType,
          sourceUrl: newest.sourceUrl,
          snippet: newest.chunks[0]!,
          score: 0.5
        }
      ]
    }

    const matches: StudyChunkMatch[] = []
    for (const material of this.materials) {
      const titleLower = material.title.toLowerCase()
      const titleBonus = terms.reduce((acc, term) => acc + (titleLower.includes(term) ? 1.5 : 0), 0)
      for (const chunk of material.chunks) {
        const lower = chunk.toLowerCase()
        let score = titleBonus
        for (const term of terms) {
          if (lower.includes(term)) score += 2
        }
        if (score > 0) {
          matches.push({
            materialId: material.id,
            materialTitle: material.title,
            sourceType: material.sourceType,
            sourceUrl: material.sourceUrl,
            snippet: chunk,
            score
          })
        }
      }
    }

    return matches.sort((a, b) => b.score - a.score).slice(0, limit)
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private notify(): void {
    this.listeners.forEach((l) => l())
  }

  private read(): StudyMaterial[] {
    try {
      if (!existsSync(this.filePath)) return []
      const parsed = JSON.parse(readFileSync(this.filePath, 'utf8'))
      return Array.isArray(parsed) ? (parsed as StudyMaterial[]) : []
    } catch {
      return []
    }
  }

  private write(): void {
    mkdirSync(dirname(this.filePath), { recursive: true })
    writeFileSync(this.filePath, JSON.stringify(this.materials, null, 2))
  }
}

/** Strip Markdown noise and OCR boilerplate into a clean 1-line headline. */
export function cleanStudyPreview(raw: string): string {
  const withoutBoilerplate = raw
    .replace(/^here is (?:the )?(?:transcription|extracted text)[^:\n]*:\s*/i, '')
    .replace(/\|[\s:-]+\|/g, ' ')
    .replace(/\|/g, ' ')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
  return withoutBoilerplate.slice(0, 180)
}

/** Replace generic camera/WhatsApp filenames with the first meaningful heading in the content. */
export function deriveStudyHeading(raw: string, fallbackTitle: string): string {
  const trimmed = fallbackTitle.trim()
  const isGenericName = /^(whatsapp image|img[-_ ]?\d|screenshot|scan|photo|image|document)/i.test(trimmed)
  if (!isGenericName && trimmed) return trimmed
  const headingMatch = /^#{1,3}\s+([^\n]+)/m.exec(
    raw.replace(/^here is (?:the )?(?:transcription|extracted text)[^:\n]*:\s*/i, '')
  )
  if (headingMatch?.[1]) {
    const clean = headingMatch[1].replace(/[*`]/g, '').trim()
    if (clean.length >= 3) return clean
  }
  const firstSentence = cleanStudyPreview(raw).split(/[.!?]\s+/)[0]?.trim()
  return firstSentence && firstSentence.length >= 3 ? firstSentence.slice(0, 90) : trimmed || 'Study Notes'
}

