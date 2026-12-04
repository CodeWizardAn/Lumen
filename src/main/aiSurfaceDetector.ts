import type { ProjectCapsule } from './projectCapsuleStore'

export type AiSurfaceKind = 'chatgpt' | 'claude' | 'gemini' | 'cursor' | 'vscode' | 'generic-ai'

export interface AiSurfaceTarget {
  appName?: string
  bundleId?: string
  windowTitle?: string
  url?: string
}

export interface AiSurfaceDetectionResult {
  isAiSurface: boolean
  surfaceKind?: AiSurfaceKind
  label?: string
}

export const FOUR_HOURS_MS = 4 * 60 * 60 * 1000

const BROWSER_APPS = new Set([
  'google chrome',
  'chrome',
  'safari',
  'arc',
  'brave',
  'microsoft edge',
  'edge',
  'firefox',
  'opera',
  'vivaldi'
])

function isBrowserApp(appName?: string): boolean {
  if (!appName) return false
  return BROWSER_APPS.has(appName.trim().toLowerCase())
}

function parseHostname(rawUrl: string): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null
  const trimmed = rawUrl.trim()
  if (!trimmed) return null

  try {
    const withProto = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed) ? trimmed : `https://${trimmed}`
    const parsed = new URL(withProto)
    return parsed.hostname.toLowerCase()
  } catch {
    const match = trimmed.match(/^(?:[a-zA-Z][a-zA-Z0-9+.-]*:\/\/)?([^/\s?#]+)/i)
    return match ? match[1]!.toLowerCase() : null
  }
}

function matchWebDomain(hostname: string): { surfaceKind: AiSurfaceKind; label: string } | null {
  const host = hostname.toLowerCase()

  // ChatGPT web: chatgpt.com, chat.openai.com
  if (
    host === 'chatgpt.com' ||
    host.endsWith('.chatgpt.com') ||
    host === 'chat.openai.com' ||
    host.endsWith('.chat.openai.com')
  ) {
    return { surfaceKind: 'chatgpt', label: 'ChatGPT' }
  }

  // Claude web: claude.ai
  if (host === 'claude.ai' || host.endsWith('.claude.ai')) {
    return { surfaceKind: 'claude', label: 'Claude' }
  }

  // Gemini web: gemini.google.com, aistudio.google.com
  if (
    host === 'gemini.google.com' ||
    host.endsWith('.gemini.google.com') ||
    host === 'aistudio.google.com' ||
    host.endsWith('.aistudio.google.com')
  ) {
    return { surfaceKind: 'gemini', label: 'Gemini' }
  }

  // Perplexity web: perplexity.ai
  if (host === 'perplexity.ai' || host.endsWith('.perplexity.ai')) {
    return { surfaceKind: 'generic-ai', label: 'Perplexity' }
  }

  // v0 web: v0.dev
  if (host === 'v0.dev' || host.endsWith('.v0.dev')) {
    return { surfaceKind: 'generic-ai', label: 'v0' }
  }

  // DeepSeek web: chat.deepseek.com, deepseek.com
  if (
    host === 'chat.deepseek.com' ||
    host === 'deepseek.com' ||
    host.endsWith('.deepseek.com')
  ) {
    return { surfaceKind: 'generic-ai', label: 'DeepSeek' }
  }

  // Poe web: poe.com
  if (host === 'poe.com' || host.endsWith('.poe.com')) {
    return { surfaceKind: 'generic-ai', label: 'Poe' }
  }

  return null
}

function matchDesktopApp(
  appName?: string,
  bundleId?: string
): { surfaceKind: AiSurfaceKind; label: string } | null {
  const normApp = appName?.trim().toLowerCase() ?? ''
  const normBundle = bundleId?.trim().toLowerCase() ?? ''

  // Cursor desktop
  if (
    normApp === 'cursor' ||
    normBundle.includes('cursor') ||
    normBundle === 'com.todesktop.230313mzl4w4u92' ||
    normBundle.startsWith('com.todesktop.')
  ) {
    return { surfaceKind: 'cursor', label: 'Cursor' }
  }

  // VS Code desktop
  if (
    normApp === 'visual studio code' ||
    normApp === 'code' ||
    normApp === 'vscode' ||
    normApp === 'code - insiders' ||
    normBundle.includes('com.microsoft.vscode')
  ) {
    return { surfaceKind: 'vscode', label: 'VS Code' }
  }

  // Claude Desktop
  if (
    normApp === 'claude desktop' ||
    normApp === 'claude' ||
    normBundle.includes('claudedesktop') ||
    normBundle.includes('com.anthropic.claude')
  ) {
    return { surfaceKind: 'claude', label: 'Claude Desktop' }
  }

  // ChatGPT Mac
  if (
    normApp === 'chatgpt' ||
    normApp === 'chatgpt mac' ||
    normBundle.includes('com.openai.chat')
  ) {
    return { surfaceKind: 'chatgpt', label: 'ChatGPT' }
  }

  return null
}

function matchWindowTitle(windowTitle?: string): { surfaceKind: AiSurfaceKind; label: string } | null {
  if (!windowTitle) return null
  const title = windowTitle.trim()
  if (!title) return null

  // Cursor window title
  if (/(?:^|[-—|]\s*)Cursor$/i.test(title) || /^Cursor\b/i.test(title)) {
    return { surfaceKind: 'cursor', label: 'Cursor' }
  }

  // VS Code window title
  if (
    /(?:^|[-—|]\s*)Visual Studio Code$/i.test(title) ||
    /(?:^|[-—|]\s*)Code$/i.test(title) ||
    /\bVisual Studio Code\b/i.test(title)
  ) {
    return { surfaceKind: 'vscode', label: 'VS Code' }
  }

  // Web AI surfaces in browser titles
  if (/\bchatgpt(?:\.com)?\b/i.test(title)) {
    return { surfaceKind: 'chatgpt', label: 'ChatGPT' }
  }

  if (/\bclaude(?:\.ai)?\b/i.test(title)) {
    return { surfaceKind: 'claude', label: 'Claude' }
  }

  if (/\bgemini(?:\.google\.com)?\b/i.test(title)) {
    return { surfaceKind: 'gemini', label: 'Gemini' }
  }

  if (/\bperplexity(?:\.ai)?\b/i.test(title)) {
    return { surfaceKind: 'generic-ai', label: 'Perplexity' }
  }

  if (/\bv0(?:\.dev|\s+by\s+vercel)\b/i.test(title)) {
    return { surfaceKind: 'generic-ai', label: 'v0' }
  }

  if (/\bdeepseek(?:\.com)?\b/i.test(title)) {
    return { surfaceKind: 'generic-ai', label: 'DeepSeek' }
  }

  if (/\bpoe(?:\.com)?\b/i.test(title)) {
    return { surfaceKind: 'generic-ai', label: 'Poe' }
  }

  return null
}

/**
 * Detects whether the current window/target represents an AI surface (web or desktop).
 */
export function detectAiSurface(target: AiSurfaceTarget): AiSurfaceDetectionResult {
  if (!target) {
    return { isAiSurface: false }
  }

  // 1. If explicit URL is provided, test AI web domains first
  if (target.url && target.url.trim()) {
    const host = parseHostname(target.url)
    if (host) {
      const webMatch = matchWebDomain(host)
      if (webMatch) {
        return {
          isAiSurface: true,
          surfaceKind: webMatch.surfaceKind,
          label: webMatch.label
        }
      }

      // If URL is explicitly given and points to a non-AI site in a browser, do not treat as AI surface
      if (isBrowserApp(target.appName)) {
        return { isAiSurface: false }
      }
    }
  }

  // 2. Test desktop apps
  const desktopMatch = matchDesktopApp(target.appName, target.bundleId)
  if (desktopMatch) {
    return {
      isAiSurface: true,
      surfaceKind: desktopMatch.surfaceKind,
      label: desktopMatch.label
    }
  }

  // 3. Fallback: inspect windowTitle (e.g. browser active tab title when URL is unavailable)
  const titleMatch = matchWindowTitle(target.windowTitle)
  if (titleMatch) {
    return {
      isAiSurface: true,
      surfaceKind: titleMatch.surfaceKind,
      label: titleMatch.label
    }
  }

  return { isAiSurface: false }
}

/**
 * Formats a capsule into a clean, compact Markdown prompt prefix:
 * > **Project Context:** <projectName>
 * > **Stack:** <stack>
 *
 * ### Key Architecture Decisions:
 * <decisions>
 *
 * ### Current Task:
 * <task>
 */
export function formatCapsuleForInjection(capsule: ProjectCapsule): string {
  const projectName = capsule.projectName?.trim() || 'Active Project'
  const stack = capsule.architecture?.stack?.trim() || 'Unspecified'

  const activeDecisions = (capsule.architecture?.keyDecisions ?? [])
    .filter((d) => d.status !== 'superseded')

  const decisionsText = activeDecisions.length > 0
    ? activeDecisions.map((d) => {
        const topic = d.topic?.trim()
        let decisionText = d.decision?.trim() ?? ''
        if (topic && decisionText.toLowerCase().startsWith(`[${topic.toLowerCase()}]`)) {
          decisionText = decisionText.slice(topic.length + 2).trim().replace(/^[:—–-]\s*/, '')
        }
        return topic ? `- **[${topic}]**: ${decisionText}` : `- ${decisionText}`
      }).join('\n')
    : '_None_'

  const taskText = capsule.activeState?.currentTask?.trim() || '_None_'

  return [
    `> **Project Context:** ${projectName}`,
    `> **Stack:** ${stack}`,
    '',
    '### Key Architecture Decisions:',
    decisionsText,
    '',
    '### Current Task:',
    taskText
  ].join('\n')
}

function matchesSourceApp(
  sourceApp: string | undefined,
  currentWindow: AiSurfaceTarget,
  currentSurface: AiSurfaceDetectionResult
): boolean {
  if (!sourceApp) return false
  const src = sourceApp.trim().toLowerCase()
  if (!src) return false

  // Direct appName match
  if (currentWindow.appName && currentWindow.appName.trim().toLowerCase() === src) {
    return true
  }

  // Label match (e.g. sourceApp was 'ChatGPT' and target is web ChatGPT where label is 'ChatGPT')
  if (currentSurface.label && currentSurface.label.toLowerCase() === src) {
    return true
  }

  // Same AI surface kind match (e.g. sourceApp 'VS Code' vs current 'Visual Studio Code', or 'Claude' vs 'Claude Desktop')
  if (currentSurface.surfaceKind) {
    const srcDetection = detectAiSurface({ appName: sourceApp })
    if (srcDetection.isAiSurface && srcDetection.surfaceKind === currentSurface.surfaceKind) {
      return true
    }
  }

  return false
}

/**
 * Determines whether context injection should be suggested for the current window:
 * - Anti-loop rule: false if current window matches capsule.lastSourceApp.
 * - Non-intrusive rule: false if existingFieldText has > 15 characters (user already typing).
 * - Freshness: true if within 4 hours and target is an AI surface.
 */
export function shouldSuggestInjection(
  capsule: ProjectCapsule,
  currentWindow: AiSurfaceTarget,
  existingFieldText?: string,
  now = Date.now()
): boolean {
  if (!capsule || !capsule.projectName || !capsule.updatedAt) {
    return false
  }

  if (!currentWindow) {
    return false
  }

  // 1. Freshness rule: capsule must be updated within 4 hours
  const age = now - capsule.updatedAt
  if (age < -60_000 || age > FOUR_HOURS_MS) {
    return false
  }

  // 2. Target must be an AI surface
  const surface = detectAiSurface(currentWindow)
  if (!surface.isAiSurface) {
    return false
  }

  // 3. Anti-loop rule: false if current window matches capsule.lastSourceApp
  if (matchesSourceApp(capsule.lastSourceApp, currentWindow, surface)) {
    return false
  }

  // 4. Non-intrusive rule: false if existingFieldText has > 15 characters (user already typing)
  if (existingFieldText && existingFieldText.length > 15) {
    return false
  }

  return true
}
