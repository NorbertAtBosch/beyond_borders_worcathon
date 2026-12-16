import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: 'test/e2e',
  use: { baseURL: 'http://127.0.0.1:4180' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'node server/index.mjs',
    url: 'http://127.0.0.1:4180/api/health',
    reuseExistingServer: false,
    env: {
      PORT: '4180',
      TRAVEL_AGENT_RUNTIME: 'fake',
      TRAVEL_FACTS_GROUNDING: 'off',
      TRAVEL_GEOCODER: 'fixture',
      TRAVEL_PROVIDERS: 'fixture',
      TRAVEL_FALLBACK: 'none',
      TRAVEL_PHOTOS: 'bundled',
    },
  },
});
