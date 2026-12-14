import { defineConfig } from '@playwright/test';

/**
 * Kill and load tests that take hours. They drive the built app and are run on demand, not in the
 * build: npm run test:stress. STRESS_RUNS sets how many times each kill is tried (100).
 */
export default defineConfig({
  testDir: 'tests/stress',
  testMatch: '**/*.stress.ts',
  timeout: 24 * 60 * 60_000,
  workers: 1,
  retries: 0,
  reporter: [['list']]
});
