import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { chunkStudyText, KnowledgeBaseStore, looksGarbledPdfText } from './knowledgeBase'

const dirs: string[] = []
function tempStore(): KnowledgeBaseStore {
  const dir = mkdtempSync(join(tmpdir(), 'wiser-kb-'))
  dirs.push(dir)
  return new KnowledgeBaseStore(join(dir, 'knowledge-base.json'))
}

afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true })
})

describe('KnowledgeBaseStore', () => {
  it('chunks text and retrieves relevant snippets with RAG scoring', () => {
    const store = tempStore()
    store.add({
      title: 'DSA Lecture 4',
      sourceType: 'pdf',
      text: 'Floyd cycle detection uses slow and fast pointers. When fast meets slow inside a linked list, a cycle exists.'
    })
    store.add({
      title: 'DBMS Notes',
      sourceType: 'notes',
      text: 'B+ Trees store all values in leaf nodes linked sequentially for fast range scans.'
    })

    expect(store.count()).toBe(2)
    const hits = store.search('how does linked list cycle detection work')
    expect(hits.length).toBeGreaterThan(0)
    expect(hits[0]?.materialTitle).toBe('DSA Lecture 4')
  })

  it('splits long text into overlapping chunks', () => {
    const longText = Array.from({ length: 40 }, (_, i) => `Paragraph ${i}: Binary search halves the search space.`).join('\n\n')
    const chunks = chunkStudyText(longText)
    expect(chunks.length).toBeGreaterThan(1)
  })

  it('detects custom-encoded garbled PDF text vs normal readable prose', () => {
    expect(looksGarbledPdfText('&+$37(5 ,QWURGXFWLRQ WR ;$, DQG 5HVSRQVLEOH $, 6U1R0RGXOH')).toBe(true)
    expect(looksGarbledPdfText('Chapter 5: Introduction to Explainable AI and Responsible AI covers LIME and SHAP.')).toBe(false)
  })
})

