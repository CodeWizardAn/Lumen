/**
 * Study Material Ingestion & OCR endpoints for Wiser's Knowledge Base:
 * - POST /v1/study/ocr: Vision-LLM OCR & cleanup for handwritten notes, diagrams, and slide images.
 * - POST /v1/study/ingest-url: Extracts clean text or YouTube lecture transcripts from a webpage URL.
 */

export interface VisionEndpoint {
  url: string
  apiKey: string
  model: string
}

const MAX_EXTRACTED_CHARS = 80_000

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCharCode(Number(code)))
}

function stripHtmlToText(html: string): { title: string; text: string } {
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)
  const title = titleMatch?.[1] ? decodeHtmlEntities(titleMatch[1].replace(/\s+/g, ' ').trim()) : 'Webpage'
  const cleaned = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<\/(p|div|h1|h2|h3|h4|h5|h6|li|tr|blockquote|section|article)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
  const text = decodeHtmlEntities(cleaned)
    .replace(/[ \t]+/g, ' ')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, MAX_EXTRACTED_CHARS)
  return { title, text }
}

function isYouTubeUrl(url: URL): boolean {
  const host = url.hostname.toLowerCase()
  return host === 'youtu.be' || host.endsWith('youtube.com')
}

async function extractYouTubeTranscript(url: URL): Promise<{ title: string; text: string; sourceType: 'youtube' }> {
  const response = await fetch(url.toString(), {
    signal: AbortSignal.timeout(15_000),
    headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' }
  })
  if (!response.ok) throw new Error(`Could not fetch YouTube page (${response.status})`)
  const html = await response.text()
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)
  const rawTitle = titleMatch?.[1] ? decodeHtmlEntities(titleMatch[1].replace(/\s*-\s*YouTube\s*$/i, '').trim()) : 'YouTube Lecture'

  const tracksMatch = /"captionTracks":(\[[\s\S]*?\])/.exec(html)
  if (tracksMatch?.[1]) {
    try {
      const tracks = JSON.parse(tracksMatch[1]) as Array<{ baseUrl?: string; languageCode?: string }>
      const preferred = tracks.find((t) => t.languageCode?.startsWith('en')) ?? tracks[0]
      if (preferred?.baseUrl) {
        const capRes = await fetch(preferred.baseUrl, { signal: AbortSignal.timeout(12_000) })
        if (capRes.ok) {
          const xml = await capRes.text()
          const lines = [...xml.matchAll(/<text[^>]*>([\s\S]*?)<\/text>/g)]
            .map((m) => decodeHtmlEntities((m[1] ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()))
            .filter(Boolean)
          if (lines.length > 0) {
            return { title: rawTitle, text: lines.join(' ').slice(0, MAX_EXTRACTED_CHARS), sourceType: 'youtube' }
          }
        }
      }
    } catch {
      // Fall back to description below if caption JSON fails to parse
    }
  }

  const descMatch = /<meta[^>]+name="description"[^>]+content="([^"]*)"/i.exec(html)
  const description = descMatch?.[1] ? decodeHtmlEntities(descMatch[1]) : ''
  const fallbackText = description
    ? `${rawTitle}\n\n${description}\n\n(No auto-captions were available for this video.)`
    : `${rawTitle}\n\n(No captions or description could be extracted from this YouTube URL.)`
  return { title: rawTitle, text: fallbackText.slice(0, MAX_EXTRACTED_CHARS), sourceType: 'youtube' }
}

export async function handleStudyOcr(request: Request, endpoint: VisionEndpoint | null): Promise<Response> {
  if (!endpoint) {
    return Response.json({ error: 'Vision model is not configured on the server (set VISION_API_KEY).' }, { status: 503 })
  }
  const body = (await request.json().catch(() => null)) as {
    dataUrl?: unknown
    imageBase64?: unknown
    mediaType?: unknown
    fileName?: unknown
  } | null

  const fileName = typeof body?.fileName === 'string' && body.fileName.trim() ? body.fileName.trim() : 'Handwritten Notes'
  let imageUrl = typeof body?.dataUrl === 'string' && body.dataUrl.startsWith('data:') ? body.dataUrl : ''
  if (!imageUrl && typeof body?.imageBase64 === 'string' && body.imageBase64.trim()) {
    const mediaType =
      typeof body?.mediaType === 'string' && (body.mediaType.startsWith('image/') || body.mediaType === 'application/pdf')
        ? body.mediaType
        : 'image/png'
    imageUrl = `data:${mediaType};base64,${body.imageBase64.trim()}`
  }
  if (!imageUrl) {
    return Response.json({ error: 'Expected dataUrl or imageBase64' }, { status: 400 })
  }

  try {
    const response = await fetch(endpoint.url, {
      method: 'POST',
      signal: AbortSignal.timeout(45_000),
      headers: {
        authorization: `Bearer ${endpoint.apiKey}`,
        'content-type': 'application/json'
      },
      body: JSON.stringify({
        model: endpoint.model,
        messages: [
          {
            role: 'system',
            content:
              'You are a precise OCR & study-notes transcriber. Extract ALL handwritten text, printed text, code, math equations (format math as LaTeX $...$ or $$...$$), and diagram labels/arrows from the image. ' +
              'Clean up formatting into clear, well-structured Markdown headings and bullet points without inventing facts not present in the image.'
          },
          {
            role: 'user',
            content: [
              { type: 'text', text: `Transcribe and clean these study notes (${fileName}) into Markdown:` },
              { type: 'image_url', image_url: { url: imageUrl } }
            ]
          }
        ],
        max_tokens: 2400
      })
    })
    if (!response.ok) {
      const errText = await response.text().catch(() => '')
      return Response.json({ error: `OCR provider error (${response.status}): ${errText.slice(0, 180)}` }, { status: 502 })
    }
    const payload = (await response.json().catch(() => null)) as {
      choices?: Array<{ message?: { content?: string | Array<{ text?: string }> } }>
    } | null
    const rawContent = payload?.choices?.[0]?.message?.content
    const text =
      typeof rawContent === 'string'
        ? rawContent.trim()
        : Array.isArray(rawContent)
          ? rawContent.map((p) => (typeof p?.text === 'string' ? p.text : '')).join('\n').trim()
          : ''
    if (!text) {
      return Response.json({ error: 'No text could be extracted from this image.' }, { status: 422 })
    }
    const meta = await generateStudyHeadingAndHeadline(text, fileName.replace(/\.[^.]+$/, ''), endpoint)
    return Response.json({
      title: meta.heading,
      headline: meta.headline,
      text: text.slice(0, MAX_EXTRACTED_CHARS)
    })
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : 'OCR request failed' }, { status: 502 })
  }
}

async function generateStudyHeadingAndHeadline(
  text: string,
  fallbackTitle: string,
  endpoint: VisionEndpoint | null
): Promise<{ heading: string; headline: string }> {
  const cleanFallback = fallbackTitle.trim() || 'Study Notes'
  if (!endpoint) return { heading: cleanFallback, headline: '' }
  try {
    const response = await fetch(endpoint.url, {
      method: 'POST',
      signal: AbortSignal.timeout(8_000),
      headers: {
        authorization: `Bearer ${endpoint.apiKey}`,
        'content-type': 'application/json'
      },
      body: JSON.stringify({
        model: endpoint.model,
        messages: [
          {
            role: 'system',
            content:
              'Understand the study material and return ONLY valid JSON with two fields: ' +
              '{"heading":"3 to 7 word clear topic title","headline":"1 concise sentence (max 18 words) summarizing what this material covers"}. ' +
              'Never mention file types like PDF, OCR, image, or YouTube.'
          },
          {
            role: 'user',
            content: `Title hint: ${cleanFallback}\n\nExcerpt:\n${text.slice(0, 2500)}`
          }
        ],
        max_tokens: 120
      })
    })
    if (!response.ok) return { heading: cleanFallback, headline: '' }
    const data = (await response.json().catch(() => null)) as {
      choices?: Array<{ message?: { content?: string } }>
    } | null
    const raw = data?.choices?.[0]?.message?.content?.trim() ?? ''
    const jsonMatch = /\{[\s\S]*\}/.exec(raw)
    if (!jsonMatch) return { heading: cleanFallback, headline: '' }
    const parsed = JSON.parse(jsonMatch[0]) as { heading?: unknown; headline?: unknown }
    const heading = typeof parsed.heading === 'string' && parsed.heading.trim() ? parsed.heading.trim().slice(0, 100) : cleanFallback
    const headline = typeof parsed.headline === 'string' ? parsed.headline.trim().slice(0, 200) : ''
    return { heading, headline }
  } catch {
    return { heading: cleanFallback, headline: '' }
  }
}

export async function handleStudySummarize(request: Request, endpoint: VisionEndpoint | null): Promise<Response> {
  const body = (await request.json().catch(() => null)) as { text?: unknown; title?: unknown } | null
  const text = typeof body?.text === 'string' ? body.text.trim() : ''
  const title = typeof body?.title === 'string' ? body.title.trim() : 'Study Notes'
  if (!text) return Response.json({ heading: title, headline: '' })
  const meta = await generateStudyHeadingAndHeadline(text, title, endpoint)
  return Response.json(meta)
}

export async function handleStudyIngestUrl(request: Request): Promise<Response> {
  const body = (await request.json().catch(() => null)) as { url?: unknown } | null
  const rawUrl = typeof body?.url === 'string' ? body.url.trim() : ''
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    return Response.json({ error: 'Please enter a valid http:// or https:// URL.' }, { status: 400 })
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return Response.json({ error: 'Only http:// and https:// URLs are supported.' }, { status: 400 })
  }

  try {
    if (isYouTubeUrl(parsed)) {
      const result = await extractYouTubeTranscript(parsed)
      return Response.json({ ...result, url: parsed.toString() })
    }
    const response = await fetch(parsed.toString(), {
      signal: AbortSignal.timeout(15_000),
      headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' }
    })
    if (!response.ok) {
      return Response.json({ error: `Could not fetch page (${response.status}).` }, { status: 502 })
    }
    const contentType = (response.headers.get('content-type') ?? '').toLowerCase()
    if (contentType.includes('application/pdf')) {
      return Response.json(
        { error: 'Please save the PDF and upload it directly in Study Vault so Wiser can extract all pages.' },
        { status: 415 }
      )
    }
    const rawBody = await response.text()
    if (contentType.includes('text/plain') || contentType.includes('text/markdown')) {
      const title = parsed.pathname.split('/').filter(Boolean).pop() ?? parsed.hostname
      return Response.json({ title, text: rawBody.trim().slice(0, MAX_EXTRACTED_CHARS), sourceType: 'webpage', url: parsed.toString() })
    }
    const { title, text } = stripHtmlToText(rawBody)
    if (!text) {
      return Response.json({ error: 'No readable text could be extracted from that page.' }, { status: 422 })
    }
    return Response.json({ title, text, sourceType: 'webpage', url: parsed.toString() })
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : 'Failed to ingest URL' }, { status: 502 })
  }
}

const EMBED_MODELS = ['text-embedding-004', 'gemini-embedding-001'] as const

/**
 * Generates dense vector embeddings for Study Vault chunks and queries via an OpenAI-compatible
 * `/embeddings` endpoint. Returns `{ embeddings: null }` gracefully when unavailable so clients
 * can fall back to local BM25 ranking without errors.
 */
export async function handleStudyEmbed(
  request: Request,
  baseUrl: string | undefined,
  apiKey: string | undefined
): Promise<Response> {
  if (!baseUrl || !apiKey) {
    return Response.json({ embeddings: null }, { status: 200 })
  }
  const body = (await request.json().catch(() => null)) as { texts?: unknown } | null
  const rawTexts = Array.isArray(body?.texts) ? body.texts : []
  const texts = rawTexts
    .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
    .slice(0, 64)
    .map((t) => t.trim().slice(0, 2_000))
  if (texts.length === 0) {
    return Response.json({ embeddings: [] }, { status: 200 })
  }

  const embedUrl = `${baseUrl.replace(/\/+$/, '')}/embeddings`
  for (const model of EMBED_MODELS) {
    try {
      const response = await fetch(embedUrl, {
        method: 'POST',
        signal: AbortSignal.timeout(8_000),
        headers: {
          authorization: `Bearer ${apiKey}`,
          'content-type': 'application/json'
        },
        body: JSON.stringify({ model, input: texts })
      })
      if (response.status === 404) continue
      if (!response.ok) return Response.json({ embeddings: null }, { status: 200 })
      const payload = (await response.json().catch(() => null)) as {
        data?: Array<{ index?: number; embedding?: unknown }>
      } | null
      const items = Array.isArray(payload?.data) ? payload.data : []
      if (items.length !== texts.length) return Response.json({ embeddings: null }, { status: 200 })
      const ordered = [...items].sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
      const vectors = ordered.map((item) =>
        Array.isArray(item.embedding) ? item.embedding.filter((n): n is number => typeof n === 'number') : []
      )
      if (vectors.some((v) => v.length === 0)) return Response.json({ embeddings: null }, { status: 200 })
      return Response.json({ embeddings: vectors, model }, { status: 200 })
    } catch {
      return Response.json({ embeddings: null }, { status: 200 })
    }
  }
  return Response.json({ embeddings: null }, { status: 200 })
}


