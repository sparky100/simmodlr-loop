# Loop

**Build a system dynamics model by talking it through, and see which feedback loop is really driving the behaviour.**

Loop is a free, open-source, browser-based tool for system dynamics (the Forrester and Sterman method). You don't need to know the notation to start: answer an interview, describe your problem in plain English, or draw it yourself. Loop then runs the model, shows you what it does, and is honest about how far to trust it. Live at **[loop.simmodlr.app](https://loop.simmodlr.app/)**.

![A stocks and flows diagram of an epidemic in Loop](docs/images/loop-stocks-and-flows.png)

## What you can do with it

### Start from the problem, not from the notation

- **Interview**: a guided, one-question-at-a-time conversation that maps what affects what, the boundary, and the behaviour you are trying to explain. It draws the picture as you talk, shows it back to you in plain English, and lets you correct it. Works on a phone, with voice, and collaborators can see the draft and comment.
- **Describe**: say what you want in plain language and review a proposed model before it touches yours. AI can also add equations and units to a structure you already have, but only where they are empty. It never overwrites what you set.
- **Draw**: a classic stocks-and-flows canvas (or tap one variable then another to link them on a touchscreen). Bring models in from Stella, Vensim or Insight Maker (XMILE and MDL), from a JSON file, or from a causal map made in [Lens](https://github.com/sparky100/lens).

![The Interview draft map, grouped into sections with the model boundary marked](docs/images/loop-interview-map.png)

### See what drives the behaviour

Run the model and see the curves, then ask *why*. Loop finds every feedback loop, names it (R1, B4 and so on), and shows which one is **in charge** at each moment of the run. The diagram replays the run with the material flowing along the pipes.

![Replaying a run with the balancing loop in charge highlighted](docs/images/loop-in-charge.png)

![Run charts for an epidemic model](docs/images/loop-run-charts.png)

### Test it, then fit it to the evidence

- Sliders, saved **scenarios**, and a **Sensitivity** tab (one or two parameters, tornado, Monte Carlo). It flags where a small change flips the *shape* of the behaviour.
- **Fit to data**: import a CSV or Excel sheet (dates become model time), see how far the model is from the data, and search for better constant values. It never makes things worse, and **Apply** is checkpointed and undoable. `DATA(series)` lets imported history drive an equation directly.
- **Assessment** gives four separate verdicts, never one score: is it **Sound**, **Robust** to the step size, **Substantiated** by evidence, and **Readable**. A **Design review** asks whether the boundary, reference mode and feedback structure look right, and says plainly what it did not check.

![Fit to data: the model against real data, and the search for better values](docs/images/loop-fit-to-data.png)

### Keep big models understandable

Group a model into **sub-models** with a declared interface. Loop explains how each part works, warns when something crosses the boundary without a port, and draws the **dependency view**: everything a variable reads and everything that reads it.

<table>
<tr>
<td><img src="docs/images/loop-sub-models.png" alt="Sub-models with a stated boundary and a how-it-works panel"></td>
<td><img src="docs/images/loop-dependency-view.png" alt="The dependency view for a sub-model"></td>
</tr>
</table>

### Share it

- Publish a model as a **stand-alone simulator** page that anyone can play with, no sign-in needed.
- One **Report** button makes a picture, the model documentation, a run report, or a pack of several. Share models with collaborators for view or edit, with comments and proposed scenarios.
- Versions: manual checkpoints you can restore.

### Use it from your AI assistant

The [local MCP server](mcp/README.md) (and the [Loop plugin](https://github.com/sparky100/simmodlr-loop-plugin) for Claude) lets an AI app on your computer read Loop's format, validate, run, explain loops, compare scenarios, fit to data, and save or open models. Everything runs locally, and it needs no Loop sign-in. The optional [Prompt Pack](PROMPT_PACK.md) does the same job for any chat assistant.

## Status

Loop is in active development and runs in production. Recent work (December 2026): the Interview rework and shared draft maps, a much more honest Fit to data, spreadsheet import and `DATA()`, stated-versus-inferred AI provenance, loop codes used consistently, and compact phone layouts throughout. Current priorities, what shipped and the decisions behind it are in [AGENTS.md](AGENTS.md) and the [decision records](docs/decisions/). It is MIT licensed; the test suite covers the engine, the UI, the MCP server, the database (including row-level security) and browser end-to-end flows.

New to Loop? Read the **[User Guide](USER_GUIDE.md)** (the in-app Help Assistant is grounded in it).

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
