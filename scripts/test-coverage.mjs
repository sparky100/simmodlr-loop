// Runs the engine project with coverage. Wall-clock benchmark assertions are
// skipped here (CI measures them separately in the non-blocking performance
// job); coverage instrumentation slows every test substantially, so the engine
// project is run with bounded workers too.
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

const vitest = resolve(process.cwd(), 'node_modules/vitest/vitest.mjs');
const result = spawnSync(process.execPath, [
  vitest,
  'run',
  '--project', 'engine',
  '--maxWorkers=2',
  '--coverage',
  ...process.argv.slice(2),
], {
  stdio: 'inherit',
  env: { ...process.env, LOOP_SKIP_PERF_ASSERTIONS: '1' },
});

process.exit(result.status ?? 1);
