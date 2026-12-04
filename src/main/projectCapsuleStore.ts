import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { readdir, readFile, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { maskSecrets } from './secretScan'

export interface ArchitectureDecision {
  id: string
  topic: string
  decision: string
  supersedes?: string
  status: 'active' | 'superseded'
  timestamp: number
}

export interface ProjectCapsule {
  projectId: string
  projectName: string
  updatedAt: number
  lastSourceApp: string
  version: number
  architecture: {
    stack: string
    keyDecisions: ArchitectureDecision[]
  }
  activeState: {
    currentTask: string
    findings: string
    blockers: string[]
  }
  constraints: string[]
}

interface SyncIndex {
  fingerprints: Record<string, string>
}

const INDEX_FILE = '.wiser-capsule-sync.json'

export function sha256(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex')
}

const KNOWN_STACK_TERMS = [
  'React', 'Next.js', 'TypeScript', 'JavaScript', 'Node.js', 'PostgreSQL', 'Postgres',
  'Prisma', 'Stripe', 'Tailwind', 'Python', 'FastAPI', 'Docker', 'Kubernetes',
  'Redis', 'Kafka', 'GraphQL', 'Electron', 'Swift', 'Rust', 'Go', 'Supabase',
  'SQLite', 'Vitest', 'Jest', 'Vite', 'Webpack', 'AWS', 'GCP', 'Vercel'
]

/**
 * Parses window text and metadata to extract project name, stack, decisions, and active task.
 */
export function extractCapsuleFromText(
  windowText: string,
  appName: string,
  windowTitle: string | null
): Partial<ProjectCapsule> & { projectId: string; projectName: string } {
  let projectName = appName || 'Active Project'
  if (windowTitle && windowTitle.trim()) {
    const titleParts = windowTitle.split(/\s*[-—|]\s*/).map((s) => s.trim()).filter(Boolean)
    if (titleParts.length > 0) {
      const candidate = titleParts[0]!
      if (!['ChatGPT', 'Claude', 'Google Chrome', 'Safari', 'Arc', 'Brave'].includes(candidate)) {
        projectName = candidate
      } else if (titleParts.length > 1) {
        projectName = titleParts[1]!
      }
    }
  }

  const projectId = sanitizeFileName(projectName).toLowerCase().replace(/\s+/g, '-')

  const detectedStack: string[] = []
  for (const term of KNOWN_STACK_TERMS) {
    const pattern = new RegExp(`\\b${term.replace('.', '\\.')}\\b`, 'i')
    if (pattern.test(windowText) || (windowTitle && pattern.test(windowTitle))) {
      detectedStack.push(term)
    }
  }

  const keyDecisions: ArchitectureDecision[] = []
  const lines = windowText.split('\n').map((l) => l.trim()).filter(Boolean)
  let decisionIndex = 1

  for (const line of lines) {
    if (
      /^(?:[-*•]\s*)?(?:decision:?|decided to|use|using|we will|choose|chosen|architecture:?)\s+/i.test(line) &&
      line.length > 15 &&
      line.length < 300
    ) {
      const cleanLine = line.replace(/^[-*•]\s*/, '').replace(/^decision:?\s*/i, '')
      const topicMatch = cleanLine.match(/^\[([^\]]+)\]/)?.[1]
      const topic = topicMatch || (cleanLine.split(/[:—–-]/)[0]?.slice(0, 40).trim() || `Decision ${decisionIndex}`)
      keyDecisions.push({
        id: `dec-${decisionIndex}`,
        topic,
        decision: cleanLine,
        status: 'active',
        timestamp: Date.now()
      })
      decisionIndex += 1
      if (keyDecisions.length >= 8) break
    }
  }

  let currentTask = ''
  for (const line of lines) {
    if (/^(?:[-*•]\s*)?(?:task:?|current task:?|implement|building|fix|todo:?)\s+/i.test(line) && line.length < 200) {
      currentTask = line.replace(/^[-*•]\s*/, '')
      break
    }
  }

  return {
    projectId,
    projectName,
    lastSourceApp: appName,
    architecture: {
      stack: detectedStack.join(', '),
      keyDecisions
    },
    activeState: {
      currentTask: currentTask || (lines[lines.length - 1]?.slice(0, 150) ?? ''),
      findings: '',
      blockers: []
    },
    constraints: []
  }
}

export function sanitizeFileName(name: string): string {
  return name.replace(/[^\w\s.-]/g, '_').replace(/\s+/g, ' ').trim() || 'Untitled_Project'
}

/**
 * Scrubs any secret-looking tokens or keys from all string fields in a capsule before persisting to disk.
 */
export function sanitizeCapsule(capsule: ProjectCapsule): ProjectCapsule {
  return {
    ...capsule,
    projectId: sanitizeFileName(capsule.projectId).toLowerCase().replace(/\s+/g, '-'),
    projectName: maskSecrets(capsule.projectName).text,
    lastSourceApp: maskSecrets(capsule.lastSourceApp).text,
    architecture: {
      stack: maskSecrets(capsule.architecture.stack).text,
      keyDecisions: capsule.architecture.keyDecisions.map((dec) => ({
        ...dec,
        topic: maskSecrets(dec.topic).text,
        decision: maskSecrets(dec.decision).text
      }))
    },
    activeState: {
      currentTask: maskSecrets(capsule.activeState.currentTask).text,
      findings: maskSecrets(capsule.activeState.findings).text,
      blockers: capsule.activeState.blockers.map((b) => maskSecrets(b).text)
    },
    constraints: capsule.constraints.map((c) => maskSecrets(c).text)
  }
}

/**
 * Merges newly captured milestone decisions and task state into an existing capsule,
 * updating versions and superseding superseded decisions cleanly.
 */
export function mergeCapsule(
  existing: ProjectCapsule | null,
  incoming: Partial<ProjectCapsule> & { projectId: string; projectName: string }
): ProjectCapsule {
  const now = Date.now()
  if (!existing) {
    return sanitizeCapsule({
      projectId: incoming.projectId,
      projectName: incoming.projectName,
      updatedAt: now,
      lastSourceApp: incoming.lastSourceApp ?? 'Unknown',
      version: 1,
      architecture: {
        stack: incoming.architecture?.stack ?? '',
        keyDecisions: incoming.architecture?.keyDecisions ?? []
      },
      activeState: {
        currentTask: incoming.activeState?.currentTask ?? '',
        findings: incoming.activeState?.findings ?? '',
        blockers: incoming.activeState?.blockers ?? []
      },
      constraints: incoming.constraints ?? []
    })
  }

  // Merge stack terms
  const existingStack = existing.architecture.stack.split(/,\s*/).filter(Boolean)
  const incomingStack = (incoming.architecture?.stack ?? '').split(/,\s*/).filter(Boolean)
  const mergedStack = Array.from(new Set([...existingStack, ...incomingStack])).join(', ')

  // Merge decisions & handle superseding
  const decisionMap = new Map<string, ArchitectureDecision>()
  for (const dec of existing.architecture.keyDecisions) {
    decisionMap.set(dec.id, { ...dec })
  }

  const incomingDecisions = incoming.architecture?.keyDecisions ?? []
  for (const dec of incomingDecisions) {
    if (dec.supersedes && decisionMap.has(dec.supersedes)) {
      const old = decisionMap.get(dec.supersedes)!
      decisionMap.set(dec.supersedes, { ...old, status: 'superseded' })
    }
    decisionMap.set(dec.id, dec)
  }

  // Merge constraints
  const constraints = Array.from(new Set([...existing.constraints, ...(incoming.constraints ?? [])]))

  const updated: ProjectCapsule = {
    projectId: existing.projectId,
    projectName: incoming.projectName || existing.projectName,
    updatedAt: now,
    lastSourceApp: incoming.lastSourceApp || existing.lastSourceApp,
    version: existing.version + 1,
    architecture: {
      stack: mergedStack,
      keyDecisions: Array.from(decisionMap.values())
    },
    activeState: {
      currentTask: incoming.activeState?.currentTask || existing.activeState.currentTask,
      findings: incoming.activeState?.findings || existing.activeState.findings,
      blockers: incoming.activeState?.blockers ?? existing.activeState.blockers
    },
    constraints
  }

  return sanitizeCapsule(updated)
}

/**
 * Converts a structured capsule into human-readable Markdown with YAML frontmatter for Obsidian / IDE notes.
 */
export function capsuleToMarkdown(capsule: ProjectCapsule): string {
  const dateIso = new Date(capsule.updatedAt).toISOString()
  const decisionsList = capsule.architecture.keyDecisions.length > 0
    ? capsule.architecture.keyDecisions.map((d) => {
        const prefix = d.status === 'superseded' ? `~~[${d.topic}]~~ (superseded)` : `**[${d.topic}]**`
        const superClause = d.supersedes ? ` *(supersedes ${d.supersedes})*` : ''
        return `- ${prefix}: ${d.decision}${superClause}`
      }).join('\n')
    : '_No key decisions recorded yet._'

  const blockersList = capsule.activeState.blockers.length > 0
    ? capsule.activeState.blockers.map((b) => `- ${b}`).join('\n')
    : '_None_'

  const constraintsList = capsule.constraints.length > 0
    ? capsule.constraints.map((c) => `- ${c}`).join('\n')
    : '_None_'

  return `---
project: "${capsule.projectName}"
id: "${capsule.projectId}"
version: ${capsule.version}
updated: "${dateIso}"
source: "${capsule.lastSourceApp}"
---

# ${capsule.projectName}

> **Source:** ${capsule.lastSourceApp} | **Version:** ${capsule.version} | **Last Updated:** ${dateIso}

## 🏗️ Architecture & Stack
- **Stack:** ${capsule.architecture.stack || '_Not specified_'}

### Key Decisions
${decisionsList}

## 🎯 Active Task
${capsule.activeState.currentTask || '_No active task defined._'}

### Findings
${capsule.activeState.findings || '_No findings recorded._'}

### Blockers
${blockersList}

## 🔒 Constraints
${constraintsList}
`
}

export class ProjectCapsuleStore {
  private readonly rootDir: string
  private readonly projectsDir: string

  get rootDirectory(): string {
    return this.rootDir
  }

  constructor(rootDir: string) {
    this.rootDir = rootDir
    this.projectsDir = join(rootDir, 'projects')
    if (!existsSync(this.projectsDir)) {
      mkdirSync(this.projectsDir, { recursive: true })
    }
  }

  private filePath(projectId: string): string {
    const cleanId = sanitizeFileName(projectId).toLowerCase().replace(/\s+/g, '-')
    return join(this.projectsDir, `${cleanId}.json`)
  }

  async save(capsule: ProjectCapsule): Promise<ProjectCapsule> {
    const sanitized = sanitizeCapsule(capsule)
    const file = this.filePath(sanitized.projectId)
    await writeFile(file, JSON.stringify(sanitized, null, 2), 'utf8')
    return sanitized
  }

  async get(projectId: string): Promise<ProjectCapsule | null> {
    const file = this.filePath(projectId)
    if (!existsSync(file)) return null
    try {
      const data = await readFile(file, 'utf8')
      return JSON.parse(data) as ProjectCapsule
    } catch {
      return null
    }
  }

  async list(): Promise<ProjectCapsule[]> {
    if (!existsSync(this.projectsDir)) return []
    try {
      const entries = await readdir(this.projectsDir)
      const capsules: ProjectCapsule[] = []
      for (const entry of entries) {
        if (!entry.endsWith('.json')) continue
        try {
          const content = await readFile(join(this.projectsDir, entry), 'utf8')
          capsules.push(JSON.parse(content) as ProjectCapsule)
        } catch {}
      }
      return capsules.sort((a, b) => b.updatedAt - a.updatedAt)
    } catch {
      return []
    }
  }

  async delete(projectId: string): Promise<boolean> {
    const file = this.filePath(projectId)
    if (!existsSync(file)) return false
    try {
      await unlink(file)
      return true
    } catch {
      return false
    }
  }

  /**
   * Syncs the capsule to Markdown in the user's Wiser Documents folder (e.g. ~/Documents/Wiser/Projects/).
   * Uses SHA-256 fingerprint tracking: if the user manually modified the file in Obsidian or VS Code,
   * Wiser refuses to overwrite manual edits.
   */
  async syncToVault(
    capsule: ProjectCapsule,
    vaultProjectsDir: string
  ): Promise<{ path: string; skipped: boolean; reason?: string }> {
    if (!existsSync(vaultProjectsDir)) {
      mkdirSync(vaultProjectsDir, { recursive: true })
    }

    const fileName = `${sanitizeFileName(capsule.projectName)}.md`
    const targetPath = join(vaultProjectsDir, fileName)
    const indexPath = join(vaultProjectsDir, INDEX_FILE)

    // Load sync index
    let index: SyncIndex = { fingerprints: {} }
    if (existsSync(indexPath)) {
      try {
        index = JSON.parse(readFileSync(indexPath, 'utf8')) as SyncIndex
      } catch {
        index = { fingerprints: {} }
      }
    }

    const newMarkdown = capsuleToMarkdown(capsule)
    const newHash = sha256(newMarkdown)

    // If file already exists, check if user modified it
    if (existsSync(targetPath)) {
      const currentContent = readFileSync(targetPath, 'utf8')
      const currentHash = sha256(currentContent)
      const lastKnownHash = index.fingerprints[fileName]

      // If file on disk differs from what Wiser last wrote, user has made manual edits!
      if (lastKnownHash && currentHash !== lastKnownHash) {
        return {
          path: targetPath,
          skipped: true,
          reason: 'File has manual edits in Obsidian or editor; preserving user modifications.'
        }
      }
    }

    // Write file and update index
    writeFileSync(targetPath, newMarkdown, 'utf8')
    index.fingerprints[fileName] = newHash
    writeFileSync(indexPath, JSON.stringify(index, null, 2), 'utf8')

    return { path: targetPath, skipped: false }
  }
}
