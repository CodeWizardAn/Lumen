import { describe, expect, it } from 'vitest'
import { isBrowser, keepableLink } from './browserLink'

describe("a scrap's link", () => {
  it('keeps an ordinary web page as it is', () => {
    expect(keepableLink('https://www.uniqlo.com/in/en/products/E471765-000?colorCode=69#reviews')).toBe('https://www.uniqlo.com/in/en/products/E471765-000?colorCode=69#reviews')
  })

  it('keeps only web pages', () => {
    expect(keepableLink('file:///Users/someone/Documents/taxes.pdf')).toBeNull()
    expect(keepableLink('chrome://settings/passwords')).toBeNull()
    expect(keepableLink('javascript:alert(1)')).toBeNull()
    expect(keepableLink('not a link')).toBeNull()
  })

  it('drops login details, one-time codes and tokens', () => {
    expect(keepableLink('https://me:hunter2@example.com/page')).toBe('https://example.com/page')
    expect(keepableLink('https://app.example.com/callback?code=4/0AbC&state=x&access_token=ya29.abc')).toBe('https://app.example.com/callback?state=x')
    expect(keepableLink('https://docs.example.com/share?id=42&sig=abc123')).toBe('https://docs.example.com/share?id=42')
    expect(keepableLink('https://example.com/#access_token=abc&expires=3600')).toBe('https://example.com/')
  })

  it('masks a key that sits in the path', () => {
    expect(keepableLink('https://example.com/hook/ghp_abcdefghijklmnopqrstuvwxyz0123456789')).not.toContain('ghp_abcdefghij')
  })

  it('is only read from browsers', () => {
    expect(isBrowser('com.google.Chrome')).toBe(true)
    expect(isBrowser('com.apple.Safari')).toBe(true)
    expect(isBrowser('com.microsoft.VSCode')).toBe(false)
    expect(isBrowser(undefined)).toBe(false)
  })
})
