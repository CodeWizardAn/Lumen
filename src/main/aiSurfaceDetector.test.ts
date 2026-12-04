import { describe, expect, it } from 'vitest'
import {
  detectAiSurface,
  formatCapsuleForInjection,
  FOUR_HOURS_MS,
  shouldSuggestInjection
} from './aiSurfaceDetector'
import type { ProjectCapsule } from './projectCapsuleStore'

describe('aiSurfaceDetector', () => {
  describe('detectAiSurface', () => {
    it('detects AI web domains via url', () => {
      // ChatGPT
      expect(detectAiSurface({ url: 'https://chatgpt.com/c/12345' })).toEqual({
        isAiSurface: true,
        surfaceKind: 'chatgpt',
        label: 'ChatGPT'
      })
      expect(detectAiSurface({ url: 'https://chat.openai.com' })).toEqual({
        isAiSurface: true,
        surfaceKind: 'chatgpt',
        label: 'ChatGPT'
      })

      // Claude
      expect(detectAiSurface({ url: 'https://claude.ai/new' })).toEqual({
        isAiSurface: true,
        surfaceKind: 'claude',
        label: 'Claude'
      })

      // Gemini
      expect(detectAiSurface({ url: 'https://gemini.google.com/app' })).toEqual({
        isAiSurface: true,
        surfaceKind: 'gemini',
        label: 'Gemini'
      })
      expect(detectAiSurface({ url: 'https://aistudio.google.com' })).toEqual({
        isAiSurface: true,
        surfaceKind: 'gemini',
        label: 'Gemini'
      })

      // Perplexity
      expect(detectAiSurface({ url: 'https://www.perplexity.ai/search?q=test' })).toEqual({
        isAiSurface: true,
        surfaceKind: 'generic-ai',
        label: 'Perplexity'
      })

      // v0.dev
      expect(detectAiSurface({ url: 'https://v0.dev' })).toEqual({
        isAiSurface: true,
        surfaceKind: 'generic-ai',
        label: 'v0'
      })

      // chat.deepseek.com
      expect(detectAiSurface({ url: 'https://chat.deepseek.com/' })).toEqual({
        isAiSurface: true,
        surfaceKind: 'generic-ai',
        label: 'DeepSeek'
      })

      // poe.com
      expect(detectAiSurface({ url: 'https://poe.com/Claude-3.5-Sonnet' })).toEqual({
        isAiSurface: true,
        surfaceKind: 'generic-ai',
        label: 'Poe'
      })
    })

    it('detects AI and developer desktop applications', () => {
      // Claude Desktop
      expect(detectAiSurface({ appName: 'Claude Desktop' })).toEqual({
        isAiSurface: true,
        surfaceKind: 'claude',
        label: 'Claude Desktop'
      })
      expect(detectAiSurface({ appName: 'Claude', bundleId: 'com.anthropic.claudedesktop' })).toEqual({
        isAiSurface: true,
        surfaceKind: 'claude',
        label: 'Claude Desktop'
      })

      // Cursor
      expect(detectAiSurface({ appName: 'Cursor' })).toEqual({
        isAiSurface: true,
        surfaceKind: 'cursor',
        label: 'Cursor'
      })
      expect(detectAiSurface({ bundleId: 'com.todesktop.230313mzl4w4u92' })).toEqual({
        isAiSurface: true,
        surfaceKind: 'cursor',
        label: 'Cursor'
      })

      // VS Code
      expect(detectAiSurface({ appName: 'Visual Studio Code' })).toEqual({
        isAiSurface: true,
        surfaceKind: 'vscode',
        label: 'VS Code'
      })
      expect(detectAiSurface({ appName: 'Code' })).toEqual({
        isAiSurface: true,
        surfaceKind: 'vscode',
        label: 'VS Code'
      })
      expect(detectAiSurface({ bundleId: 'com.microsoft.VSCode' })).toEqual({
        isAiSurface: true,
        surfaceKind: 'vscode',
        label: 'VS Code'
      })

      // ChatGPT Mac
      expect(detectAiSurface({ appName: 'ChatGPT' })).toEqual({
        isAiSurface: true,
        surfaceKind: 'chatgpt',
        label: 'ChatGPT'
      })
      expect(detectAiSurface({ bundleId: 'com.openai.chat' })).toEqual({
        isAiSurface: true,
        surfaceKind: 'chatgpt',
        label: 'ChatGPT'
      })
    })

    it('detects AI surface from windowTitle when URL is absent in browser', () => {
      expect(detectAiSurface({ appName: 'Google Chrome', windowTitle: 'ChatGPT - Project Discussion' })).toEqual({
        isAiSurface: true,
        surfaceKind: 'chatgpt',
        label: 'ChatGPT'
      })
      expect(detectAiSurface({ appName: 'Safari', windowTitle: 'Claude | Anthropic' })).toEqual({
        isAiSurface: true,
        surfaceKind: 'claude',
        label: 'Claude'
      })
      expect(detectAiSurface({ appName: 'Arc', windowTitle: 'Gemini - Google' })).toEqual({
        isAiSurface: true,
        surfaceKind: 'gemini',
        label: 'Gemini'
      })
      expect(detectAiSurface({ appName: 'Brave', windowTitle: 'Perplexity' })).toEqual({
        isAiSurface: true,
        surfaceKind: 'generic-ai',
        label: 'Perplexity'
      })
      expect(detectAiSurface({ appName: 'Google Chrome', windowTitle: 'v0 by Vercel' })).toEqual({
        isAiSurface: true,
        surfaceKind: 'generic-ai',
        label: 'v0'
      })
      expect(detectAiSurface({ appName: 'Google Chrome', windowTitle: 'DeepSeek Chat' })).toEqual({
        isAiSurface: true,
        surfaceKind: 'generic-ai',
        label: 'DeepSeek'
      })
      expect(detectAiSurface({ appName: 'Google Chrome', windowTitle: 'Poe' })).toEqual({
        isAiSurface: true,
        surfaceKind: 'generic-ai',
        label: 'Poe'
      })
    })

    it('returns isAiSurface: false for non-AI desktop apps and regular websites', () => {
      expect(detectAiSurface({ appName: 'Slack' })).toEqual({ isAiSurface: false })
      expect(detectAiSurface({ appName: 'Terminal' })).toEqual({ isAiSurface: false })
      expect(detectAiSurface({ appName: 'Finder' })).toEqual({ isAiSurface: false })
      expect(detectAiSurface({ appName: 'Google Chrome', url: 'https://github.com/my-repo' })).toEqual({
        isAiSurface: false
      })
      expect(detectAiSurface({ appName: 'Safari', url: 'https://google.com' })).toEqual({
        isAiSurface: false
      })
      expect(detectAiSurface({})).toEqual({ isAiSurface: false })
    })
  })

  describe('formatCapsuleForInjection', () => {
    const baseCapsule: ProjectCapsule = {
      projectId: 'foodcosta',
      projectName: 'FoodCosta Ordering Engine',
      updatedAt: 1700000000000,
      lastSourceApp: 'ChatGPT',
      version: 1,
      architecture: {
        stack: 'Next.js 15, PostgreSQL, Prisma, Stripe API',
        keyDecisions: [
          {
            id: 'dec-1',
            topic: 'Payment Webhook Handling',
            decision: 'Use Idempotency-Key header on Stripe webhook dispatch',
            status: 'active',
            timestamp: 1700000000000
          },
          {
            id: 'dec-2',
            topic: 'Database ORM',
            decision: 'Use Prisma with connection pooling',
            status: 'active',
            timestamp: 1700000000000
          }
        ]
      },
      activeState: {
        currentTask: 'Implement webhook idempotency middleware',
        findings: 'Stripe retries unacknowledged hooks',
        blockers: []
      },
      constraints: ['Do not store raw card numbers']
    }

    it('formats capsule into clean, compact Markdown prompt prefix matching required template', () => {
      const formatted = formatCapsuleForInjection(baseCapsule)
      const expected = [
        '> **Project Context:** FoodCosta Ordering Engine',
        '> **Stack:** Next.js 15, PostgreSQL, Prisma, Stripe API',
        '',
        '### Key Architecture Decisions:',
        '- **[Payment Webhook Handling]**: Use Idempotency-Key header on Stripe webhook dispatch',
        '- **[Database ORM]**: Use Prisma with connection pooling',
        '',
        '### Current Task:',
        'Implement webhook idempotency middleware'
      ].join('\n')

      expect(formatted).toBe(expected)
    })

    it('filters out superseded decisions and retains only active decisions', () => {
      const capsuleWithSuperseded: ProjectCapsule = {
        ...baseCapsule,
        architecture: {
          ...baseCapsule.architecture,
          keyDecisions: [
            {
              id: 'dec-1',
              topic: 'Old Auth',
              decision: 'Use Basic Auth',
              status: 'superseded',
              timestamp: 1700000000000
            },
            {
              id: 'dec-2',
              topic: 'New Auth',
              decision: 'Use JWT Auth with HTTP-only cookies',
              status: 'active',
              timestamp: 1700001000000
            }
          ]
        }
      }

      const formatted = formatCapsuleForInjection(capsuleWithSuperseded)
      expect(formatted).not.toContain('Old Auth')
      expect(formatted).not.toContain('Use Basic Auth')
      expect(formatted).toContain('- **[New Auth]**: Use JWT Auth with HTTP-only cookies')
    })

    it('handles empty decisions and task gracefully', () => {
      const emptyCapsule: ProjectCapsule = {
        ...baseCapsule,
        architecture: {
          stack: 'React, Node.js',
          keyDecisions: []
        },
        activeState: {
          currentTask: '',
          findings: '',
          blockers: []
        }
      }

      const formatted = formatCapsuleForInjection(emptyCapsule)
      expect(formatted).toContain('### Key Architecture Decisions:\n_None_')
      expect(formatted).toContain('### Current Task:\n_None_')
    })

    it('does not duplicate bracketed topic if decision text already starts with it', () => {
      const capsule: ProjectCapsule = {
        ...baseCapsule,
        architecture: {
          stack: 'TypeScript',
          keyDecisions: [
            {
              id: 'dec-1',
              topic: 'Logging',
              decision: '[Logging] Use Pino for structured JSON logging',
              status: 'active',
              timestamp: 1700000000000
            }
          ]
        }
      }

      const formatted = formatCapsuleForInjection(capsule)
      expect(formatted).toContain('- **[Logging]**: Use Pino for structured JSON logging')
      expect(formatted).not.toContain('[Logging]: [Logging]')
    })
  })

  describe('shouldSuggestInjection', () => {
    const now = 1700000000000
    const freshCapsule: ProjectCapsule = {
      projectId: 'foodcosta',
      projectName: 'FoodCosta',
      updatedAt: now - 30 * 60 * 1000, // 30 minutes ago
      lastSourceApp: 'ChatGPT',
      version: 1,
      architecture: {
        stack: 'Next.js, Prisma',
        keyDecisions: []
      },
      activeState: {
        currentTask: 'Configure webhook',
        findings: '',
        blockers: []
      },
      constraints: []
    }

    it('returns true when target is an AI surface, fresh within 4 hours, and from a different app', () => {
      // User captured in ChatGPT, now focused in Cursor
      const target = { appName: 'Cursor' }
      expect(shouldSuggestInjection(freshCapsule, target, '', now)).toBe(true)
    })

    it('enforces anti-loop rule: false if current window matches capsule.lastSourceApp', () => {
      // Direct appName match
      expect(shouldSuggestInjection(freshCapsule, { appName: 'ChatGPT' }, '', now)).toBe(false)

      // Web ChatGPT match
      expect(
        shouldSuggestInjection(
          freshCapsule,
          { appName: 'Google Chrome', url: 'https://chatgpt.com/c/123' },
          '',
          now
        )
      ).toBe(false)

      // Equivalent desktop app match: capsule from VS Code, target is Visual Studio Code
      const vscodeCapsule: ProjectCapsule = {
        ...freshCapsule,
        lastSourceApp: 'VS Code'
      }
      expect(shouldSuggestInjection(vscodeCapsule, { appName: 'Visual Studio Code' }, '', now)).toBe(false)

      // Capsule from Claude, target is Claude Desktop
      const claudeCapsule: ProjectCapsule = {
        ...freshCapsule,
        lastSourceApp: 'Claude'
      }
      expect(shouldSuggestInjection(claudeCapsule, { appName: 'Claude Desktop' }, '', now)).toBe(false)
    })

    it('enforces non-intrusive rule: false if existingFieldText has > 15 characters', () => {
      const target = { appName: 'Cursor' }

      // 15 characters or fewer: allowed
      expect(shouldSuggestInjection(freshCapsule, target, '123456789012345', now)).toBe(true)
      expect(shouldSuggestInjection(freshCapsule, target, 'hello', now)).toBe(true)
      expect(shouldSuggestInjection(freshCapsule, target, '', now)).toBe(true)
      expect(shouldSuggestInjection(freshCapsule, target, undefined, now)).toBe(true)

      // 16 characters or more: user is already typing -> false
      expect(shouldSuggestInjection(freshCapsule, target, '1234567890123456', now)).toBe(false)
      expect(
        shouldSuggestInjection(
          freshCapsule,
          target,
          'Can you help me implement webhook idempotency here?',
          now
        )
      ).toBe(false)
    })

    it('enforces freshness rule: true if within 4 hours, false if older than 4 hours', () => {
      const target = { appName: 'Cursor' }

      // 3 hours 59 minutes: fresh
      const almostFourHoursCapsule: ProjectCapsule = {
        ...freshCapsule,
        updatedAt: now - (FOUR_HOURS_MS - 60_000)
      }
      expect(shouldSuggestInjection(almostFourHoursCapsule, target, '', now)).toBe(true)

      // Exactly 4 hours: fresh
      const fourHoursCapsule: ProjectCapsule = {
        ...freshCapsule,
        updatedAt: now - FOUR_HOURS_MS
      }
      expect(shouldSuggestInjection(fourHoursCapsule, target, '', now)).toBe(true)

      // 4 hours + 1 second: stale -> false
      const staleCapsule: ProjectCapsule = {
        ...freshCapsule,
        updatedAt: now - (FOUR_HOURS_MS + 1000)
      }
      expect(shouldSuggestInjection(staleCapsule, target, '', now)).toBe(false)

      // 24 hours: stale -> false
      const oldCapsule: ProjectCapsule = {
        ...freshCapsule,
        updatedAt: now - 24 * 60 * 60 * 1000
      }
      expect(shouldSuggestInjection(oldCapsule, target, '', now)).toBe(false)
    })

    it('returns false if target is not an AI surface', () => {
      expect(shouldSuggestInjection(freshCapsule, { appName: 'Slack' }, '', now)).toBe(false)
      expect(shouldSuggestInjection(freshCapsule, { appName: 'Terminal' }, '', now)).toBe(false)
      expect(shouldSuggestInjection(freshCapsule, { appName: 'Notes' }, '', now)).toBe(false)
      expect(shouldSuggestInjection(freshCapsule, { appName: 'Google Chrome', url: 'https://github.com' }, '', now)).toBe(false)
    })

    it('returns false if capsule is invalid or missing projectName or updatedAt', () => {
      const target = { appName: 'Cursor' }
      expect(shouldSuggestInjection(null as any, target, '', now)).toBe(false)
      expect(shouldSuggestInjection({ ...freshCapsule, projectName: '' }, target, '', now)).toBe(false)
      expect(shouldSuggestInjection({ ...freshCapsule, updatedAt: 0 }, target, '', now)).toBe(false)
    })
  })
})
