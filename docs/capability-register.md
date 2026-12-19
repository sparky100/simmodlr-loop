# Loop (SD-Studio) — Capability Register

**Status date:** 19 December 2026 · **Refreshed against `main` at** `f4adea8`, plus the critique work in this change

Register of what Loop does and does not do. Anything listed as **Supported** is implemented and covered by tests; where a benchmark exists it is benchmarked. It was refreshed from the code in December 2026 and replaces the October 2026 version; see "What changed in this refresh" at the end.

Status codes: **✓ Supported** · **◐ Partial** (present but materially limited) · **✗ Not supported**.

---

## 1. Numerical core and simulation

| Capability | Status | Notes |
|---|---|---|
| Single-stock exponential growth/decay | ✓ Supported — benchmarked | BM-1, BM-2, BM-3 (RK4 and Euler) |
| First-, third- and Nth-order material delays | ✓ Supported — benchmarked | BM-4, BM-5. `DELAY1`/`DELAY3`/`SMOOTH`/`SMOOTH3`/`DELAY_N`/`SMOOTH_N`/`DELAY_FIXED`; delays initialise to the input's first value and support variable delay times |
| Fixed-step Euler and RK4 integration | ✓ Supported | `src/engine/integrator.js`. RK4 on stocks; delay and stateful state advance by Euler (ADR-002), surfaced as a run warning |
| Adaptive / second-order integration | ✗ Not supported | Only Euler and RK4 |
| Non-linear table function relationships | ✓ Supported — qualitative | Linear + discrete interpolation, plus clamp or linear extrapolation modes. No analytical benchmark |
| Stochastic SD (noise terms) | ✓ Supported | `NORMAL`, `UNIFORM`, `TRIANGULAR`, `EXPONENTIAL`, `POISSON`, `LOGNORMAL`, and `PINK_NOISE(mean, sd, correlation time)` (correlated noise, exact first-order smoothing, statistics independent of DT; ADR-049); one draw per (call site, element, step), frozen across RK4 sub-stages; seeded `mulberry32`. Every sampler is tested against its mean, variance and (continuous ones) its CDF. No per-call seed argument and no truncated (min/max) NORMAL — imported seeds and clamps are dropped with a warning |
| Calendar time (actual dates on the axis) | ✓ Supported | `startDate` + a time unit; `DATE` in equations; a Simulation time ↔ Actual dates toggle on every run-view chart (Sprint S23) |
| SAVEPER (output save interval) | ✓ Supported | Recording cadence decoupled from DT; a positive whole multiple of DT |
| INITIAL TIME (non-zero start) | ✓ Supported | The run's time axis starts at `startTime` |
| Stock–flow semantics | ✓ Supported | Uniflow clamping at zero with a run warning (ADR-032); conservation-safe non-negative stocks (outflows constrained before integration) |
| Warmup period | ✓ Supported | The first N time units of output are discarded |
| Model-ended runs (`stopWhen`) | ✓ Supported | A model can end its own run when a variable crosses a threshold (`experimentDefaults.stopWhen`), so a run does not simulate on after the model has failed. A stopped run is reported as stopped, in the AI analysis and on the MCP, not as a full-horizon run |
| Run determinism and provenance | ✓ Supported | Immutable `model_snapshot`, `engine_version`, `prng_algorithm`, `base_seed` and `experiment_config` on every run, enforced by a Postgres trigger. No `Math.random()` anywhere in `src/engine/` |
| **Reproduce Run** | ✓ Supported | Re-runs a stored run from its own snapshot, settings and seed, and checks the new numbers against the original. Reports an exact reproduction, the largest differences, and warns when the engine version has changed (`src/engine/reproduce.js`) |
| Engine speed | ✓ Supported | Equations compile to closures once and are evaluated through them by default (the tree-walking evaluator remains for the equivalence tests); the scope is built once per run, models are cached, subscripted runs are about 15× faster than in October, published batches run on parallel workers and the editor keeps one worker between runs. Very large models are still slower than small ones; further engine speed work is not planned. `docs/performance-envelope.md` holds the older benchmark figures |

## 2. Model building and authoring

| Capability | Status | Notes |
|---|---|---|
| Stocks / flows / auxiliaries / constants / table functions | ✓ Supported | Table, Draw and Define (form) editors over one shared `model_json` |
| Dual-mode authoring (table + canvas) | ✓ Supported | Draw canvas (React Flow) and a spreadsheet-style Edit tab, editing the same model object |
| Classic SD notation — pipes, valves, clouds | ✓ Supported | ADR-031: heavy straight pipe-and-valve flows, cloud sources/sinks, causal links visually distinct from pipes, delay marks, optional R/B loop labels |
| Sub-models | ✓ Supported | Collapsible containers with headline variables (ADR-024), colour tags, canvas filter, per-lane layout. **Declared interfaces**: input and output ports, with units, so a sub-model says what it takes in and what it feeds (ADR-042). **Tested on its own**: a harness runs a sub-model in isolation, with a status that is computed (Tested in isolation, or Changed since last passing) and an Inspector action, *Test on its own*. A reviewer can open a collapsed box on the Run diagram without changing Design. Not nested; no scoped names; no live-linked template/instance reuse |
| Ghost / shadow variables | ✓ Supported | ADR-015, ADR-043 Batch 10 amendment. Explicit extra placements for auxiliaries, constants and table functions only; layout never creates ghosts. Legacy stock/flow entries are preserved and reported in Design → Model → Health. |
| Equation pattern templates | ✓ Supported — deterministic | ADR-021. 11 slot-based generic SD forms from the EquationEditor toolbar. No LLM |
| Comparison / logical operators | ✓ Supported | ADR-016. `<`, `>`, `<=`, `>=`, `=`, `<>`, `AND`, `OR`, `NOT` → 1/0, composing with `IF_THEN_ELSE` |
| Built-in function library | ✓ Supported | 49 functions: delays, stateful functions (`TREND`, `FORECAST`, `NPV`, `SAMPLE_IF_TRUE`), test inputs (`STEP`, `RAMP` with an end argument, `PULSE`, `PULSE_TRAIN`), safe division (`XIDZ`, `ZIDZ`), maths, lookups, random draws, `PINK_NOISE`, array aggregation (`SUM`, `MEAN`, `VMAX`, `VMIN`) |
| User-defined macros / functions | ✗ Not supported | The equation language is closed |
| Equation language semantics | ✓ Supported | One hand-written recursive-descent parser; no `eval`/`new Function`; quoted identifiers; scientific notation; `TIME`/`DATE` reserved |
| Graphical table-function curve editor | ✓ Supported | ADR-009. SVG drag-the-curve, augmenting the row table |
| Canvas auto-layout + annotations | ✓ Supported | ADR-008, ADR-026–ADR-030. dagre-based SD-aware lane layout, satellites, pinning, sticky-note annotations, per-element hide, zoom to 10% with a low-detail mode below 35% |
| First layout and tidy | ✓ Supported | The first layout uses the measured sizes of stocks and flows; a gentle tidy with a preview moves the layout without rearranging it. Layout streams are in `docs/` and ADR-026–ADR-030 |
| Molecule / multi-variable structure library | ✗ Not supported | Only single-equation templates and complete reference models |
| Model health scorecard | ✓ Supported | Design → Model → Health aggregates the validator's warnings by dimension (units, structure, evidence, readability), with the evidence-coverage panel and the causal-link drift check. The same grouping feeds the assessor (section 4) |
| **Model comprehension** | ✓ Supported | A "How this works" section in the Draw canvas's Inspector and a sub-model section in the Model tab, both derived from the model itself; an **Ask** tab takes a question about the model and answers it from those same derived facts. The derivation tree expands a formula into the values it is built from; the sub-model boundary says what it takes in and feeds out. A long formula also gets a **formula outline**: the expression read as nested blocks (sums, products, the capped/uncapped branch, function calls), with its size, its repeated subexpressions badged, and every name answering "what is this?" on hover — in the Inspector, on each Define card, in the Table view's formula cell, and as indented parts in the printed documentation. No tool in the field offers any of these |
| Dependency view | ✓ Supported | Shows what a variable depends on and what depends on it, in either direction or both. It groups by sub-model with a boundary view (blocks per home sub-model, capped expansion of high fan-in variables), keeps feedback partners apart, can show **one loop on its own** or the loops through a variable, and has a one-row header with icons and tooltips |
| Loop drawing (Explore loop) | ✓ Supported | A loop is drawn as a loop: a ring for short loops (a circle, on a phone too) and a rectangle for long ones, with the R/B marker, side boxes clear of neighbours, and "Open in Explore" from the canvas loop chip. Each loop carries a name and a code ("Name · B4") that is the same everywhere (ADR-050 adds a label filter) |

## 3. Arrays, subscripts and disaggregation

| Capability | Status | Notes |
|---|---|---|
| Subscripted variables | ✓ Supported | Multi-dimensional (ADR-004, ADR-033); `Var[Element]` indexing; same-dimension bare references; per-element equation overrides (`exceptEquations`); `SUM`/`MEAN`/`VMAX`/`VMIN` aggregation |
| Arrayed scenario and sweep overrides | ✓ Supported | `id::element` override keys |
| Marked-dimension aggregation (`SUM(x[dim!])`), dimension mapping, subranges | ✗ Not supported | ADR-033 deferrals |
| Multi-dimensional XMILE (2-D) | ✓ Supported | Any number of dimensions on import and export, with per-element equations and values (ADR-048). `x[Dim]` references become bare references or per-element equations; subrange mapping depends on the file declaring the subrange |

## 4. Analysis and validation

| Capability | Status | Notes |
|---|---|---|
| Structural loop detection + R/B classification | ✓ Supported | `src/engine/loops.js`; de-duplicated (ADR-034) |
| Equation-derived polarity inference | ✓ Supported | ADR-034. Conservative sign inference — `+`, `−` or `unknown`, never a guess. A stale drawn polarity is flagged (W23) |
| Equation ↔ causal-link drift detection | ✓ Supported | W22: an arrow whose target's equation does not reference its source is flagged |
| Units-consistency checking | ✓ Supported — dimensional | ADR-005, ADR-038. A unit registry gives each known symbol a dimension and a scale, so a *scale* mismatch ("people/month" against "people/year", GW against MW) is distinguished from a *dimensional* one ("people" against "GW"), and the warning names the factor by which the values are off. An equation's inferred units are checked against the units the variable declares, as a warning. `convertUnits` is available to the app and the MCP server. The engine still does not rescale a model. The AI builders put units on every element they create |
| **Policy / scenario optimisation** | ✗ Not supported | Parameter calibration exists, but nothing searches a policy space for a stated objective |
| Parameter calibration against empirical data | ✓ Supported | ADR-035. Nelder–Mead over selected constants, bounded by their own min/max; objective is the mean of per-target normalised RMSE. Never applied without review |
| Monte Carlo simulation | ✓ Supported | Up to 300 runs; independent or Latin hypercube sampling; uniform/normal/triangular/lognormal inputs; 5th–95th and 25th–75th percentile bands; seed-reproducible. With stochastic terms on, each run gets its own noise seed derived from the batch seed (default), so equation noise widens the bands; "same in every run" holds it fixed (ADR-049). No confidence interval on the percentiles and no adaptive run count |
| Sensitivity ranking (tornado) | ✓ Supported — Spearman and one-at-a-time | `src/engine/sensitivityRanking.js`. Spearman rank correlation, and a one-at-a-time tornado. A sweep can measure at a chosen time, on several outputs, with log steps; the base run is marked on the chart and the run table shows the change from it; runs that change the output's behaviour are flagged; on/off switches are not offered as sweep parameters. PRCC is not implemented |
| Two-parameter sensitivity grid | ✓ Supported | ADR-020. Opt-in heatmap, up to 6 × 6 runs |
| Model fit against empirical data | ✓ Supported | RMSE, MAE, MAPE, R², with a plain-language verdict. Subscripted series are named but not scored |
| Goals | ✓ Supported | Final / mean / peak / always / never goals with comparators, evaluated per run and per scenario. A model's stored expected-value tests are a separate capability (Model test suite, section 6) |
| Reality checks / extreme-condition battery | ✓ Supported | `src/engine/extremeConditions.js`. Drives each constant to zero and to an extreme, flagging errors, non-finite values and stock violations |
| **Loop dominance analysis** | ✓ Supported | ADR-036. Which loop was in charge, and when: phases, per-loop share of the run and per-loop share at the end, a ranked list, user-named loops. Subscripted models are scored element by element (ADR-041), and the loop cap counts distinct Design loops rather than element copies, so a segmented model is analysed as long as its mechanisms fit; when the quick analysis still can't rank a model, the full loop analysis starts for that run instead of an empty page |
| Runtime causal tracing | ◐ Partial | `src/engine/causalTracing.js`. One-hop drivers and uses (a causes strip). No recursive causes/uses tree and no exportable causal table |
| Approach analysis ("Excel or Loop?") | ✓ Supported | `src/engine/approachAnalysis.js`. Dependency graph from the equations, iterative Tarjan SCC, a verdict plus reasons and suggestions. Does not test what happens when a loop is cut |
| Leverage points and system archetypes | ◐ Partial | ADR-018, amended October 2026. Both analyses exist and are tested, but neither is displayed: the Design panels were removed as noise — they restated loops, coverage and health under borrowed names. `leveragePoints.js`'s tiers still reach the AI as grounding; `archetypes.js` has no surface. Never a diagnosis, never blocking |
| Validation rules | ✓ Supported | 12 error codes (E1–E12) and 25 warning codes (W1–W25), plus the flow-vs-stock, delay-time-unit and units-against-declared checks. W24/W25 are readability notes — a formula that nests too deep, an auxiliary that only renames another. A delay built from stocks counts as a delay. Errors block a run; warnings never do |
| **Model assessor** | ✓ Supported | Four separate verdicts — **Sound**, **Robust**, **Substantiated**, **Readable** — in Run → **Assess** and on the Overview card, each with a summary and the findings behind it. A row opens only when it has findings, and every "worth a look" row does: Sound lists the unit, structure and simulation warnings its headline counts (grouped as Model → Health groups them, with a pointer there), and Readable's headline names the formulas that nest too deep and the variables that only restate another. Robust covers non-finite values, clamping, oscillation judged in time units against DT (negligible drift counts as steady) and a DT comparison that declines when the two time axes differ. A full **DT assessment** (the step-size study) is in Run Settings and on the MCP as `loop_check_step_size`; `loop_assess_model` is the tool for the verdicts |
| **Design review** | ✓ Supported | One section in Run → Assess, built by `src/engine/modelCritique.js` on top of `src/engine/designReview.js` (see "Model critique against the SD method", section 9). Kept as its own row because `loop_design_review` still exists on the MCP, as an alias of `loop_critique` |
| Formula shape and descriptions | ◐ Partial | The generation prompt asks for nested sub-calculations to be named steps and for a one-line description on every variable, and the MCP's example model demonstrates both. `src/engine/formulaShape.js` measures nesting depth (on the outline tree, so a long flat sum passes), restating aliases, and description coverage; W24/W25 report them. Nothing is split automatically and no name is suggested |

## 5. Data attachment

| Capability | Status | Notes |
|---|---|---|
| Empirical data on evidence records | ✓ Supported | Inline `dataPoints` with CSV import/export; time-based only |
| Reference-mode sketching | ✓ Supported | Point-based SVG curve editor, or a link to an evidence record's points |
| Data sources beyond CSV | ◐ Partial | Excel (`.xlsx`) and dated CSV import into an evidence record, and `DATA(series[, fallback])` reads it in equations (ADR-047). No database, REST or live connection, no refresh from a URL, no MCP file import |
| Evidence and assumption provenance | ✓ Supported | ADR-017. A generic `backingLinks` join to any target type (stock, flow, variable, causal link, reference mode, feedback loop), with contested flags, staleness (W15) and loop-centrality warnings (W12/W13) |
| Empirical data on a calendar-date axis | ✗ Not supported | Time-based data only (ADR-018) |

## 6. Interchange and export

| Capability | Status | Notes |
|---|---|---|
| XMILE import / export | ✓ Supported | ADR-003, ADR-037, ADR-048. Names resolve by XMILE's rules (case-insensitive; spaces, underscores and `\n` alike). Functions map both ways (`SMTH1`, `SAFEDIV`, `INIT`, `DELAY`, `PULSE`, `INT`, `MOD`, `LOG10`, `IF … THEN … ELSE`, `table(x)`). Modules flatten into sub-models; groups ↔ sub-models; expression macros are expanded; Stella graphical functions (`<xscale>`, `sep`, standalone `<gf>`, expression inputs) are read. An import report lists what was changed, dropped or needs review, before the model is created. Conveyors, queues and leakage flows are rejected with a pointer to the AI route. 90 of the 123 SDXorg XMILE test files reproduce their reference output (the rest are broken conversions or need non-negative stock semantics) |
| **Vensim `.mdl` import** | ✓ Supported — scalar | ADR-037. The native Vensim text format: `INTEG` net decomposition, `WITH LOOKUP` synthesis, control-variable capture. Diagram (sketch) coordinates, subscripted Vensim variables, macros, conveyors and multi-module files are rejected. Subscripted `.mdl` is deferred as **M6b** |
| Model export — JSON | ✓ Supported | Access & Sharing → Export JSON; round-trips through the library's Import JSON, including saved scenarios |
| Results export | ✓ Supported | CSV (with a Date column in calendar mode, and comparison runs joined by time value), run-analysis JSON and Markdown, chart PNG |
| Model test suite | ✓ Supported | A model's own regression tests. Record what a run produced (a stock's final value, its mean, its peak, its value at a time), and every later run is checked against it — green or red, with the deviation. Run → **Tests**. Also on the MCP as `loop_assert_model`, alongside the goal assertions (a goal that must hold at every step). |
| Model documentation | ✓ Supported | The document about the **model**: a per-variable listing — equation, units, description, a stock's inflows and outflows, and the evidence and assumptions behind each element — as printable HTML or Markdown. It lives on the **Design** canvas, next to the diagram export, and is built from the live model; the MCP's `loop_document` and the published page use the same source. Sub-models are described by what they take in and feed. Evidence source URLs are safe links (ADR-051) |
| Standalone diagram export | ✓ Supported | The model canvas as a PNG, from the Design toolbar |
| Export to code (Python) | ✗ Not supported | Loop cannot export a model as Python code |
| Other vendor formats | ✗ Not supported | Binary model files (such as `.vdf`), `.xlsx`, and other tools' project files are not read |

### Interchange deferral: M6

**M6a (2-D XMILE) landed in ADR-048.** **M6b — `.mdl` arrays** is still deferred: parse Vensim `:SUBSCRIPT:` declarations and subscripted variables, map dimension names to Loop ranges, and translate `Var[Dim]`, per-element constants and `SUM(Var[Dim!])`. Until then a subscripted `.mdl` fails loudly; export it from Vensim as XMILE, or use Export JSON / Import JSON or the AI route.

## 7. Results, runs and reproducibility

| Capability | Status | Notes |
|---|---|---|
| Run history and results storage | ✓ Supported | Every run stores its own model snapshot and complete results, so history survives later edits to the model |
| **Run notes and archiving** | ✓ Supported | `sd_runs.notes` and `sd_runs.archived` are writable and surfaced. Both columns existed in the schema from the start but had no UI and were never written |
| **Cross-model run search** | ✓ Supported | A "Recent runs" library tab searches every run the signed-in user can see, by run name or note |
| Run history paging | ✓ Supported | The list pages rather than truncating silently, and reports the true total ("50 of 212") |
| Saved-run comparison overlays | ✓ Supported | Any saved run can be overlaid on the results charts, tables and exports |
| **Run a saved scenario** | ✓ Supported | The Run tab can run a saved scenario instead of the base model, so Dominance, AI Insights, Tests, the replay and the run report can all look at a scenario on its own. Scenarios also run from Run → Scenarios as a comparison with the base |
| Live Parameter Sliders | ✓ Supported | Grouped by sub-model; the constant's own min/max bounds are used, not a synthetic ±50% range |
| Canvas replay (scrub) | ✓ Supported — scrub, not live | ADR-010, ADR-014. A completed run's values scrub onto the canvas with per-node badges, tank-fill and sparklines. **No live streaming during a run** (`RUN_ANIMATED` is a stub) |
| Results presentation | ◐ Partial | At a glance, filters, tile metrics and a Scenario list; per-variable, overlay, **Data table**, **Raw data** and diagram views; goals. Run settings filter the Outputs and Slider lists and use the full width on a wide screen; phones get a compact run screen. No dual-axis chart, no combined chart+table split and no event markers on charts |
| **Output sections** | ✓ Supported | Named, ordered groups of outputs, saved on the model (Run → Settings → Output sections). They order the CSV columns, the run report, the model documentation and the published output list, and they are the rows of the **financial table**. Results charts and metric cards stay grouped by sub-model. One accessor (`engine/outputGroups.js`), so no two surfaces can disagree about what is shown or in what order |
| **Data table** | ✓ Supported | Results → **Data table** (called the Financial table before December 2026; it reads any units, not only money): the output sections as rows, reporting periods as columns (year/quarter/month from the Start Date, or equal slices). Each row carries its rule — a rate is summed over the period (converted from the rate's own time unit), a level read at period end, a per-unit figure averaged — and a period the run only partly covers is marked. Scope ticks choose which sections the table shows, so a finance-only table can sit beside Customers charts. **Download CSV** exports exactly the table on screen, with raw numbers, units and the rule per row. **Comparison**: pick another run (a saved comparison, or a published case) and show its values or its difference from this run. The **published simulator** offers the same table, limited to the owner's exposed outputs, with the download behind the page's downloads switch. The **run report** prints a Results by year page (annual, chunked for width), and the **MCP** exposes the same table as `loop_statement`. **No subtotals or uncertainty bands** |
| Model version history | ✓ Supported | ADR-006. Explicit checkpoints, immutable `model_json`, restore into the working model. **No diff between versions** |

## 8. Collaboration, publishing and access

| Capability | Status | Notes |
|---|---|---|
| Named collaborators | ✓ Supported | ADR-011. Viewer/editor invites by email, resolved through `auth.jwt()->>'email'` and enforced by RLS |
| Public models and view-only visitors | ✓ Supported | A visitor who is neither owner nor editor opens read-only and can make a copy |
| Optimistic concurrency | ✓ Supported | ADR-023. `row_version` compare-and-swap; a conflict dialog checkpoints both sides before offering "Keep mine" / "Take theirs" |
| Model lock | ✓ Supported | `sd_models.is_locked`, enforced by a database trigger |
| **Comments on model elements** | ✓ Supported | ADR-045. Threads anchored to a variable, assumption, evidence record, causal link, scenario, proposal or the model as a whole (a root comment plus replies, and a *challenge* kind that disputes an assumption), so a reader can say why they disagree where the assumption lives. Stored in `sd_model_comments` (migration 020) and enforced by row-level security |
| **Scenario proposals** | ✓ Supported | ADR-046. A proposal is a scenario with a status (open, adopted, declined): a reviewer changes constants or initial values and says why, and the owner sees both runs side by side with the baseline on a review screen before accepting. Results are recomputed, not stored. Proposals cover values only, not equations or structure (migration 021) |
| **Live co-editing** | ✗ Not supported | ADR-011 Phase B. No presence, no CRDT/OT. Comments and proposals (below) are the supported way to review |
| **Published simulator** | ✓ Supported | A public page at a stable URL where anyone — no account needed — can open the model, move the parameters the owner exposed, and watch the results. The model runs in the visitor's browser, so it cannot touch the owner's model and costs nothing per viewer. The owner chooses what is exposed and gets a link and an iframe snippet. **Published cases**: some of the model's saved scenarios can be published as named cases a visitor can select — the scenarios are the deliverable and the sliders are the toy, because a client wants the cases you ran for them, with the reasons. **The case comparison** puts them side by side: one chart per output with a line per case, and a goals table saying which case met which target. **Documents**: a visitor can download the model documentation and the case comparison as PDFs (the browser's print-to-PDF), unless the owner switches downloads off. The owner can also choose to share the Overview notes (shown under "About this model") and the evidence and assumptions (in the documentation); both are off by default and read live. **Also**: headline numbers, event bands, precomputed runs for fast first paint, and a consolidated segment view for segmented models, with the data table following it. ADR-039 |
| Community / model gallery | ✗ Not supported | Public models exist, but there is no template publishing, forking, rating or gallery |

## 9. AI assistance

| Capability | Status | Notes |
|---|---|---|
| Model generation from a description | ✓ Supported | The Describe tab: generate → validate-and-repair → quick test run → per-kind diff → Diagram preview, with the user's evidence, assumptions and loop names preserved. Causal links read "from → to (sign)"; **Add equations** fills in equations on an existing structure (after an Interview too), a deliberate zero is not "still empty", names with spaces are written in quotes, and a sketched reference mode can be fitted numerically. One prompt pack gives Describe, Interview and the MCP the same rules for a good model, with element kinds defined once |
| AI-led interview elicitation | ✓ Supported | Three SD-native strategies (reference-mode-first, GMB causal mapping, structural iceberg), one question per turn, convergence detection, resumable sessions |
| Run narrative and Q&A | ✓ Supported | Grounded in deterministic findings (loops, dominance, fit, validator health, goal outcomes) that the model is told not to re-derive. **Ask** answers about the whole model, a variable or a sub-model from the model's derived facts **and the last run**: loops ranked by share and time in charge, headline figures, the variable's start, peaks, end and trend, goals, definitions, backing and ports. A variable the run did not record is said so, not guessed |
| Anomaly detection and explanation | ✓ Supported | Detection is deterministic, not AI: negative stocks (first crossing, minimum, when) and missed goals. The AI explains the one you choose |
| Experiment proposals | ✓ Supported | Up to three runnable sensitivity/scenario proposals; names are resolved to ids in app code, and an unusable proposal is dropped with a visible reason rather than lost |
| Model critique against the SD method (the Design review section) | ◐ Partial | Run → Assess has one folded **Design review** section, grouped by the method's questions (purpose, boundary, reference mode, dynamic hypothesis, behaviour, testing), with one not-checked list. It is built from the design review rules (stocks with no flow, no feedback, inputs on a set path, no notes or goals, no reference mode), the assessor's findings, which loop was in charge and a count of variables with no units. The MCP has `loop_critique` and `loop_design_review`, which return exactly the same text and JSON as this section (the second is an alias kept so existing prompts do not break). An optional AI write-up may only word those findings: each paragraph must cite finding ids, and a paragraph is dropped if it cites none, or adds a number or a quoted name the cited findings do not state. **Tuned on real models (2026-12-19):** the 11 templates, the test fixtures, the three supplier models, Heat Pumps Installations and the runner model. Removed a "no delay in any loop" finding that was wrong on stock-built delays and oscillators; loop handover is only reported for three or more loops that each held control for a tenth of the run; clocks are not reported as set-path inputs; evidence coverage and warnings are one finding; findings every model gets until annotated rank last. **What the section shows:** only sections that have findings, then a "Checked and clear" list of plain facts (what is recorded for purpose, that no input follows a set path, the feedback structure found, that the model runs and the four checks raise nothing). It claims nothing for what it could not check, and prints no list of limits; the limits go only into the AI write-up's prompt so it does not overclaim. **What it is not:** a free-form review. It cannot say the boundary is wrong for your question, that an important variable or feedback is missing, or that units mean something different from what the equations do, and "checked and clear" is not the same as sound. Loop behaviour is only included when a run exists and the loop analysis covers the model. **Still weak:** the rules were checked on models up to about 1,000 variables, but not read against a real AI write-up (no AI key was available), and very large models hit the loop analysis cap so show no behaviour findings |
| Help assistant | ✓ Supported | Streamed, grounded in the user guide |

## 10. Platform and interoperability

| Capability | Status | Notes |
|---|---|---|
| **MCP server (agent access)** | ✓ Supported | 28 tools (MCP 0.8.105): build, validate, assess, review the design, critique against the method, run, explain, test, fit and calibrate a model; compare scenarios, sweep, Monte Carlo, extreme-conditions and step-size checks; documentation, version diff and units checks; and `loop_edit_model`, which changes part of a model (links, goals, tests, reference modes) and keeps everything else. A sub-model can be tested on its own (`subModelId`). JSON output on the analytic tools; a segmented output is reported per element. A local server over plain JSON model files — no account, no data leaves the machine. Kept in step with the app by CI |
| **Claude plugin** | ✓ Supported | The MCP server and a modelling skill (`loop-modelling`) are packaged as a Claude plugin in the `simmodlr-loop-plugin` repository, so an assistant can build and check a Loop model. A hosted MCP with sign-in (OAuth) is not available, and the plugin is not yet listed in a directory |
| Programmatic run API | ✗ Not supported | No HTTP endpoint and no library API (the MCP server is the only programmatic surface) |
| Web hosting and self-hosting | ✓ Supported | Static SPA + Supabase; Cloudflare Pages, Netlify, Vercel and plain static hosting. `DEPLOY.md` takes a fresh clone to a running copy: platform SQL for your own Supabase project and a Loop-only AI proxy. The repository is open source under the MIT licence |
| Continuous integration | ✓ Supported | `app-ci.yml` runs the engine suite, the UI suite and the production build on every push and pull request |
| Offline / PWA | ✗ Not supported | No service worker and no offline mode. The MCP server runs fully locally, and the app can be self-hosted, but the app needs a network and a Supabase project |
| Accessibility conformance | ✗ Not audited | WCAG 2.1 AA audit still deferred, though `aria-pressed`/`role="group"` patterns, a high-contrast theme and a CVD-checked chart palette are in place. |

---

## What changed in this refresh

The previous version was dated 20 October 2026. Since then about 280 pull requests have landed. Added or corrected here:

- **Understanding a model:** the dependency view and one-loop focus, loop drawing and loop codes, Ask with the last run's data, the Explain panel.
- **Trusting a model:** the assessor's four verdicts, the DT assessment, oscillation judged by DT, equation units against declared units, the design review, the model's own tests, and sub-model tests.
- **Sub-models:** declared ports and testing a sub-model on its own.
- **Collaboration:** comments on model elements, scenario proposals with a review screen, and running a saved scenario on the Run tab.
- **Engine:** compiled closures, caching, faster subscripted runs, `stopWhen`, RAMP's end argument, stochastic features (per-run noise, pink noise), and XMILE gap-fill.
- **Publishing and platform:** headline numbers, event bands, precomputed runs and segment views on the published page; 28 MCP tools; the Claude plugin; self-hosting and the MIT licence.
- **Corrected as stale:** the engine-speed row (the October row described the tree-walking evaluator), the goals row (model tests exist), model critique (partial: now a grounded critique, not a free-form one), version diff and the function count (49).

## What is still not supported, in one place

Deliberate scope decisions and known gaps, collected so nobody has to read the whole register to find them:

- **Unit conversion is available but not applied.** `convertUnits` converts a value
  between compatible unit expressions, and the units check names the factor
  when a model's units are on the wrong scale — but the engine never
  silently rescales a model, because only the modeller can say whether a
  factor-of-12 flow was a units mistake or a modelling decision.
- **The unit registry is curated, not exhaustive.** A symbol it does not
  cover gets the older symbolic treatment, so an incomplete registry
  degrades the check rather than producing wrong answers.
- **Very large models** — closures made the engine much faster, but speed work beyond that is not planned.
- **Live simulation streaming** — scrub only (`RUN_ANIMATED` is a stub).
- **Live co-editing** (ADR-011 Phase B).
- **Published-simulator extras** — the simulator is a page and an iframe; there
  are no per-viewer dashboards, no per-viewer run history, no password or
  expiry on the link, and no live data behind it (ADR-039).
- **External data sources** — Excel and dated CSV import, and `DATA()`, are built.
  There is no database, REST or live connection, no refresh from a URL and no
  MCP file import. Design and remaining build order: ADR-047 (data in evidence
  records, read by `DATA()`, refreshed on request, never fetched during a run).
- **Subscripted `.mdl` import (M6b)** — XMILE arrays of any dimension and
  scalar `.mdl` work; Vensim `.mdl` arrays are rejected, not partly imported.
- **Code-first export** — no Python, no HTTP run API.
- **User macros and functions.**
- **Policy / scenario optimisation** — calibration exists, search does not.
- **Molecule / structure library** — sub-models are copied within a model only; the cross-model library in ADR-042 (phase 3) is not built.
- **Version diff in the app** — the MCP's `loop_diff_models` compares two model files; the app does not show a diff between versions.
- **Exportable causal table and delay hunting** — runtime tracing is one hop; nothing cuts a loop to test it.
- **Hosted MCP with sign-in (OAuth) and a directory listing** — the plugin and the local server are available.
- **Community gallery and template publishing.**
- **Presence and live co-editing, offline/PWA, and a WCAG 2.1 AA audit.**
- **GIS / geography** — out of scope.
- **Agent-based and hybrid DES/SD modelling** — out of scope.
