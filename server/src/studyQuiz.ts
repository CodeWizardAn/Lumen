import type { VisionEndpoint } from './studyIngest'

export type QuizDifficulty = 'easy' | 'medium' | 'hard'

export interface GeneratedQuizQuestion {
  id: string
  difficulty: QuizDifficulty
  kind: 'mcq' | 'short'
  prompt: string
  options?: string[]
  correctAnswer: string
  explanation: string
  concept: string
  prerequisite?: string
}

function extractJsonObject(raw: string): Record<string, unknown> | null {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim()
  try {
    const parsed = JSON.parse(cleaned) as unknown
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null
  } catch {
    const start = cleaned.indexOf('{')
    const end = cleaned.lastIndexOf('}')
    if (start >= 0 && end > start) {
      try {
        const parsed = JSON.parse(cleaned.slice(start, end + 1)) as unknown
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null
      } catch {
        return null
      }
    }
    return null
  }
}

function normalizeDifficulty(value: unknown): QuizDifficulty {
  if (value === 'easy' || value === 'medium' || value === 'hard') return value
  return 'medium'
}

/** Covers start, middle, and end of long PDFs so quizzes never ignore later pages. */
function sampleMaterialForQuiz(raw: string, maxChars = 36_000): string {
  const trimmed = raw.trim()
  if (trimmed.length <= maxChars) return trimmed
  const sliceLen = Math.floor(maxChars / 3)
  const midStart = Math.max(sliceLen, Math.floor((trimmed.length - sliceLen) / 2))
  const endStart = Math.max(midStart + sliceLen, trimmed.length - sliceLen)
  return [
    trimmed.slice(0, sliceLen),
    '\n\n[...middle section of document...]\n\n',
    trimmed.slice(midStart, midStart + sliceLen),
    '\n\n[...final section of document...]\n\n',
    trimmed.slice(endStart)
  ].join('')
}

export async function handleStudyQuiz(request: Request, endpoint: VisionEndpoint | null): Promise<Response> {
  if (!endpoint) {
    return Response.json({ error: 'Quiz generator model is not configured on the server.' }, { status: 503 })
  }
  const body = (await request.json().catch(() => null)) as {
    title?: unknown
    text?: unknown
    weakConcepts?: unknown
  } | null
  const title = typeof body?.title === 'string' && body.title.trim() ? body.title.trim() : 'Study Material'
  const text = typeof body?.text === 'string' ? sampleMaterialForQuiz(body.text) : ''
  const weakConcepts = Array.isArray(body?.weakConcepts)
    ? body.weakConcepts.filter((c): c is string => typeof c === 'string' && c.trim().length > 0).slice(0, 6)
    : []

  if (!text) {
    return Response.json({ error: 'Study material has no readable text to quiz on.' }, { status: 400 })
  }

  const prompt = [
    `Create a comprehensive adaptive quiz strictly based on the ENTIRE uploaded study material ("${title}").`,
    weakConcepts.length ? `The student previously struggled with: ${weakConcepts.join(', ')}. Prioritize checking these if present in the material.` : '',
    'Requirements:',
    '- Cover ALL major topics, sections, and distinct questions across the entire document (beginning, middle, and end — do NOT stop after the first section).',
    '- Generate 8 to 10 questions (or up to 12 if the PDF has many distinct topics/questions), balanced across "easy", "medium", and "hard".',
    '- Include mostly MCQs (kind: "mcq" with 4 distinct options) and 1-2 short-answer questions (kind: "short" with concise 1-sentence model answer).',
    '- Tag every question with its exact "concept" tested and an underlying "prerequisite" concept.',
    '- Return ONLY valid JSON in this exact shape:',
    '{"questions":[{"id":"q1","difficulty":"easy","kind":"mcq","prompt":"...","options":["A","B","C","D"],"correctAnswer":"A","explanation":"...","concept":"...","prerequisite":"..."}]}',
    '',
    'Study material content:',
    text
  ]
    .filter(Boolean)
    .join('\n')

  try {
    const response = await fetch(endpoint.url, {
      method: 'POST',
      signal: AbortSignal.timeout(40_000),
      headers: {
        authorization: `Bearer ${endpoint.apiKey}`,
        'content-type': 'application/json'
      },
      body: JSON.stringify({
        model: endpoint.model,
        temperature: 0.3,
        max_tokens: 3400,
        messages: [{ role: 'user', content: prompt }]
      })
    })
    if (!response.ok) {
      return Response.json({ error: `Quiz generation failed (${response.status}).` }, { status: 502 })
    }
    const payload = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> }
    const rawContent = payload.choices?.[0]?.message?.content?.trim() ?? ''
    const parsed = extractJsonObject(rawContent)
    const rawQuestions = Array.isArray(parsed?.['questions']) ? parsed['questions'] : []

    const questions: GeneratedQuizQuestion[] = []
    rawQuestions.forEach((raw, idx) => {
      if (!raw || typeof raw !== 'object') return
      const item = raw as Record<string, unknown>
      const promptText = typeof item['prompt'] === 'string' ? item['prompt'].trim() : ''
      const correctAnswer = typeof item['correctAnswer'] === 'string' ? item['correctAnswer'].trim() : ''
      if (!promptText || !correctAnswer) return
      const kind = item['kind'] === 'short' ? 'short' : 'mcq'
      const options = Array.isArray(item['options'])
        ? item['options'].filter((o): o is string => typeof o === 'string' && o.trim().length > 0).map((o) => o.trim())
        : undefined
      if (kind === 'mcq' && (!options || options.length < 2)) return
      questions.push({
        id: typeof item['id'] === 'string' && item['id'].trim() ? item['id'].trim() : `q${idx + 1}`,
        difficulty: normalizeDifficulty(item['difficulty']),
        kind,
        ...(kind === 'mcq' && options ? { options } : {}),
        prompt: promptText,
        correctAnswer,
        explanation: typeof item['explanation'] === 'string' ? item['explanation'].trim() : '',
        concept: typeof item['concept'] === 'string' && item['concept'].trim() ? item['concept'].trim() : title,
        ...(typeof item['prerequisite'] === 'string' && item['prerequisite'].trim() ? { prerequisite: item['prerequisite'].trim() } : {})
      })
    })

    if (questions.length === 0) {
      return Response.json({ error: 'Could not generate quiz questions from this material.' }, { status: 422 })
    }
    return Response.json({ questions })
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : 'Quiz generation failed.' }, { status: 502 })
  }
}

export async function handleStudyQuizAnalyze(request: Request, endpoint: VisionEndpoint | null): Promise<Response> {
  const body = (await request.json().catch(() => null)) as {
    materialTitle?: unknown
    answers?: unknown
  } | null
  const materialTitle = typeof body?.materialTitle === 'string' && body.materialTitle.trim() ? body.materialTitle.trim() : 'Study Material'
  const answers = Array.isArray(body?.answers) ? body.answers : []

  const missed = answers.filter((a): a is Record<string, unknown> => Boolean(a && typeof a === 'object' && (a as Record<string, unknown>)['isCorrect'] === false))
  const fallbackWeak = Array.from(
    new Set(missed.map((m) => (typeof m['concept'] === 'string' ? m['concept'].trim() : '')).filter(Boolean))
  )
  const fallbackPrereqs = Array.from(
    new Set(missed.map((m) => (typeof m['prerequisite'] === 'string' ? m['prerequisite'].trim() : '')).filter(Boolean))
  )
  const fallbackSummary =
    missed.length === 0
      ? `Strong mastery of "${materialTitle}" across all tested difficulty levels.`
      : `Missed ${missed.length} of ${answers.length} questions, pointing to gaps in ${fallbackWeak.join(', ') || materialTitle}.`
  const fallbackRecs =
    missed.length === 0
      ? [`You're ready for harder application problems on "${materialTitle}".`]
      : [
          `Review ${fallbackWeak.join(', ') || materialTitle} in your Study Vault notes.`,
          ...(fallbackPrereqs.length ? [`Brush up on prerequisite: ${fallbackPrereqs.join(', ')}.`] : []),
          `Retake the adaptive quiz in 1 day to lock in retention.`
        ]

  if (!endpoint || answers.length === 0) {
    return Response.json({
      weakConcepts: fallbackWeak,
      missingPrerequisites: fallbackPrereqs,
      gapSummary: fallbackSummary,
      revisionRecommendations: fallbackRecs
    })
  }

  try {
    const prompt = [
      `Analyze this student's adaptive quiz results on "${materialTitle}" to diagnose knowledge gaps.`,
      'Quiz results JSON:',
      JSON.stringify(answers.slice(0, 12)),
      'Return ONLY valid JSON with:',
      '{"weakConcepts":["..."],"missingPrerequisites":["..."],"gapSummary":"1-2 concise sentences","revisionRecommendations":["actionable step 1","actionable step 2"]}'
    ].join('\n')

    const response = await fetch(endpoint.url, {
      method: 'POST',
      signal: AbortSignal.timeout(12_000),
      headers: {
        authorization: `Bearer ${endpoint.apiKey}`,
        'content-type': 'application/json'
      },
      body: JSON.stringify({
        model: endpoint.model,
        temperature: 0.2,
        max_tokens: 500,
        messages: [{ role: 'user', content: prompt }]
      })
    })
    if (!response.ok) {
      return Response.json({
        weakConcepts: fallbackWeak,
        missingPrerequisites: fallbackPrereqs,
        gapSummary: fallbackSummary,
        revisionRecommendations: fallbackRecs
      })
    }
    const payload = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> }
    const parsed = extractJsonObject(payload.choices?.[0]?.message?.content ?? '')
    const weakConcepts = Array.isArray(parsed?.['weakConcepts'])
      ? parsed['weakConcepts'].filter((c): c is string => typeof c === 'string' && c.trim().length > 0)
      : fallbackWeak
    const missingPrerequisites = Array.isArray(parsed?.['missingPrerequisites'])
      ? parsed['missingPrerequisites'].filter((c): c is string => typeof c === 'string' && c.trim().length > 0)
      : fallbackPrereqs
    const gapSummary = typeof parsed?.['gapSummary'] === 'string' && parsed['gapSummary'].trim() ? parsed['gapSummary'].trim() : fallbackSummary
    const revisionRecommendations = Array.isArray(parsed?.['revisionRecommendations'])
      ? parsed['revisionRecommendations'].filter((c): c is string => typeof c === 'string' && c.trim().length > 0)
      : fallbackRecs

    return Response.json({ weakConcepts, missingPrerequisites, gapSummary, revisionRecommendations })
  } catch {
    return Response.json({
      weakConcepts: fallbackWeak,
      missingPrerequisites: fallbackPrereqs,
      gapSummary: fallbackSummary,
      revisionRecommendations: fallbackRecs
    })
  }
}
