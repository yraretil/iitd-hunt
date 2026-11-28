import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    // Integration suites run compressed games on real sockets; allow the
    // longest (full-game leak) test room to breathe on slow CI boxes.
    testTimeout: 120_000,
    hookTimeout: 60_000,
    // Each suite owns an ephemeral server; serial files keep port churn and
    // timing assumptions simple.
    fileParallelism: false,
  },
})
