import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchLatestTag, isNewerVersion, parseVersion, UpdateCheck } from './updateCheck'

afterEach(() => vi.useRealTimers())

describe('versions', () => {
  it('reads a tag with or without the v, and nothing else', () => {
    expect(parseVersion('v0.4.2')).toEqual([0, 4, 2])
    expect(parseVersion('1.10.0')).toEqual([1, 10, 0])
    expect(parseVersion('v0.5.0-rc.1')).toBeNull()
    expect(parseVersion('latest')).toBeNull()
    expect(parseVersion('')).toBeNull()
  })

  it('is newer by number, not by text', () => {
    expect(isNewerVersion('v0.5.0', '0.4.2')).toBe(true)
    expect(isNewerVersion('v0.4.10', '0.4.9')).toBe(true)
    expect(isNewerVersion('v1.0.0', '0.99.99')).toBe(true)
    expect(isNewerVersion('v0.4.2', '0.4.2')).toBe(false)
    expect(isNewerVersion('v0.4.1', '0.4.2')).toBe(false)
  })

  it('never prompts for a tag it cannot read', () => {
    expect(isNewerVersion('v0.9.0-beta.1', '0.4.2')).toBe(false)
    expect(isNewerVersion('nightly', '0.4.2')).toBe(false)
    expect(isNewerVersion('v0.9.0', 'dev')).toBe(false)
  })
})

describe('asking GitHub', () => {
  const answering = (response: Response | Error): typeof fetch => (async () => {
    if (response instanceof Error) throw response
    return response
  }) as typeof fetch

  it('returns the newest release tag', async () => {
    expect(await fetchLatestTag(answering(Response.json({ tag_name: 'v0.5.0' })))).toBe('v0.5.0')
  })

  it('sends a name for itself and nothing about them', async () => {
    let sent: RequestInit | undefined
    const spy = (async (_url: unknown, init?: RequestInit) => {
      sent = init
      return Response.json({ tag_name: 'v0.5.0' })
    }) as typeof fetch
    await fetchLatestTag(spy)
    expect(sent?.headers).toEqual({ accept: 'application/vnd.github+json', 'user-agent': 'Wiser update check' })
  })

  it('returns null when offline, rate limited, or the answer is not a release', async () => {
    expect(await fetchLatestTag(answering(new Error('offline')))).toBeNull()
    expect(await fetchLatestTag(answering(new Response('slow down', { status: 403 })))).toBeNull()
    expect(await fetchLatestTag(answering(Response.json({ message: 'Not Found' })))).toBeNull()
  })
})

describe('the update check', () => {
  const setup = (tags: Array<string | null>, enabled = true) => {
    const changes: string[] = []
    const logged: string[] = []
    let isEnabled = enabled
    const asked = [...tags]
    const check = new UpdateCheck({
      currentVersion: '0.4.2',
      fetchLatestTag: async () => asked.shift() ?? null,
      isEnabled: () => isEnabled,
      onChange: () => changes.push(check.available()?.version ?? 'none'),
      log: (message) => logged.push(message)
    })
    return { check, changes, logged, setEnabled: (value: boolean) => (isEnabled = value) }
  }

  it('finds a newer version and says so once, however often it asks', async () => {
    const { check, changes, logged } = setup(['v0.5.0', 'v0.5.0'])
    await check.checkNow()
    await check.checkNow()
    expect(check.available()).toEqual({ version: '0.5.0' })
    expect(changes).toEqual(['0.5.0'])
    expect(logged).toEqual(['update: 0.5.0 is out (this is 0.4.2)'])
  })

  it('has nothing to say when this is the newest', async () => {
    const { check, changes } = setup(['v0.4.2'])
    await check.checkNow()
    expect(check.available()).toBeNull()
    expect(changes).toEqual([])
  })

  it('keeps what it knew when a later check cannot be answered', async () => {
    const { check } = setup(['v0.5.0', null])
    await check.checkNow()
    await check.checkNow()
    expect(check.available()).toEqual({ version: '0.5.0' })
  })

  it('asks nothing while their Settings switch is off, and says nothing', async () => {
    const { check, changes, setEnabled } = setup(['v0.5.0'], false)
    await check.checkNow()
    expect(changes).toEqual([])
    expect(check.available()).toBeNull()
    setEnabled(true)
    await check.checkNow()
    expect(check.available()).toEqual({ version: '0.5.0' })
    setEnabled(false)
    expect(check.available()).toBeNull()
  })

  it('first asks half a minute after launch, then twice a day', async () => {
    vi.useFakeTimers()
    const { check, changes } = setup(['v0.5.0', 'v0.6.0'])
    check.start()
    await vi.advanceTimersByTimeAsync(29_000)
    expect(changes).toEqual([])
    await vi.advanceTimersByTimeAsync(2_000)
    expect(changes).toEqual(['0.5.0'])
    await vi.advanceTimersByTimeAsync(12 * 60 * 60 * 1000)
    expect(changes).toEqual(['0.5.0', '0.6.0'])
    check.stop()
  })
})
