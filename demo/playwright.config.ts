import { defineConfig } from '@playwright/test';

// Separate from the E2E config: demo recordings are not tests and never run with `npm run test:e2e`
export default defineConfig({
  testDir: '.',
  testMatch: '*.demo.ts',
  workers: 1,
  retries: 0,
  timeout: 15 * 60 * 1000,
  reporter: 'list',
  outputDir: './output/playwright',
});
