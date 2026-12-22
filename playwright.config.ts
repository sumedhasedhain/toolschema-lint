import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  testIgnore: 'screenshots.spec.ts',
  workers: 1,
  forbidOnly: !!process.env.CI,
  use: {
    baseURL: 'http://localhost:4208',
    ...(process.env.CI ? {} : { channel: 'chrome' }),
    reducedMotion: 'reduce',
  },
  webServer: {
    command: 'npx vite build site && npx vite preview site --port 4208 --strictPort',
    url: 'http://localhost:4208',
    reuseExistingServer: false,
  },
});
