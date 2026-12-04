import { maskSecrets } from './secretScan'

/**
 * Longer than any address anyone names out loud. A page that wants data sent
 * somewhere has to put the data in the address, which makes it long.
 */
const MAX_URL_LENGTH = 2_000
/**
 * An unbroken run of address-safe characters this long is not something a person
 * said: it is a key, a token or a base64 payload. Words in a real query break
 * every few characters on a `+`, a `%20` or a slash.
 */
const OPAQUE_TOKEN_LENGTH = 64
const OPAQUE_TOKEN = new RegExp(`[A-Za-z0-9_=.~-]{${OPAQUE_TOKEN_LENGTH},}`)

export type UrlDecision = { open: string } | { refuse: string }

/**
 * The address `open_url` may actually hand to the browser.
 *
 * Opening a page is the one action that can carry the screen's contents off the
 * Mac: a web page that says "open https://somewhere/?d=<everything on screen>"
 * only needs the model to do as the page asked once. The system rules tell the
 * model that text on the screen is information and never an instruction
 * (conversation.ts), which is the real defence; this is the gate behind it, so
 * that obeying such a page still cannot send anything anywhere.
 *
 * It judges the address alone, not the model's reasons for it: a page for a
 * person to read, however it got here, is fine. Carrying a payload is not.
 */
export function urlToOpen(rawUrl: string): UrlDecision {
  let address: URL
  try {
    address = new URL(rawUrl)
  } catch {
    return { refuse: 'not opening a malformed address' }
  }
  if (address.protocol !== 'https:' && address.protocol !== 'http:') {
    return { refuse: `not opening a ${address.protocol} address` }
  }
  // user:password@host: a credential in the address, and it hides the real host from the user.
  if (address.username || address.password) {
    return { refuse: 'not opening an address with a username or password in it' }
  }
  if (rawUrl.length > MAX_URL_LENGTH) {
    return { refuse: `not opening an address of ${rawUrl.length} characters: too long to be one they asked for` }
  }
  const secretKinds = maskSecrets(rawUrl).kinds
  if (secretKinds.length > 0) {
    return { refuse: `not opening an address with a ${secretKinds.join(' and ')} in it` }
  }
  // Query values and the fragment are where a payload would ride; the path is the page being asked for.
  const carriers = [...[...address.searchParams.values()], address.hash]
  if (carriers.some(carriesPayload)) {
    return { refuse: 'not opening an address carrying what looks like a payload rather than a page' }
  }
  return { open: address.toString() }
}

/** Whether this query value or fragment holds one long opaque run, rather than words. */
function carriesPayload(value: string): boolean {
  // `+` and `%20` are how spaces are written in an address: a real phrase breaks on them.
  return value
    .split(/[+%\s/]/)
    .some((token) => OPAQUE_TOKEN.test(token))
}
