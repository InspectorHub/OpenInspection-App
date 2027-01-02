import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  testMatch: '**/*.spec.ts',
  // A test's budget includes its beforeEach desktop harness (Electron launch,
  // sign-in round trip, screenshot) and, for restart specs, a second launch.
  // On a cold Windows runner that alone exceeds 30s (measured in CI and on a
  // maintainer machine), so the budget is 90s; assertions keep their own
  // expect timeouts below.
  timeout: 90_000,
  expect: { timeout: 10_000 },
  workers: 1,
  fullyParallel: false,
  reporter: 'list',
  // A child of test-results/: Playwright clears its outputDir, and the HEIC helper and
  // hand-captured screenshots live directly in test-results/ and must survive a run.
  outputDir: '../test-results/playwright',
  projects: [
    // The visual baselines are made and compared on one runner only (the visual-baselines workflow), so the sharded `ci` run skips them.
    { name: 'ci', testIgnore: ['**/*.local.spec.ts', '**/*.visual.spec.ts'] },
    { name: 'local', testMatch: '**/*.local.spec.ts' },
    { name: 'visual', testMatch: '**/*.visual.spec.ts' },
  ],
  // One flat folder of baselines, named by screen, theme and width, with the platform in the name so a Linux or macOS run can never be
  // mistaken for the Windows baselines it would be compared against.
  snapshotPathTemplate: '{testDir}/visual-baselines/{arg}-{platform}{ext}',
});
