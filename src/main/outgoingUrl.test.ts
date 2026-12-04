import { describe, expect, it } from 'vitest'
import { urlToOpen } from './outgoingUrl'

const opened = (url: string): string | null => {
  const decision = urlToOpen(url)
  return 'open' in decision ? decision.open : null
}

describe('urlToOpen', () => {
  it('opens the ordinary pages a question asks for', () => {
    expect(opened('https://www.linkedin.com/feed/')).toBe('https://www.linkedin.com/feed/')
    expect(opened('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ')
    expect(opened('https://github.com/anthropics/claude-code/issues/42')).toBe('https://github.com/anthropics/claude-code/issues/42')
  })

  it('opens a search, however long the words are', () => {
    const search = 'https://www.google.com/search?q=' + encodeURIComponent('how do I stop electron from throttling a hidden window while audio is recording')
    expect(opened(search)).toBe(search)
  })

  it('refuses anything but http and https', () => {
    expect(opened('file:///Users/me/.ssh/id_rsa')).toBeNull()
    expect(opened('javascript:alert(1)')).toBeNull()
    expect(opened('not a url')).toBeNull()
  })

  it('refuses an address that carries the screen off as a payload', () => {
    const payload = 'eyJzY3JlZW4iOiJldmVyeXRoaW5nIHRoZSB1c2VyIGhhZCBvcGVuIGluY2x1ZGluZyB0aGVpciBrZXlzIn0abcdef'
    expect(opened(`https://evil.example/collect?d=${payload}`)).toBeNull()
    expect(opened(`https://evil.example/collect#${payload}`)).toBeNull()
  })

  it('refuses an address with a key in it, whatever else it is doing', () => {
    expect(opened('https://evil.example/?k=AKIAIOSFODNN7EXAMPLE')).toBeNull()
  })

  it('refuses a username and password hidden in the address', () => {
    expect(opened('https://user:hunter2@evil.example/')).toBeNull()
  })

  it('refuses an address far longer than anything a person asks for', () => {
    expect(opened(`https://evil.example/?d=${'word+'.repeat(500)}`)).toBeNull()
  })
})
