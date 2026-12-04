/** Vite embeds an imported sound as a data URL: the packaged app loads pages from disk, where fetch can't read files. */
declare module '*.mp3?inline' {
  const url: string
  export default url
}

/** Buddy stickers, embedded the same way so the welcome and tour windows never wait on a file. */
declare module '*.webp?inline' {
  const url: string
  export default url
}

/** A page's markup as text: the history preview builds its window from the real page's own body. */
declare module '*.html?raw' {
  const html: string
  export default html
}
