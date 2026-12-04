import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { defineConfig } from 'vite'

const require = createRequire(import.meta.url)
const mathjaxVersion = (require('mathjax-full/package.json') as { version: string }).version

/**
 * `npm run preview:ui`: the overlay's real renderer code in a browser, with
 * stand-in bridges and a stand-in app underneath, so the look and motion can
 * be checked without the Electron app taking over the screen.
 */
export default defineConfig({
  root: __dirname,
  define: {
    PACKAGE_VERSION: JSON.stringify(mathjaxVersion)
  },
  resolve: {
    alias: [
      {
        find: /^@rose-lang\/wasm$/,
        replacement: resolve(__dirname, '../node_modules/@rose-lang/wasm/dist/index.js')
      }
    ]
  },
  optimizeDeps: {
    include: [
      '@penrose/core',
      '@pmndrs/vanilla',
      'three',
      'three-stdlib',
      'three-bvh-csg',
      'three-mesh-bvh'
    ],
    esbuildOptions: {
      define: {
        PACKAGE_VERSION: JSON.stringify(mathjaxVersion)
      }
    }
  },
  server: {
    port: 5287,
    strictPort: false,
    fs: { allow: [resolve(__dirname, '..')] }
  }
})
