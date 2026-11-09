import { defineConfig } from '@playwright/test';

/**
 * Tests that drive the real app (Electron, the built bundle in out/). They are named *.e2e.ts so the
 * unit test run (vitest, npm test) does not pick them up. Run them with: npm run test:e2e
 * (it builds the bundle first).
 */
export default defineConfig({
  testDir: 'tests/e2e',
  testMatch: '**/*.e2e.ts',
  timeout: 120_000,
  workers: 1,
  retries: 0,
  reporter: [['list']]
});
