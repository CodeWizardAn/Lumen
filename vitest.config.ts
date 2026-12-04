import { defineConfig } from 'vitest/config'

// Unit tests for the app's main process and the server, next to the code they test (*.test.ts).
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'server/src/**/*.test.ts', 'scripts/**/*.test.ts'],
    environment: 'node'
  }
})
