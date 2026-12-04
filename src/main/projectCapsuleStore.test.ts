import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  capsuleToMarkdown,
  extractCapsuleFromText,
  mergeCapsule,
  ProjectCapsule,
  ProjectCapsuleStore
} from './projectCapsuleStore'

describe('ProjectCapsuleStore', () => {
  let tempDir: string
  let store: ProjectCapsuleStore

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'wiser-capsule-test-'))
    store = new ProjectCapsuleStore(tempDir)
  })

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true })
  })

  const sampleCapsule: ProjectCapsule = {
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
        }
      ]
    },
    activeState: {
      currentTask: 'Implement webhook idempotency middleware',
      findings: 'Stripe retries unacknowledged hooks',
      blockers: []
    },
    constraints: ['Do not store raw card numbers', 'Webhook must respond within 2000ms']
  }

  it('saves and retrieves a project capsule', async () => {
    await store.save(sampleCapsule)
    const retrieved = await store.get('foodcosta')
    expect(retrieved).not.toBeNull()
    expect(retrieved?.projectName).toBe('FoodCosta Ordering Engine')
    expect(retrieved?.architecture.keyDecisions).toHaveLength(1)
    expect(retrieved?.architecture.keyDecisions[0]?.topic).toBe('Payment Webhook Handling')
  })

  it('masks API keys and secrets before persisting to disk', async () => {
    const leakCapsule: ProjectCapsule = {
      ...sampleCapsule,
      projectId: 'secret-project',
      projectName: 'Secret App with sk-proj-1234567890abcdef1234567890abcdef',
      architecture: {
        stack: 'Postgres with password = "secret_password_here_123456"',
        keyDecisions: [
          {
            id: 'dec-1',
            topic: 'GitHub Auth',
            decision: 'Token is ghp_1234567890abcdef1234567890abcdef1234',
            status: 'active',
            timestamp: 1700000000000
          }
        ]
      },
      activeState: {
        currentTask: 'Call API with Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.do_not_leak_this_token_1234',
        findings: 'Clean',
        blockers: ['API key AIzaSyD1234567890abcdef1234567890abcdef failed']
      },
      constraints: []
    }

    const saved = await store.save(leakCapsule)
    expect(saved.projectName).toContain('[REDACTED: API key]')
    expect(saved.architecture.stack).toContain('[REDACTED: secret value]')
    expect(saved.architecture.keyDecisions[0]?.decision).toContain('[REDACTED: GitHub token]')
    expect(saved.activeState.currentTask).toContain('[REDACTED: JWT]')
    expect(saved.activeState.blockers[0]).toContain('[REDACTED: Google API key]')

    // Ensure what got written to disk is also sanitized
    const retrieved = await store.get('secret-project')
    expect(retrieved?.projectName).toContain('[REDACTED: API key]')
  })

  it('merges new decisions into an existing capsule and updates version', () => {
    const initial = mergeCapsule(null, {
      projectId: 'foodcosta',
      projectName: 'FoodCosta',
      architecture: {
        stack: 'Next.js 15',
        keyDecisions: [
          {
            id: 'dec-1',
            topic: 'Polling Strategy',
            decision: 'Poll backend every 5 seconds',
            status: 'active',
            timestamp: 1700000000000
          }
        ]
      }
    })

    expect(initial.version).toBe(1)
    expect(initial.architecture.keyDecisions[0]?.status).toBe('active')

    // Second milestone supersedes dec-1
    const merged = mergeCapsule(initial, {
      projectId: 'foodcosta',
      projectName: 'FoodCosta Ordering Engine',
      architecture: {
        stack: 'PostgreSQL, Prisma',
        keyDecisions: [
          {
            id: 'dec-2',
            topic: 'Webhook Push',
            decision: 'Use Webhooks instead of Polling',
            supersedes: 'dec-1',
            status: 'active',
            timestamp: 1700001000000
          }
        ]
      },
      activeState: {
        currentTask: 'Build webhook endpoint',
        findings: 'Zero latency',
        blockers: []
      }
    })

    expect(merged.version).toBe(2)
    expect(merged.projectName).toBe('FoodCosta Ordering Engine')
    expect(merged.architecture.stack).toContain('Next.js 15')
    expect(merged.architecture.stack).toContain('PostgreSQL')
    expect(merged.architecture.stack).toContain('Prisma')

    const dec1 = merged.architecture.keyDecisions.find((d) => d.id === 'dec-1')
    const dec2 = merged.architecture.keyDecisions.find((d) => d.id === 'dec-2')

    expect(dec1?.status).toBe('superseded')
    expect(dec2?.status).toBe('active')
    expect(merged.activeState.currentTask).toBe('Build webhook endpoint')
  })

  it('formats capsule into readable Markdown with YAML frontmatter', () => {
    const markdown = capsuleToMarkdown(sampleCapsule)
    expect(markdown).toContain('---')
    expect(markdown).toContain('project: "FoodCosta Ordering Engine"')
    expect(markdown).toContain('id: "foodcosta"')
    expect(markdown).toContain('# FoodCosta Ordering Engine')
    expect(markdown).toContain('## 🏗️ Architecture & Stack')
    expect(markdown).toContain('**[Payment Webhook Handling]**: Use Idempotency-Key header')
    expect(markdown).toContain('## 🎯 Active Task')
    expect(markdown).toContain('Implement webhook idempotency middleware')
  })

  it('extracts capsule from window text and title', () => {
    const windowText = `
      ChatGPT: Sure, let's architect the FoodCosta backend.
      We will use Next.js, Prisma, and PostgreSQL.
      Decision: [Idempotency] Use Idempotency-Key on all Stripe webhook calls.
      Task: Implement webhook idempotency middleware in /api/webhooks.
    `
    const extracted = extractCapsuleFromText(windowText, 'ChatGPT', 'FoodCosta Architecture - ChatGPT')
    expect(extracted.projectName).toBe('FoodCosta Architecture')
    expect(extracted.architecture?.stack).toContain('Next.js')
    expect(extracted.architecture?.stack).toContain('Prisma')
    expect(extracted.architecture?.stack).toContain('PostgreSQL')
    expect(extracted.architecture?.keyDecisions?.some((d) => d.decision.includes('Use Idempotency-Key'))).toBe(true)
    expect(extracted.activeState?.currentTask).toContain('Implement webhook idempotency middleware')
  })

  it('syncs to vault folder and avoids overwriting manual user edits', async () => {
    const vaultDir = join(tempDir, 'Vault', 'Projects')
    const syncRes1 = await store.syncToVault(sampleCapsule, vaultDir)
    expect(syncRes1.skipped).toBe(false)
    expect(readFileSync(syncRes1.path, 'utf8')).toContain('# FoodCosta Ordering Engine')

    // Simulate user editing the note in Obsidian
    writeFileSync(syncRes1.path, '# Custom Notes Added by User\n\nManual Obsidian edit.', 'utf8')

    // Next sync must detect the modification and protect user content
    const syncRes2 = await store.syncToVault(sampleCapsule, vaultDir)
    expect(syncRes2.skipped).toBe(true)
    expect(syncRes2.reason).toContain('manual edits')
    expect(readFileSync(syncRes1.path, 'utf8')).toContain('Manual Obsidian edit')
  })
})
