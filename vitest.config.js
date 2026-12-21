import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

// `npm test` (`vitest run`, no path) previously ran every test file under
// one process-wide environment. `test:engine`/`test:ui` compensated by
// passing --environment explicitly, but the plain `npm test` command
// documented as "run all tests" (CLAUDE.md 12) always ran the jsdom-only
// tests/ui suite under node instead, failing every one of them with
// "document is not defined". Vitest 4 doesn't have a match-globs-to-
// environment option any more (the old `environmentMatchGlobs` config key
// is gone) - per-directory environments are expressed as Projects instead.
//
// The UI suite runs under jsdom and is memory-hungry on large models
// (VisualDesigner/layout tests). Bound the worker count everywhere so a local
// run and a CI runner do not lose a fork to V8 OOM or starve heavy layout
// tests. Locally 6 workers keeps the full suite near the 8 minute budget on
// a 4-core/8-thread machine; CI sets CI_MAX_WORKERS=2 to stay conservative
// on the shared runner.
const ciMaxWorkers = Number(process.env.CI_MAX_WORKERS || 6)

export default defineConfig({
  test: {
    globals: true,
    clearMocks: true,
    testTimeout: 15000,
    hookTimeout: 15000,
    coverage: {
      provider: 'v8',
      include: ['src/engine/**/*.js'],
      reporter: ['text-summary', 'json-summary'],
      reportsDirectory: 'coverage',
      // Measured on the engine project at kickoff: statements 90.97%,
      // branches 82.09%, functions 94.66%, lines 94.62%. Keep a small buffer
      // so refactors do not fail on noise while a real coverage drop does.
      thresholds: {
        statements: 88,
        branches: 78,
        functions: 90,
        lines: 90,
      },
    },
    projects: [
      {
        extends: true,
        test: {
          name: 'engine',
          environment: 'node',
          include: ['tests/engine/**/*.test.js', 'tests/llm/**/*.test.js', 'tests/db/**/*.test.js', 'tests/mcp/**/*.test.js', 'tests/reports/**/*.test.js'],
          exclude: ['tests/db/integration/**', 'tests/db/postgrest/**'],
        },
      },
      {
        extends: true,
        test: {
          name: 'db-integration',
          environment: 'node',
          include: ['tests/db/integration/**/*.test.js'],
          globalSetup: ['./tests/db/integration/globalSetup.js'],
          fileParallelism: false,
          testTimeout: 30000,
          hookTimeout: 30000,
        },
      },
      {
        extends: true,
        test: {
          name: 'db-postgrest',
          environment: 'node',
          include: ['tests/db/postgrest/**/*.test.js'],
          fileParallelism: false,
          testTimeout: 30000,
          hookTimeout: 30000,
        },
      },
      {
        extends: true,
        plugins: [react()],
        test: {
          name: 'ui',
          environment: 'jsdom',
          setupFiles: ['./tests/setup.ui.js'],
          pool: 'forks',
          maxWorkers: Number.isFinite(ciMaxWorkers) && ciMaxWorkers > 0 ? ciMaxWorkers : 6,
          include: ['tests/ui/**/*.test.{js,jsx}'],
        },
      },
    ],
  },
})
