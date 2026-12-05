import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { nextAdaptiveDifficulty, QuizStore } from './quizStore'

const dirs: string[] = []
function tempQuizStore(): QuizStore {
  const dir = mkdtempSync(join(tmpdir(), 'wiser-quiz-'))
  dirs.push(dir)
  return new QuizStore(join(dir, 'quiz.json'))
}

afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true })
})

describe('QuizStore & adaptive difficulty', () => {
  it('increases difficulty on correct answers and steps down on wrong answers', () => {
    expect(nextAdaptiveDifficulty('easy', true)).toBe('medium')
    expect(nextAdaptiveDifficulty('medium', true)).toBe('hard')
    expect(nextAdaptiveDifficulty('hard', true)).toBe('hard')
    expect(nextAdaptiveDifficulty('hard', false)).toBe('medium')
    expect(nextAdaptiveDifficulty('medium', false)).toBe('easy')
    expect(nextAdaptiveDifficulty('easy', false)).toBe('easy')
  })

  it('tracks topic mastery, weak concepts, and missing prerequisites across attempts', () => {
    const store = tempQuizStore()
    const snap = store.recordAttempt(
      {
        materialId: 'm1',
        materialTitle: 'Explainable AI Module 6',
        score: 2,
        total: 3,
        peakDifficulty: 'medium',
        weakConcepts: ['SHAP Shapley values'],
        missingPrerequisites: ['Game theory coalition payouts'],
        gapSummary: 'Needs review on SHAP coalition weighting.',
        revisionRecommendations: ['Review the SHAP section in Explainable AI Module 6.'],
        completedAt: Date.now()
      },
      [
        {
          questionId: 'q1',
          difficulty: 'easy',
          kind: 'mcq',
          prompt: 'What does LIME stand for?',
          concept: 'LIME definition',
          correctAnswer: 'Local Interpretable Model-agnostic Explanations',
          userAnswer: 'Local Interpretable Model-agnostic Explanations',
          isCorrect: true
        },
        {
          questionId: 'q2',
          difficulty: 'medium',
          kind: 'mcq',
          prompt: 'How does SHAP attribute feature importance?',
          concept: 'SHAP Shapley values',
          prerequisite: 'Game theory coalition payouts',
          correctAnswer: 'Marginal contributions across feature coalitions',
          userAnswer: 'Gradient descent step size',
          isCorrect: false
        }
      ]
    )

    expect(snap.recentAttempts).toHaveLength(1)
    expect(snap.topics[0]?.accuracy).toBe(50)
    expect(snap.topics[0]?.weakConcepts).toContain('SHAP Shapley values')
    expect(snap.topics[0]?.missingPrerequisites).toContain('Game theory coalition payouts')
    expect(snap.weakConcepts).toContain('SHAP Shapley values')
  })
})
