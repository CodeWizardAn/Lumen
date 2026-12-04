import { describe, expect, it } from 'vitest'
import { extractScreenWords, harvestScreenWords } from './screenWords'

describe('screenWords', () => {
  it('extracts camelCase, PascalCase, and acronyms from text', () => {
    const text = `
      import { PrismaClient } from '@prisma/client'
      const handleSubmit = async (userId: string) => {
        const token: JWT = await fetchJWT()
        const corsConfig = { allowedOrigins: ['https://app.foodcosta.com'] }
      }
    `
    const words = extractScreenWords(text)
    expect(words).toContain('PrismaClient')
    expect(words).toContain('handleSubmit')
    expect(words).toContain('userId')
    expect(words).toContain('fetchJWT')
    expect(words).toContain('corsConfig')
    expect(words).toContain('JWT')
  })

  it('filters out common UI stop words and noise', () => {
    const text = 'File Edit View Window Help Close Save Cancel Minimize Terminal PostHog'
    const words = extractScreenWords(text)
    expect(words).toContain('PostHog')
    expect(words).not.toContain('File')
    expect(words).not.toContain('Edit')
    expect(words).not.toContain('View')
    expect(words).not.toContain('Window')
    expect(words).not.toContain('Help')
    expect(words).not.toContain('Close')
    expect(words).not.toContain('Terminal')
  })

  it('harvests words from target anchor title, document path, and text', () => {
    const words = harvestScreenWords(
      {
        bundleId: 'com.todesktop.230313mzl4w4u92',
        appName: 'Cursor',
        windowTitle: 'FoodCosta - orderProcessing.ts',
        documentPath: '/Users/developer/dev/foodcosta/src/orderProcessing.ts'
      },
      'function processPaymentWithStripe() { const idempotencyKey = "stripe_key"; }'
    )

    expect(words).toContain('FoodCosta')
    expect(words).toContain('orderProcessing')
    expect(words).toContain('processPaymentWithStripe')
    expect(words).toContain('idempotencyKey')
  })

  it('respects maxWords limit and ranks by frequency', () => {
    const text = 'FastAPI FastAPI FastAPI NextJS NextJS Redis Kafka Celery RabbitMQ Docker Kubernetes'
    const words = extractScreenWords(text, { maxWords: 3 })
    expect(words).toHaveLength(3)
    expect(words[0]).toBe('FastAPI')
    expect(words[1]).toBe('NextJS')
  })

  it('keeps a name of several capitalised words whole, so it is heard as one', () => {
    const words = extractScreenWords('Nikhil: did Claude Code push it? Join on Google Meet. File Edit View')
    expect(words).toContain('Claude Code')
    expect(words).toContain('Google Meet')
    expect(words).toContain('Nikhil')
    expect(words).not.toContain('File Edit View')
  })
})
