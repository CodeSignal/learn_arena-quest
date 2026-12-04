import { defineConfig, devices } from '@playwright/test';

const baseURL = process.env.APP_BASE_URL ?? 'http://localhost:3000';

// One stack serves one version of the game at /, chosen by GAME_VERSION. Run
// the tests with the same value: the common checks plus that version's own.
const version = process.env.GAME_VERSION ?? 'final';
// Tests for the optional services run when LAB_PROFILE names the profile that is up.
const profile = process.env.LAB_PROFILE ?? 'game';

export default defineConfig({
  testDir: 'tests/e2e',
  testMatch: [
    '**/common.spec.ts',
    `**/${version}.spec.ts`,
    `**/${version}-*.spec.ts`,
    `**/profile-${profile}.spec.ts`,
    `**/profile-${profile}-*.spec.ts`,
  ],
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 2 : 0,
  use: {
    baseURL,
    trace: 'on-first-retry',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
