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
  /** Optional embedding vectors aligned 1:1 with `chunks` for hybrid semantic RAG. */
  chunkEmbeddings?: number[][]
  createdAt: number
}

export interface StudySearchOptions {
  /** Boost chunks from a material actively referenced in the current thread. */
  activeMaterialTitle?: string
  /** Earlier conversation text used to detect active materials on follow-up questions. */
  conversationContext?: string
  /** Optional query embedding vector for hybrid semantic + BM25 retrieval. */
  queryEmbedding?: number[] | null
  /** Maximum chunks to take from any single material when multiple materials match. */
  maxPerMaterial?: number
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
  'should', 'would', 'do', 'does', 'did', 'me', 'my', 'i', 'you', 'it',
  'explain', 'tell', 'give', 'about', 'using', 'please', 'help', 'understand'
])

function stemToken(token: string): string {
  if (token.length <= 4) return token
  if (token.endsWith('ies') && token.length > 5) return `${token.slice(0, -3)}y`
  if (token.endsWith('ing') && token.length > 6) return token.slice(0, -3)
  if (token.endsWith('ed') && token.length > 5) return token.slice(0, -2)
  if (token.endsWith('es') && token.length > 5) return token.slice(0, -2)
  if (token.endsWith('s') && !token.endsWith('ss')) return token.slice(0, -1)
  return token
}

export function tokenizeStudyText(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9_+#]+/)
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t))
    .map(stemToken)
}

export function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0
  let dot = 0
  let normA = 0
  let normB = 0
  for (let i = 0; i < a.length; i++) {
    const va = a[i]!
    const vb = b[i]!
    dot += va * vb
    normA += va * va
    normB += vb * vb
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB)
  return denom > 0 ? dot / denom : 0
}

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

  setChunkEmbeddings(id: string, embeddings: number[][]): void {
    const material = this.materials.find((m) => m.id === id)
    if (!material || embeddings.length !== material.chunks.length) return
    material.chunkEmbeddings = embeddings
    this.write()
  }

  /** Retrieve top matching chunks using hybrid BM25 + optional semantic vector similarity. */
  search(query: string, limit = 4, options?: StudySearchOptions): StudyChunkMatch[] {
    if (this.materials.length === 0) return []
    const terms = tokenizeStudyText(query)
    const rawPhrase = query
      .toLowerCase()
      .replace(/[^a-z0-9_+#\s]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()

    const activeTitleLower = options?.activeMaterialTitle?.toLowerCase().trim() || ''
    const convLower = options?.conversationContext?.toLowerCase() || ''
    const isMaterialPinned = (m: StudyMaterial): boolean => {
      const titleLower = m.title.toLowerCase()
      if (activeTitleLower && (titleLower.includes(activeTitleLower) || activeTitleLower.includes(titleLower))) return true
      if (convLower && titleLower.length >= 4 && convLower.includes(titleLower)) return true
      return false
    }

    if (terms.length === 0 && !options?.queryEmbedding) {
      const pinned = this.materials.find(isMaterialPinned) ?? this.list()[0]
      if (!pinned || pinned.chunks.length === 0) return []
      return pinned.chunks.slice(0, Math.min(2, limit)).map((snippet, idx) => ({
        materialId: pinned.id,
        materialTitle: pinned.title,
        sourceType: pinned.sourceType,
        sourceUrl: pinned.sourceUrl,
        snippet,
        score: 0.6 - idx * 0.05
      }))
    }

    // Flatten chunks and build corpus DF / avgdl for BM25
    const docs: Array<{ material: StudyMaterial; chunkIndex: number; chunk: string; tokens: string[]; tf: Map<string, number> }> = []
    const df = new Map<string, number>()
    let totalTokens = 0

    for (const material of this.materials) {
      for (let chunkIndex = 0; chunkIndex < material.chunks.length; chunkIndex++) {
        const chunk = material.chunks[chunkIndex]!
        const tokens = tokenizeStudyText(chunk)
        totalTokens += tokens.length
        const tf = new Map<string, number>()
        const seen = new Set<string>()
        for (const tok of tokens) {
          tf.set(tok, (tf.get(tok) ?? 0) + 1)
          if (!seen.has(tok)) {
            seen.add(tok)
            df.set(tok, (df.get(tok) ?? 0) + 1)
          }
        }
        docs.push({ material, chunkIndex, chunk, tokens, tf })
      }
    }

    if (docs.length === 0) return []
    const N = docs.length
    const avgdl = totalTokens / N || 1
    const k1 = 1.5
    const b = 0.75
    const uniqueQueryTerms = [...new Set(terms)]

    interface ScoredDoc {
      material: StudyMaterial
      chunk: string
      bm25: number
      semantic: number
      pinned: boolean
      score: number
    }

    const scored: ScoredDoc[] = []
    let maxBm25 = 0

    for (const doc of docs) {
      let bm25 = 0
      const dl = doc.tokens.length || 1
      for (const qTerm of uniqueQueryTerms) {
        const freq = doc.tf.get(qTerm) ?? 0
        if (freq === 0) continue
        const docFreq = df.get(qTerm) ?? 0
        const idf = Math.log((N - docFreq + 0.5) / (docFreq + 0.5) + 1)
        const tfNorm = (freq * (k1 + 1)) / (freq + k1 * (1 - b + b * (dl / avgdl)))
        bm25 += idf * tfNorm
      }

      // Exact phrase & title/headline boosts
      const chunkLower = doc.chunk.toLowerCase()
      if (uniqueQueryTerms.length >= 2 && rawPhrase.length >= 5 && chunkLower.includes(rawPhrase)) {
        bm25 += 2.5
      }
      const titleTokens = new Set(tokenizeStudyText(`${doc.material.title} ${doc.material.headline ?? ''}`))
      const titleHits = uniqueQueryTerms.filter((t) => titleTokens.has(t)).length
      if (titleHits > 0 && uniqueQueryTerms.length > 0) {
        bm25 += 1.2 * (titleHits / uniqueQueryTerms.length)
      }

      if (bm25 > maxBm25) maxBm25 = bm25

      const chunkVec = doc.material.chunkEmbeddings?.[doc.chunkIndex]
      const semantic = options?.queryEmbedding && chunkVec ? cosineSimilarity(options.queryEmbedding, chunkVec) : 0
      const pinned = isMaterialPinned(doc.material)

      if (bm25 > 0 || semantic >= 0.42 || pinned) {
        scored.push({ material: doc.material, chunk: doc.chunk, bm25, semantic, pinned, score: 0 })
      }
    }

    const hasSemantic = Boolean(options?.queryEmbedding)
    for (const item of scored) {
      const normBm25 = maxBm25 > 0 ? item.bm25 / maxBm25 : 0
      const base = hasSemantic ? 0.55 * Math.max(0, item.semantic) + 0.45 * normBm25 : normBm25
      item.score = base + (item.pinned ? 0.25 : 0)
    }

    scored.sort((a, b) => b.score - a.score)

    // Apply per-material diversity cap when multiple materials are relevant
    const distinctMaterials = new Set(scored.map((s) => s.material.id)).size
    const maxPerMaterial = options?.maxPerMaterial ?? (distinctMaterials > 1 ? Math.max(2, Math.ceil(limit / 2)) : limit)
    const perMaterialCount = new Map<string, number>()
    const results: StudyChunkMatch[] = []

    for (const item of scored) {
      if (results.length >= limit) break
      const count = perMaterialCount.get(item.material.id) ?? 0
      if (count >= maxPerMaterial) continue
      perMaterialCount.set(item.material.id, count + 1)
      results.push({
        materialId: item.material.id,
        materialTitle: item.material.title,
        sourceType: item.material.sourceType,
        sourceUrl: item.material.sourceUrl,
        snippet: item.chunk,
        score: Number(item.score.toFixed(4))
      })
    }

    return results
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
    .replace(/(^|\s)#{1,6}\s+/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
  return withoutBoilerplate.slice(0, 180)
}

/** Replace generic camera/WhatsApp filenames with the first meaningful heading in the content. */
export function deriveStudyHeading(raw: string, fallbackTitle: string): string {
  const trimmed = fallbackTitle.replace(/_/g, ' ').replace(/\s+/g, ' ').trim()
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

