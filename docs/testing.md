# Testing in Loop

This document describes how the test suite is organised, how to run it, and
the rules for changing baselines, fixtures and flaky tests.

## Test layers

| Layer | Location | Environment | What it proves |
|---|---|---|---|
| Engine & pure modules | `tests/engine`, `tests/llm`, `tests/db`, `tests/mcp`, `tests/reports` | Node | Numerical correctness, parser/evaluator, validation, XMILE, analysis functions, prompt contents, MCP tool logic, report/document builders |
| Pure UI helpers | `tests/ui/*.test.js` | jsdom (no rendering) | Layout maths, graph creation, filtering, formatting, derived state |
| UI components | `tests/ui/*.test.jsx` | jsdom | Component rendering and wiring with dependencies mocked or driven through props |
| MCP end-to-end | `mcp/test/e2e.test.mjs` | Node, stdio | The built bundle behaves as a desktop MCP client sees it |
| Browser e2e | `tests/e2e` | Chromium / Playwright (desktop + mobile viewport) | Real browser smoke journeys: the published simulator loads, runs the engine in a real Web Worker, charts results, switches published cases, reports unavailable/disabled and does not overflow on a phone |
| Database integration | `tests/db/integration` | real Postgres (compiled migrations 001-023) | Migrations apply from zero; RLS policies for owner/editor/viewer/stranger/anon; immutability triggers, optimistic concurrency, public read RPC payload, storage policies, comments and scenario proposals |

`npm run test:engine` is historical naming: it runs all Node-side suites
(`engine`, `llm`, `db`, `mcp`, `reports`), not only `tests/engine`.

## Commands

| Command | Use |
|---|---|
| `npm test` | Everything in both Vitest projects |
| `npm run test:engine` | All Node-side tests (includes MCP unit, DB, reports) |
| `npm run test:ui` | All jsdom UI tests |
| `npm run test:fast` | Engine project minus the wall-clock benchmark register (`vitest.fast.config.js`) — local inner loop |
| `npm run test:db` | Real-PostgreSQL integration suite (needs `LOOP_TEST_DATABASE_URL`; skips itself when unset) |
| `npm run test:db:postgrest` | Real PostgREST client tests for `src/db/*.js` (needs `LOOP_TEST_DATABASE_URL`, `LOOP_TEST_POSTGREST_URL` and the migrated DB; skips when unset) |
| `npm run test:e2e` | Playwright browser smoke suite (starts Vite in `e2e` mode; Supabase mocked at the network layer) |
| `npm run test:coverage` | Engine project with V8 coverage (reports in `coverage/`) |
| `npx vitest run tests/ui/Some.test.jsx` | One UI file |
| `npm run bench` | Engine benchmark register (non-blocking in CI) |
| `npm run build` | Production bundle |
| `cd mcp && npm run check && npm test` | Published MCP bundle freshness and MCP stdio e2e |

CI runs these jobs in `.github/workflows/app-ci.yml`:

- `app` — engine tests, UI tests (bounded workers), production build
- `db` — PostgreSQL 16 service, applies migrations 001–023 and runs `npm run test:db`, then starts PostgREST (`postgrest/postgrest:v14.5`) and runs `npm run test:db:postgrest`
- `e2e` — Chromium, Playwright smoke suite (artifacts uploaded on failure)
- `windows` — Node suites and prompt-pack freshness on Windows
- `performance` — benchmark register, non-blocking (wall-clock bounds depend on machine load)
- MCP bundle workflow — stale-bundle check and stdio end-to-end

### Running database tests locally

`npm run test:db` needs a disposable PostgreSQL database. It drops and recreates
the `public`, `auth` and `storage` schemas, applies
`tests/db/integration/bootstrap.sql` (stand-ins for the Supabase-managed
roles, auth functions, profiles/sibling tables and storage buckets), then runs
migrations `001`–`022` in order and the tests in `tests/db/integration`.

```sh
# example with a local Postgres or Docker
docker run --rm -d --name loop-test-pg -p 5432:5432 \
  -e POSTGRES_HOST_AUTH_METHOD=trust -e POSTGRES_DB=loop_test postgres:16-alpine
LOOP_TEST_DATABASE_URL=postgres://postgres@localhost:5432/loop_test npm run test:db
```

Without the env var the suite reports all tests as skipped, so `npm test`
stays database-free.

For the real-PostgREST client tests, start PostgREST against the migrated
database (role `authenticator` is created by the test bootstrap; local/CI
Postgres uses trust auth so no database password is stored) and point the suite at it:

```sh
docker run -d --name loop-test-pg -p 5432:5432 \
  -e POSTGRES_HOST_AUTH_METHOD=trust -e POSTGRES_DB=loop_test postgres:16-alpine
docker run -d --name loop-postgrest -p 3000:3000 \
  -e PGRST_DB_URI="postgres://authenticator@host.docker.internal:5432/loop_test" \
  -e PGRST_DB_SCHEMAS=public -e PGRST_DB_ANON_ROLE=anon \
  -e PGRST_JWT_SECRET="$LOOP_TEST_JWT_SECRET" \
  postgrest/postgrest:v14.5
# LOOP_TEST_JWT_SECRET: any 32+ character throwaway string
LOOP_TEST_DATABASE_URL=postgres://postgres@localhost:5432/loop_test \
LOOP_TEST_POSTGREST_URL=http://127.0.0.1:3000 \
LOOP_TEST_JWT_SECRET="$LOOP_TEST_JWT_SECRET" \
npm run test:db:postgrest
```

`tests/db/postgrest/harness.js` sits a small proxy in front of PostgREST: it
strips the `/rest/v1` prefix Kong normally strips and answers the minimal
`/auth/v1/token` + `/auth/v1/user` calls so each test can run as a real user
through a signed JWT. The exhaustive comment/proposal RLS checks from the old
manual Python scripts are ported to `tests/db/integration/*Exhaustive.test.js`
and run as part of `test:db`; the Python files under `supabase/tests` are kept
only as historical reference.

### Browser smoke suite

Playwright runs Chromium in desktop and phone viewports against
`vite --mode e2e` (`.env.e2e` has a dummy Supabase URL and key).
`tests/e2e/helpers.js` intercepts requests to that host and answers the public
simulator RPC and auth endpoints; everything else (React rendering, Recharts,
the engine Web Worker) runs for real. The suite is deterministic, needs no
secrets, and catches failures jsdom cannot. It is intentionally small; broader
authoring journeys are planned on top of the same harness.

## Setup and isolation

- `tests/setup.ui.js` installs shared jsdom polyfills (`ResizeObserver`,
  `matchMedia`, `scrollIntoView`, `PointerEvent`) and runs Testing Library
  `cleanup()` after every test. It deliberately does not clear storage (tests
  that need a clean store clear it themselves; some seed view prefs once in
  `beforeAll`). Override polyfills per test only when a test needs different
  behaviour (e.g. a phone viewport) and restore afterwards.
- `vitest.config.js` uses the `forks` pool for the UI project, a 15 s
  test/hook timeout, cleared mocks before each test, and a bounded worker
  count: up to 6 locally, 2 in CI via `CI_MAX_WORKERS`. Bounding the workers
  keeps heavy layout tests from starving and stops a runner losing a fork to
  V8 OOM.
- Tests must be deterministic. Use seeded PRNGs (the engine has no
  `Math.random`), never depend on wall-clock timing for correctness, and avoid
  fixed sleeps — use `waitFor`, `await act(...)`, or fake timers.
- UI tests that need a real browser feature (layout, pointer events, canvas,
  downloads, workers) belong in the browser e2e suite, not as CSS-string
  assertions in jsdom.

## Fixtures and baselines

- `tests/fixtures/*.json` are raw import-shaped models; run them through
  `prepareNewModelJson` before assuming positions/links. See
  `tests/fixtures/README.md` for each fixture's purpose.
- `resultsBaseline.test.js` pins numerical outputs. When an intentional
  engine/prompt change moves a baseline, explain the numerical delta in the
  pull request; do not update it to make a failing test pass without checking
  the cause.
- `PROMPT_PACK.md` is generated by `npm run prompt-pack` and byte-pinned.
- `layout-baseline.md` is produced by `npm run layout-baseline`.
- The MCP bundle in `public/downloads/` is regenerated with
  `cd mcp && npm run pack` and checked by CI.

## Flaky tests

A flaky test is a defect in the suite, not noise.

1. Reproduce on a clean checkout.
2. If it is a product race, fix the product.
3. If it is a test timing/ordering issue, make the wait deterministic or
   isolate the shared state.
4. If it cannot be fixed immediately, skip it with a comment naming the
   reason/ticket and record it in `docs/testing-plan.md`; do not add retries
   to hide it.
5. Re-enable only once it is stable across repeated runs and CI.

## Known non-covered areas

- Database tests use a vanilla PostgreSQL harness with Supabase schema stubs,
  and the PostgREST client project uses a proxy for the two auth endpoints
  (`/auth/v1/token`, `/auth/v1/user`) instead of the hosted Supabase GoTrue /
  Storage services and the sibling apps' real tables. Staging verification of
  RLS is still required before a migration is applied to production.
- Browser e2e currently covers the published simulator only. Authoring,
  canvas drag/tidy, import/export, Describe/Interview and accessibility
  keyboard flows are not yet in Playwright (jsdom component tests cover parts
  of them). See `docs/testing-plan.md` Phases 3 and 5.
