import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { QuizDifficulty, QuizInsightsSnapshot, StudyQuizAnswerRecord, StudyQuizGapAnalysis, TopicMasterySummary } from '../shared/ipc'

interface QuizStoreState {
  recentAttempts: StudyQuizGapAnalysis[]
  topics: Record<string, TopicMasterySummary>
}

const MAX_RECENT_ATTEMPTS = 40

export function nextAdaptiveDifficulty(current: QuizDifficulty, isCorrect: boolean): QuizDifficulty {
  if (isCorrect) {
    if (current === 'easy') return 'medium'
    return 'hard'
  }
  if (current === 'hard') return 'medium'
  return 'easy'
}

export class QuizStore {
  private state: QuizStoreState

  constructor(private readonly filePath: string) {
    this.state = this.read()
  }

  snapshot(): QuizInsightsSnapshot {
    const topics = Object.values(this.state.topics).sort((a, b) => a.accuracy - b.accuracy || b.lastReviewedAt - a.lastReviewedAt)
    const weakSet = new Set<string>()
    for (const topic of topics) {
      for (const c of topic.weakConcepts) weakSet.add(c)
    }
    return {
      recentAttempts: this.state.recentAttempts,
      topics,
      weakConcepts: Array.from(weakSet).slice(0, 12)
    }
  }

  recordAttempt(
    analysis: StudyQuizGapAnalysis,
    answers: readonly StudyQuizAnswerRecord[]
  ): QuizInsightsSnapshot {
    this.state.recentAttempts.unshift(analysis)
    if (this.state.recentAttempts.length > MAX_RECENT_ATTEMPTS) {
      this.state.recentAttempts = this.state.recentAttempts.slice(0, MAX_RECENT_ATTEMPTS)
    }

    const key = analysis.materialTitle.trim().toLowerCase() || analysis.materialId
    const existing = this.state.topics[key]
    const totalAttempts = (existing?.attempts ?? 0) + answers.length
    const totalCorrect = (existing?.correct ?? 0) + answers.filter((a) => a.isCorrect).length
    const accuracy = totalAttempts > 0 ? Math.round((totalCorrect / totalAttempts) * 100) : 0

    // Merge newly flagged weak concepts, and drop concepts that were answered right in this attempt
    const weakSet = new Set<string>(existing?.weakConcepts ?? [])
    for (const ans of answers) {
      if (ans.isCorrect) weakSet.delete(ans.concept)
      else if (ans.concept.trim()) weakSet.add(ans.concept.trim())
    }
    for (const weak of analysis.weakConcepts) {
      if (weak.trim()) weakSet.add(weak.trim())
    }

    const prereqSet = new Set<string>([...(existing?.missingPrerequisites ?? []), ...analysis.missingPrerequisites])

    let nextDiff: QuizDifficulty = existing?.currentDifficulty ?? 'easy'
    for (const ans of answers) {
      nextDiff = nextAdaptiveDifficulty(nextDiff, ans.isCorrect)
    }

    this.state.topics[key] = {
      topic: analysis.materialTitle,
      attempts: totalAttempts,
      correct: totalCorrect,
      accuracy,
      currentDifficulty: nextDiff,
      weakConcepts: Array.from(weakSet).slice(0, 8),
      missingPrerequisites: Array.from(prereqSet).slice(0, 8),
      lastReviewedAt: analysis.completedAt
    }

    this.write()
    return this.snapshot()
  }

  private read(): QuizStoreState {
    try {
      if (!existsSync(this.filePath)) return { recentAttempts: [], topics: {} }
      const parsed = JSON.parse(readFileSync(this.filePath, 'utf8')) as Partial<QuizStoreState>
      return {
        recentAttempts: Array.isArray(parsed.recentAttempts) ? parsed.recentAttempts : [],
        topics: parsed.topics && typeof parsed.topics === 'object' ? parsed.topics : {}
      }
    } catch {
      return { recentAttempts: [], topics: {} }
    }
  }

  private write(): void {
    mkdirSync(dirname(this.filePath), { recursive: true })
    writeFileSync(this.filePath, JSON.stringify(this.state, null, 2))
  }
}
