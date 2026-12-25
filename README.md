# Loop

Browser-based, no-code System Dynamics modelling tool implementing the Forrester-Sterman methodology.

Build a model by answering an **Interview**, describing it to AI (**Describe**), or drawing it (**Draw**); run it, see which feedback loop drives the behaviour, test sensitivity and scenarios, fit it to data, and publish it as a stand-alone simulator. An AI assistant on your computer can also build, run and save Loop models through the [local MCP server](mcp/README.md). New to Loop? Read the **[User Guide](USER_GUIDE.md)** (the in-app Help Assistant is grounded in it).

## Getting Started

```bash
npm install
cp .env.example .env  # edit with your Supabase credentials
npm run dev
```

## Deploy your own

See **[DEPLOY.md](DEPLOY.md)**: Supabase setup (platform SQL, migrations, auth), the AI proxy function, building, and hosting on Cloudflare Pages or any static host.

## Tech Stack

- React 18 + Vite 8
- @xyflow/react for visual canvas
- Recharts for charts
- Supabase for persistence
- Vitest for unit and integration tests, Playwright for browser end-to-end tests

## Scripts

| Command | Description |
|---------|-------------|
| `npm run dev` | Start dev server (localhost:5173) |
| `npm run build` | Production build |
| `npm run preview` | Preview production build |
| `npm test` | Run all tests |
| `npm run test:engine` | Run engine tests (node) |
| `npm run test:ui` | Run UI tests (jsdom) |
| `npm run test:fast` | Node-side tests only (engine, MCP, db); skips the UI, benchmarks and real-Postgres suites |
| `npm run test:db` | Database integration tests (migrations and row-level security) |
| `npm run test:e2e` | Browser end-to-end tests (Playwright) |
| `npm run bench` | Run benchmark register |

## Architecture

See [Claude.md](Claude.md) for the full architectural contract.

Key constraint: **three-directory separation** — `src/engine/` (pure JS), `src/ui/` (React only), `src/db/` (Supabase CRUD only).

## Where things are

| Looking for | Go to |
|---|---|
| Using Loop | [USER_GUIDE.md](USER_GUIDE.md) |
| Connecting an AI assistant (local MCP server) | [mcp/README.md](mcp/README.md) |
| The model JSON format | [docs/model-json-format.md](docs/model-json-format.md) |
| Deploying your own copy | [DEPLOY.md](DEPLOY.md) |
| What shipped, and the decisions behind it | [AGENTS.md](AGENTS.md) |
| The architectural contract | [Claude.md](Claude.md) |
| Architectural decisions (ADRs) | [docs/decisions/](docs/decisions/) |

## Licence

MIT. See [LICENSE](LICENSE). Third-party test fixtures keep their own licences, such as `tests/fixtures/xmile-sdxorg/LICENSE`.
