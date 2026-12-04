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

  it('weights rare domain terms higher via BM25 and matches stemmed variants', () => {
    const store = tempStore()
    store.add({
      title: 'General System Design',
      sourceType: 'notes',
      text: 'Every distributed system handles requests and scales horizontally across servers.'
    })
    store.add({
      title: 'Explainable AI Module 6',
      sourceType: 'pdf',
      text: 'LIME explains individual predictions by perturbing samples around an input instance.'
    })

    const hits = store.search('how is LIME explaining predictions in this system')
    expect(hits[0]?.materialTitle).toBe('Explainable AI Module 6')
  })

  it('pins the active material on follow-up questions with few keywords', () => {
    const store = tempStore()
    store.add({
      title: 'Washing Machine Fuzzy Controller',
      sourceType: 'handwritten',
      text: 'Fuzzy logic controller computes wash time from dirtiness and grease inputs.'
    })
    store.add({
      title: 'Two Sum Hash Map',
      sourceType: 'youtube',
      text: 'Store complements in a hash map for O(n) time complexity.'
    })

    const hits = store.search('summarize it', 3, {
      conversationContext: 'Using my study material "Washing Machine Fuzzy Controller"'
    })
    expect(hits.length).toBeGreaterThan(0)
    expect(hits[0]?.materialTitle).toBe('Washing Machine Fuzzy Controller')
  })

  it('combines semantic vector embeddings with BM25 in hybrid search', () => {
    const store = tempStore()
    const m1 = store.add({
      title: 'Neural Networks',
      sourceType: 'notes',
      text: 'Backpropagation updates weights using chain rule gradients.'
    })!
    const m2 = store.add({
      title: 'Local Surrogate Interpretability',
      sourceType: 'pdf',
      text: 'LIME approximates black-box predictions locally with linear weights.'
    })!

    store.setChunkEmbeddings(m1.id, [[0, 1, 0]])
    store.setChunkEmbeddings(m2.id, [[1, 0, 0]])

    const hits = store.search('interpretable approximation of opaque models', 2, {
      queryEmbedding: [0.98, 0.05, 0]
    })
    expect(hits[0]?.materialTitle).toBe('Local Surrogate Interpretability')
  })
})

