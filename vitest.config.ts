import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    maxWorkers: 2,
    // CI has two slow cores, and some tests start several processes.
    testTimeout: 30_000,
  },
});
