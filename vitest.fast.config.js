import { defineConfig } from 'vitest/config';

// Local inner-loop suite: everything in the Node-side projects except the
// wall-clock benchmark register and the opt-in real-Postgres integration
// suite. Kept as a separate config because Vitest's CLI --exclude does not
// reliably apply to an included project.
export default defineConfig({
  test: {
    globals: true,
    clearMocks: true,
    testTimeout: 15000,
    hookTimeout: 15000,
    environment: 'node',
    include: [
      'tests/engine/**/*.test.js',
      'tests/llm/**/*.test.js',
      'tests/db/**/*.test.js',
      'tests/mcp/**/*.test.js',
      'tests/reports/**/*.test.js',
    ],
    exclude: ['tests/engine/benchmarks/**', 'tests/db/integration/**', 'tests/db/postgrest/**'],
  },
});
