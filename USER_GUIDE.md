# Loop — User Guide

*This guide is written for someone using Loop for the first time: an analyst, student, or team member trying to understand how something changes over time — inventory, population, cash, adoption, whatever it is. It assumes no background in "system dynamics" as a formal discipline. Every screen and button name below is the actual name in the app. Callout boxes marked ⚠️ point out places where the interface uses jargon or behaves in a way that isn't self-explanatory.*

*Last updated: 2026-10-31.*

---

## 1. What Loop actually does

You're modeling something that changes over time and depends on itself — the more inventory you have, the more you can ship, which drains the inventory; the more people already have a disease, the faster it spreads. Loop lets you build a small diagram of the things that build up or drain (**Stocks**), the rates that move between them (**Flows**), and the values that connect them (**Auxiliaries** and **Constants**), then simulate it forward in time and see the result as a chart.

You don't have to build the diagram by hand — the fastest path for a first model is: describe what you're modeling in plain language on the **Design** tab's **Describe** sub-tab, let AI draft a first version, review it, then simulate it on the **Run** tab.

## 2. Signing in and starting a model

After signing in, you land on the **Model Library** — a grid of your saved models, a search box, and tag filters, with tabs for **My Models**, **Public Models**, **Shared with me**, **Templates**, and **Recent runs**. If you have no models yet, you'll see *"Start your first model"* with two buttons: **Use a Template** and **Create a Model**.

Click **Create a Model** (or the **+ New Model** button once you have models). A dialog asks for a **Name** (required) and an optional **Description**, then a **START WITH** section with the options below:

- **Model assistant** (marked *Recommended*, ✨) — describe your model in plain language and let AI draft it. This is the easiest starting point if you've never built one of these before.
- **Draw** (✏️) — start on a blank canvas and build it by hand, node by node.
- **Use a template** (📋) — start from one of the built-in example models (§10 has more on picking one).
- **Import JSON** — upload a `.json` file previously exported from Loop.
- **Import XMILE / Vensim** — upload a `.xml` / `.xmile` / `.stmx` / `.mdl` file from another system-dynamics tool (Stella, Vensim, Insight Maker, …). Loop reads names the way XMILE does (case doesn't matter, and spaces and underscores are the same), translates XMILE functions such as `SMTH1`, `SAFEDIV`, `INIT`, `DELAY` and Stella's one-step `PULSE` into Loop's own, flattens modules into sub-models, expands macros, reads Stella's graphical functions, and imports arrays of any number of dimensions. Before the model is created, Loop shows an **import report** in three parts: what it changed to fit Loop, what it left out, and what needs your review (an equation it couldn't translate, a name that refers to nothing, a `???` placeholder). Conveyors, queues and leakage flows stop the import with a message, because Loop has no equivalent. For larger arrayed models, or ones using those features, use the AI route instead: download the **AI Prompt Pack**, or connect an assistant through Loop's MCP server, and have it rebuild the model as Loop JSON.
- **Paste model** — paste model JSON straight from the clipboard.

**Data from a spreadsheet.** In Define → Evidence, a data record has **Import CSV / Excel** (choose the sheet, the date column and the value column; dates become model time). Under **Use in equations**, give the record a **Series name** (for example `cap_unit_rate`), a unit, and whether to **join with a line** or **hold until the next point**. Any equation can then read it with `DATA(cap_unit_rate)`; `DATA(cap_unit_rate, formula)` uses the formula where the data runs out, so history can drive the model up to today and its own feedback take over. Data is an input from outside the model, so it adds no loop, and nothing is fetched during a run. The record keeps where the numbers came from (file, sheet, column, date, a fingerprint) and Model Health says when data ends before the run does, or is due an update (**Updated** and **Data to**).

These import paths are the power-user route, not where a first-time user should start. The library header also has **Connect AI app**, which lets an AI app on your computer (such as Claude) build, run and save Loop models for you; the files it saves come in through **Import JSON**.

On import, Loop checks causal links with unspecified polarity against their equations. It fills in positive or negative signs where the direction can be established reliably and preserves existing signs. An **Import complete** message reports the number updated; expand **Review links** to see any links whose polarity still needs review, then choose **Open model**.

Whichever you pick, your new model opens on its **Overview** tab, like every model does; click **Design** and you're on the sub-tab you picked (Describe for Model assistant, Draw for Draw).

## 3. The tabs inside a model

Once a model is open, six top-level tabs run across the top (**Access & Sharing** and **Versions** only appear on models you own or can edit):

| Tab | What it's for |
|---|---|
| **Overview** | Where every model opens. The model's name, description, and free-form notes (Markdown preview included) — a good place to document what the model is for. **Modelling approach — Loop or Excel?** says whether the model's behaviour really comes from feedback or a spreadsheet would do, why, and what would make system dynamics worth using; **Check a run too** adds what happens in a run. **Model Assessment** summarises the four verdicts from **Run → Assess** and the step-size check, with **Open Assessment** to go there |
| **Design** | Build and edit the model — has its own six sub-tabs, see below. A number badge on the tab counts validation errors |
| **Run** | Simulate the model and see results — has its own eight sub-tabs, see below |
| **Run History** | Pick a past run and inspect it — has its own Summary / History sub-tabs, see below |
| **Access & Sharing** | Who else can view or edit this model, export (JSON / XMILE), and the **Published simulator** (see §12) |
| **Versions** | A history of saved versions you can roll back to |

**Design** has six sub-tabs, switchable at any time — none is "locked in" by which one you picked when creating the model. **Draw** is where you land by default when you open Design, on its **Stocks & flows** diagram:

| Design sub-tab | What it's for |
|---|---|
| **Edit** | Every Stock, Flow, Auxiliary, and Constant in one sortable, filterable spreadsheet — filter by name, by kind, or by sub-model (the pill strip above the name box, when the model has sub-models) — click a Formula/Value cell to edit it inline. The toolbar's **Export CSV** menu (**Download CSV** / **Copy CSV**) exports the current view, and **Import CSV** bulk-creates or updates variables from a spreadsheet |
| **Draw** | The visual canvas — drag shapes from the palette, connect them, see the diagram |
| **Define** | Spreadsheet-style forms — one form per item, precise control over every field |
| **Describe** | Chat with AI to draft or edit the model in plain language |
| **Interview** | A guided, one-question-at-a-time conversation that builds the model as you answer |
| **Ask** | Ask questions about the model itself ("how is this calculated?", "what feeds emissions?") and get plain-language answers worked out from the model's own structure. It never changes the model. For questions about a *run*, use **Run → AI Insights** |

**Run** has eight sub-tabs:

| Run sub-tab | What it's for |
|---|---|
| **Run** | Run a single simulation and see the chart |
| **Sensitivity** | Sweep one input (or two, as a grid) across a range and see how the output responds |
| **Scenarios** | Save and compare named sets of input overrides side by side |
| **Fit to data** | Compare your simulation output against empirical data or a sketched reference-mode curve and see fit metrics (RMSE, MAE, MAPE, R²), then improve the fit: pick the constants you're unsure of and bounds for each, and Loop searches (Nelder-Mead) for the values that fit best — never applied automatically, review the result and click **Apply** yourself |
| **Tests** | The model's own test suite: record a run's value as an expected value, add checks, or add a stock-balance check, and every later run is checked against them, so a change that moves the model's behaviour shows up straight away |
| **Dominance** | After a run, see which feedback loop actually drove the behavior, and when it took over from another — a different thing from the Draw canvas's **Loops** list, which only shows loop *structure*, not which one dominates over time |
| **Assess** | Four separate questions about the model, never a single score: **Sound** (does it run, are the units coherent, are there dead ends?), **Robust** (did the behaviour survive the step size?), **Substantiated** (is anything behind the numbers?), and **Readable** (can a reader follow the formulas?). A row opens only when there is something to read: every "worth a look" row opens to its findings (Sound lists its warnings, grouped, with a pointer to Design → Model → Health), and a row that "holds up" has nothing to open. Works with no AI configured; **Explain these findings** adds an AI narration |
| **AI Insights** | AI-generated commentary on your simulation results |

**Design review** sits inside **Assess**, as a folded section under the four verdicts. It asks whether the model's design looks right under the questions the system dynamics method asks: purpose, boundary, reference mode (the behaviour over time it should reproduce), feedback structure, behaviour (which loop was in charge in the last run) and testing. It lists only what it found, ranked, then **Checked and clear**: plain facts about what was checked and raised nothing. It claims nothing about what it could not check. **Write the design review** (shown when AI is set up) words the findings in a few short paragraphs; the AI may only talk about findings the app made, and each paragraph says which finding it rests on. The same content is available to an AI assistant through the Loop MCP as `loop_critique` (and `loop_design_review`, which returns exactly the same).

**Run History** has two sub-tabs:

| Run History sub-tab | What it's for |
|---|---|
| **Summary** | Choose a saved run and see its metadata, key metrics, chart/table/diagram views, and any goals you've defined |
| **History** | The full list of saved runs — open one to see its summary |

The **History** list supports inline rename (click a run's name to edit it in place), groups entries under a date header once there's more than a handful from the same day, and tags each one with where it came from — a direct run vs. a saved slider preview. The **Summary** view's own "Run details" puts the name, timestamp, and duration front and center; the technical run configuration (method, DT, seed, and the rest) sits below it, demoted, since it matters far less once you're just picking a run out of history.

## 4. Stocks, Flows, Auxiliaries, Constants

These four building blocks are all you need for most models.

**Stock** — a quantity that builds up or drains over time and holds its value in between, like the level of water sitting in a bathtub, the balance in a bank account, or the number of people in a population right now. It only changes when a Flow feeds it or drains it. On the canvas, Stocks are rectangles.

**Flow** — the rate at which a Stock changes, like how fast water pours from a tap into the tub, or how much interest gets paid into an account each period. Flows are the *only* things that change a Stock's value — you can't edit a Stock directly while a simulation runs, only its Flows. On the canvas, Flows are circles connected to the Stock(s) they fill or drain, drawn with a pipe.

**Auxiliary** — a value worked out from other variables, like a percentage, a rate, or a combination of other numbers. It doesn't build up over time; it's recalculated fresh at every moment, purely as a function of whatever it depends on. On the canvas, Auxiliaries are circles with no pipe connections (only thin causal-link arrows, if anything references them).

**Constant** — a fixed number you set once and it stays the same for the whole run, like a price, a percentage, or a starting assumption — unless you go in and change it yourself between runs. On the canvas, Constants are dashed circles.

⚠️ **A worked example.** Model a simple bathtub: a Stock called `Water` (initial value: `50`), a Flow called `Tap` with no source (a "cloud", meaning water comes from outside the model) flowing into `Water`, and a Flow called `Drain` flowing out of `Water` with an equation like `0.1 * Water` (the more water, the faster it drains — this is what makes it a *feedback* system rather than just arithmetic). Run it, and you'll see `Water` rise while the tap wins, then level off as the drain catches up.

## 5. Building on the Draw canvas

**Browsing feedback loops.** With **Causal links** visible, open **Model → Loops**.
The browser starts with **Named mechanisms**: select a path through **Explore
through a variable**, then enter a **Mechanism name** in its Loop Inspector to
save it. Names already assigned in Dominance also appear here. Clearing the
name removes the mechanism from this list without changing its equations.

**Important in this run** shows loops identified by the latest ranking. Large
models may need **Run → Dominance → Run full loop analysis**; completed
whole-model analysis supplies the Model browser as well. A ranking from before
your last edit is labelled. Output-specific analyses stay in Dominance rather
than replacing the whole-model ranking.

**Explore through a variable** searches specifically for feedback paths through
that variable, independently of the global search limit. These paths are not
ranked by importance. **Advanced: structural cycles** contains the catalogue,
collapsed by default and shown in pages of 25. Its count is a count of overlapping
paths, not independent mechanisms; reaching the search limit means the catalogue
is incomplete. Without a ranking, canvas loop-label chips show named mechanisms
only, not an arbitrary set of shortest paths.

On the **Draw** canvas, a **Variables** panel on the left lists every variable, grouped by type, with a search box — drag any row onto the canvas to place it, or click a row to jump to it on the canvas. Below it, the floating **Node Palette** has a **+ Add** button that opens a guided dialog for adding a Stock, Flow, Auxiliary, or Constant, plus direct **Table Function** and **Annotation** buttons. Hover any button to see a one-line description; drag a button onto the canvas to add that shape at that spot. Every node carries a small uppercase type label — **STOCK**, **FLOW**, **AUX**, **CONSTANT**, or **TABLE** — so you can tell the kinds apart at a glance even when names overlap.

**What the canvas shows** is controlled by the **View** menu (top-right of the canvas). It has everything in one place:
- **Diagram:** **Full** is your own arrangement of the whole model; **Stocks & flows** shows just the stock-and-flow backbone on its own tidy layout, which never disturbs the Full one.
- **Show on canvas:** tick Auxiliaries, Constants or Table Functions to draw them in the Full diagram. Stocks and Flows are always shown.
- **Overlays:** the dotted **Causal links** arrows and the **Loop labels** (R/B) markers. With loop labels on, **Label** chooses which loops get a marker, so a busy model stays readable: **Suggested** (the top loops once a run has ranked them, otherwise the loops you named), **Named loops only**, **Top loops only**, **Named + top loops**, or **All loops**. For the top-loop choices, **Top** sets how many (1 to 20). Top loops come from a run: in Design, run the model; the Run tab's Diagram ranks its own run.
- **Sub-models:** show or hide each sub-model, or **Flatten sub-models** to drop the coloured containers.

None of this changes the model. Each model remembers its View settings, and the **Run** tab's Diagram has its own separate View settings, so changing one never affects the other. Clicking a hidden variable in the Variables panel brings it onto the canvas for you.

Next to it, the **Layout** menu actually moves things (and Undo reverses it). Dragging variables or placing them from Explorer pins their positions; right-click a variable (or a selection of several) to **Pin** or **Unpin** it by hand. Ghosts have independent pins; moving one never pins its source. **Tidy unpinned** preserves pins and arranges other variables around them, and **Preview tidy unpinned…** shows where it would move things before you apply it. **Tidy gently…** (or **Tidy selection gently…** with several variables selected) only separates overlapping or crammed nodes with the smallest moves, previewed first. **Reset all (includes pinned…)** resets shown primary-variable positions and pins; hidden sub-models and ghost pins are preserved. In the Stocks & flows diagram, **Tidy stocks & flows** resets shown stocks/flows and their pins in that diagram only. With a sub-model selected, **Tidy “<name>”** resets just that sub-model's primary positions and pins. Existing pinned overlaps stay in place and are reported under **Model → Health**.

Expanding or collapsing a sub-model makes room by moving overlapping unpinned groups as complete units, preserving their internal arrangement. The selected group stays anchored where possible; distant groups stay put. A group containing pinned members or a pinned ghost stays fixed. Fold state and the resulting positions Undo/Redo together. Unresolved container overlaps appear in **Model → Health**, including cases where shared cross-sub-model docking prevents independent movement.

New models without an established layout arrange sub-models in a compact two-dimensional overview, using their visible collapsed or expanded sizes. Unassigned variables occupy a separate region. Existing saved positions are kept, even if the diagram is tall or overlapping. To opt into a fresh balanced arrangement, show all sub-models in the Full diagram and use **Layout → Reset all**; this deliberately resets primary-variable pins. Partial saved layouts keep their existing coordinates and fill only missing positions.

Also at the top of the canvas: **Download diagram** saves the diagram as a PNG, and **Documentation** opens the model documentation (every variable, with the evidence and assumptions behind it) as a web page you can save as a PDF or download.

**The right-hand panel** has two tabs. **Variable** is the Inspector for whatever you've selected: name, description, equation, units, backing evidence, and a **How this works** section (see §6). **Model** holds model-wide diagnostics as folding sections: **Health** (validation errors and warnings), **Links** and **Loops** (shown while the causal-link overlay is on), **Coverage** (which elements are backed by evidence or assumptions), **Readability**, and **Sub-models**. The panel folds down to a thin rail when you need the room. On mobile, tap the **Model inspector** info button in the canvas toolbar to open a bottom panel with the same **Model** and **Variable** tabs. Selecting a variable opens its details; the Model tab remains available there. Use **Close inspector** to dismiss the panel.

**Focus** — right-click a variable and pick **Focus**, or use **Explore in Focus** in the Model panel, to open a separate diagram of just that variable's relationships: its **Dependencies** (what feeds it) and **Influences** (what it feeds), expanded a step at a time, arranged by relationship type, sub-model, or name. Focusing a sub-model shows its members and everything crossing its boundary. The Focus view can be downloaded as a PNG or printed. It never changes your layout.

To wire a Flow to a Stock: draw it near the Stock and drag the pipe endpoint onto the Stock's edge, or set **Source**/**Destination** directly in the Inspector panel (click the Flow to open it) or on the **Define** tab's Flow form. A Flow with no source is drawing from an implicit "cloud" (outside the model boundary); same for no destination.

⚠️ **Causal-link arrows appear automatically.** As soon as you reference one variable's name inside another's equation, a thin arrow connecting them appears on the canvas — you don't draw these by hand. If enough of these arrows form a cycle, it's listed under **Loops** in the right-hand **Model** panel, labeled **(R)** (Reinforcing — a loop that amplifies change, like compound interest) or **(B)** (Balancing — a loop that resists change and pushes toward equilibrium, like a thermostat). The **Links** section next to it lists every individual causal link, each with its +/− polarity, its basis, and a delete button, so you can find and remove a specific link without hunting for its curve on a busy canvas (the **Causal Links** tab on **Define** has the same list as editable records). You don't need to do anything with these sections for a basic model; they're diagnostic, not something you have to fill in.

⚠️ **Deleting is warn-then-confirm, not blocked.** If you delete a variable that other things still reference, Loop shows a short summary of everything it will clean up automatically (causal links, reference modes, goals, table-function inputs) — and only when an *equation* mentions the deleted variable does it ask you to confirm, because those equations are left behind and flagged as validation errors until you edit them. Deleting a variable nothing else touches is instant, no dialog.

## 6. Writing equations

Every Flow, Auxiliary, and Constant (except the plain-number kind) has an **equation** field — the formula that defines it. Under the equation box are four buttons:

- **Insert Pattern ▾** — a menu of ready-made, plain-language equation shapes (proportional growth/decay, net flow, logistic growth, gap closure, ratio, and more). Pick one and Loop fills in as many of its slots as it can from your model; you assign the rest and insert the finished equation. A fast way to write a common structure without remembering the exact form.
- **Insert Variable ▾** — every other variable in your model, click to insert its name.
- **Insert Function ƒ(x) ▾** — built-in functions grouped by purpose (Math, Delays & Smoothing, Test Inputs, Logic & Comparison, Randomness, Lookup, Arrays (Subscripts)), searchable, each with a plain-language name, an example, and — for the easily-confused delay functions — a note on when to use which one. Click the ▸ next to any function to expand its details before inserting. **Math** covers the standard set: square root, exponential, natural/base-10 log, sine/cosine/tangent, remainder, round, truncate, and two safe-division helpers (`XIDZ`/`ZIDZ`) that return a fallback value instead of stopping the run when the denominator is zero — use one of those instead of a bare `/` whenever the bottom of a fraction could plausibly hit zero.
- **Insert Operator ▾** — comparison and logic operators (`<`, `>=`, `AND`, `OR`, etc.).

Stocks have an **Initial Value** field instead of an equation — the starting value the simulation begins with, which can itself be a formula (as long as it doesn't reference another Stock).

⚠️ **Every variable explains itself.** Under the equation, in both the Draw Inspector and each Define card, **How this works** breaks the variable down: **How it is calculated** is a tree of what it's built from (expand any part with ▸ to see what *that* is built from, and click a name to select it on the canvas), **Used by** lists what references it, and **Reference modes**, **Goals**, and **What the validator says** appear when they apply. Nothing is added to your model and the equation is not changed: this is a way to read it, not a rewrite.

⚠️ **Units are optional but recommended.** Leaving units blank produces only a warning, never an error — but filling them in (e.g. `people`, `$/month`) lets Loop catch unit-mismatch mistakes in your equations that would otherwise fail silently.

## 7. Running your first simulation

Open the **Run** tab, then its **Run** sub-tab, and click **▶ Run & Save**. If your model has validation errors (a banner at the top of the model says how many, the **Design** tab carries a count badge, and **Design → Model → Health** lists them, e.g. a missing equation), the Run button stays disabled until they're fixed — but *warnings* don't block you.

⚠️ **The single most common "nothing happened" moment: output variables.** Unlike almost everything else in this app, picking which variables to chart is *not* required to run a simulation — and if you skip it, the run completes with no error, but the results area shows "No output variables declared" and nothing to look at. Before your first run, open **Settings** (in the Run sub-tab), expand its **Outputs** panel, and tick at least one Stock, Flow, or Auxiliary you want to see charted.

If you don't touch **Settings** at all, Loop still runs using sensible defaults (stop time 100, time step DT 0.25, RK4 integration) — you only need to open it to pick output variables. Settings is four folding panels, each with a one-line summary: **Run settings**, **Outputs**, **Report layout** (how outputs are grouped into sections for the Data table, CSV, and reports), and **Slider parameters** (which Constants get a slider). **Outputs** and **Slider parameters** both have a filter above the list: type part of a name (spaces or underscores both work, so "unit rate" finds `unit_rate`) and choose **All / Shown / Hidden** to see only what is on, or only what is off. The count tells you how many match, and **Clear** brings the whole list back — useful when a model has a hundred constants or outputs. **Run settings** also lets you choose the **Method** (RK4 or Euler), change the **Time unit** (unitless, seconds, days, weeks, months, quarters, years), set an optional **Start date** (turns the time axis into a calendar), add a **Warmup** period, fix the random **Seed**, enable **Stochastic terms**, and check whether your time step is small enough: the step-size check re-runs at half the step and says whether the results held. It also has an optional **Stop the run when a variable crosses a value** rule: pick a single-valued Stock, Flow or Calculation, a comparison and a threshold, and the run ends at the first step it holds — for a model that stops meaning anything at an event, such as a supplier that fails or a resource that runs out. The chart, financial table and report then end at that step, and the notice says when and why. The condition, and any latch so a brief dip cannot end the run, belongs in the model's equations; this setting only ends the run.

**Assess DT** compares progressively smaller time steps. Once two runs finish, it shows the latest pair's worst percentage difference and the output involved; the completed assessment lists every compared pair. A percentage is the largest difference across saved timestamps divided by that output's largest absolute value across both runs. It is a refinement diagnostic, not error against a known correct answer. A skipped pair says **Not compared**. **Download DT report** saves the comparison table, the time of each largest difference, tested DTs and any recommendation as Markdown. Editing the model or its settings clears the previous assessment.

Next to **Settings** are **Parameters** (the sliders, below) and **Goals**. Goals are pass/fail checks you define against a run — e.g. "stock final value > 1000" or "flow mean < 5" — and the results show a ✓ or ✗ for each against your latest run.

A third toggle, **Reality Checks**, runs Sterman's standard extreme-conditions battery in one click: every selected Constant is forced to 0 and to an extreme, twice the runs each, and Loop reports a pass/fail matrix — a fast sanity check that the model still behaves sensibly at its boundaries, without you having to hand-craft those runs yourself.

After your first run, click **Parameters** to show **Live Parameter Sliders** for your Constants — drag a slider to re-run the model instantly with that value, which is the fastest way to explore "what if". Each slider shows the Constant's own **Description**, if you've filled one in, so someone reading the model who didn't build it can tell what a parameter actually does. Slider previews are *not* saved to run history automatically; click **Save this preview**, give it a name, and it's kept as both a Run History entry and a Scenario.

## 8. Understanding results

Once a run completes, a **Metrics** section shows a quick-read card per output variable (Peak / Avg / Last), grouped by sub-model, and a view switcher lets you pick how to look at the results — **Per variable** is the default:

- **Per variable** — one small chart per variable, easier to read exact values.
- **Overlay** — every selected output variable on one chart, for comparing shapes/scales.
- **Raw data** — the raw numbers, one row per time step, with **⬇ Download CSV** / **Download JSON** / **Download Markdown** buttons for getting the data out. CSV is the raw numbers only; JSON and Markdown bundle each included run's model structure (every variable's formula, units, and causal links), parameter values, and settings (seed, DT, stop time, …) together with its results — useful for handing a run's full context to another tool or an LLM, not just its output values.
- **Data table** — your outputs as rows and time periods (equal slices, months, or quarters) as columns, like a spreadsheet statement. It works for any kind of output (money, people, energy), not just financial figures: a rate is summed over each period, a level shows its last value. **Arrange lines** groups the lines into sections, and **Download CSV** gets it out.
- **Diagram** — a read-only replay of the whole diagram over time, with a scrubber and an optional per-node sparkline toggle — watch every Stock's level and every Flow's rate animate as the simulated clock advances, with each variable's live value shown next to its name in the Variables panel as you scrub. Selecting Diagram switches into zen mode automatically (hides everything but the canvas and scrubber — the floating button or Escape exits it), and its side panel shows the same **Per variable** small-multiple grid as that view, sized to fill the available space.

⚠️ **Comparing saved runs.** A **Compare saved runs ▾** button (it reads **Comparing N runs ▾** once you've picked any) sits in both the Run tab's toolbar and Run History → Summary — pick up to 3 saved runs and every view above (plus the CSV/JSON/Markdown exports) overlays them as dashed comparison lines or extra columns/entries, each tagged with a short **R1**/**R2**/**R3** badge so a line and its run are easy to match up. On the Run tab only, a pinned **Previous run** row in the same menu overlays the immediately-prior run's result — the fastest way to eyeball "did that last change actually help."

⚠️ **Run report.** Once there's a result, **Run report** (on the Run tab and in **Run History → Summary**) builds a document about that run — the model summary with its diagram, the run settings, results with goal status, narrative, and provenance — to open as a web page, save as a PDF, or download as Markdown. It describes the run as it was, from the run's own snapshot, not the model as it is today. For a document about the model itself, use **Documentation** on the Draw canvas (§5).

## 9. Sensitivity & Scenarios

**Sensitivity** answers "what if this one number were different?" A row of buttons at the top — **1 Parameter**, **2 Parameters**, **Monte Carlo** — picks which kind of sweep to run; only Constants and Stocks' initial values can be swept (Flows and Auxiliaries are derived from other variables, so they can't be independently set).

- **1 Parameter** — pick one input, a min/max range, and a number of steps (up to 10); Loop runs the model once per step and charts how the output responds across the range. Use this to find out which inputs actually matter.
- **2 Parameters** — pick a second input too (each axis capped at 6 steps, so up to 36 runs) and Loop shows the result as a colour-shaded heatmap — rows and columns are the two parameters' values, cell shading follows the output's final (or min/max) value — alongside the usual overlay chart and table.
- **Monte Carlo** — pick one or more inputs and, for each, a distribution (**Uniform**, with a min/max, or **Normal**, with a mean/standard deviation) instead of a fixed range. Loop draws every listed parameter independently at random, for as many runs as you set (up to 300), and charts the result as a shaded confidence band: the wide band is the 5th–95th percentile, the darker inner band is 25th–75th, and the line is the median. Use this to answer "how uncertain is this output, given how uncertain these inputs really are?" rather than "what's the effect of one specific change" — it's genuine joint uncertainty analysis (every parameter varies on every run together), not a sweep with noise added. Set the **Seed** to reproduce the exact same set of runs later. If your model has **Stochastic terms** on (noise in equations, such as `NORMAL()` or `PINK_NOISE()`), a **Random noise** choice appears: **Varies between runs** (the default) gives each run its own noise, derived from the seed, so the bands include the noise as well as the parameter uncertainty; **Same in every run** holds the noise fixed, so the bands show only what the parameters do. For random variation that persists over time (demand, weather, prices) rather than jumping every step, use `PINK_NOISE(mean, standard deviation, correlation time)`: its spread is the standard deviation you give, whatever DT is.

⚠️ **A subscripted output needs an Element picked too.** If the variable you choose to chart varies by something (e.g. `Population` by Region), an **Element** dropdown appears next to the output selector — pick the one specific combination (e.g. `East`, or `East, Widget` for a variable that varies by two things at once) you want to sweep or run Monte Carlo against. There's no single number to plot for the variable as a whole, so a choice is required before you can run.

**Scenarios** let you save a named, optionally described set of overrides (e.g. "Aggressive growth": `growth_rate = 0.15`) and compare several side by side against your baseline run, without editing the model itself each time. Like Sensitivity, only Constants and Stocks' initial values can be overridden — never Flows or Auxiliaries. Click the pencil icon on a saved scenario to edit its name, description, or overrides later. **▶ Run & Save Comparison** runs the baseline and every scenario you've checked, shows the full results canvas (Metrics, Parameters, and a **Per variable**/**Overlay**/**Raw data**/**Data table** view switcher, the same one Results uses) — and saves every variant as a real Run History entry too, each tagged with a **Scenario** badge there, so a comparison you ran here stays reachable later without re-running it. This differs from the **Live Parameter Sliders** on the Run tab (a fast, temporary, one-variant-at-a-time preview that's gone once you navigate away unless explicitly saved — and saving one *creates* a Scenario, so the two aren't really separate mechanisms) and from editing a variable's equation directly on **Define**/**Edit** (a permanent model change, and the only path that can touch Flows/Auxiliaries).



**Fit to data** first scores how well your current parameters match the empirical data or reference-mode curves you've attached, then goes a step further: pick the constants you're unsure of and a min/max bound for each, and Loop searches (Nelder-Mead) for the values that fit that data best. It never changes your model on its own — review the fit it found and click **Apply** yourself if you want to keep it; the model is re-run so the score shows the new values' fit.

**Dominance** is a post-run view of which feedback loop actually drove the model's behavior, and when — a growth phase might be dominated by one reinforcing loop before a balancing loop takes over as it levels off, for instance. It's a different thing from the **Loops** panel on the Draw canvas: that one shows loop *structure* (which loops exist, R or B) any time, with no run required; Dominance shows which of those loops actually *dominated*, and needs a completed simulation to compute. On a model with subscripts, each element is treated as a variable of its own, so loops are listed per element ("Customers[SME] → Churn[SME]"), and you can see which segment's or region's loop is in charge.

## 10. Describe (AI) and Interview — the easier on-ramps

If you don't know where to start, these two tabs are built to be more forgiving than Draw/Define:

- **Describe** is a chat: tell it what you're modeling in plain language ("hospital bed occupancy, patients arrive, some are discharged each day, capacity is fixed at 200 beds") and it drafts a candidate model — a set of Stocks, Flows, and Constants — for you to review and accept or reject before it touches your actual model.
- **Interview** asks one question at a time and builds the model incrementally from your answers, rather than requiring one big up-front description. Use this if you're not sure how to describe the whole thing at once.

**How an Interview runs.** First pick a style; the first question arrives as soon as you do:

- **Causal mapping** — start with an open conversation about what's going on and build up a picture of what affects what, before pinning down any numbers. Best when the situation feels broad or unclear.
- **Reference mode first** — start from a trend that's already bothering you (sales dropping for two years, a workload that spikes every few months) and work backwards to what's causing it. Best when you already know the problem you want explained.
- **Structural / iceberg** — start from one specific thing that recently went wrong, then dig deeper: has it happened before, what about how things are set up keeps causing it, and what did people assume when they set it up that way. Best when you have a real incident in mind and want the root cause.

The interviewer knows what's already in your model, so you can run one on a model you've started, and it finishes with a short pass for rough numbers and units. As you answer, a panel beside the chat fills in the **Variables**, **Causal links**, **Reference modes**, and **Open questions** it has picked up. If your answers suggest another style would suit better, it offers to **Switch** (or **Keep going**). Nothing touches your model until you click **Promote to model**, which adds the structure without duplicating anything the model already has; promoting again later adds only what's new. **Fill in equations with Describe** then hands that structure to Describe to write the equations, starting values, and units so it runs. **New interview** starts fresh; the old one stays saved.

**Finishing a model that has structure but no equations.** On **Describe**, **Add equations (N still empty)** asks the AI for equations, starting values and units for only the elements still empty (the button reads **All equations filled in** when nothing is). It sends back a patch, not a model: it cannot rename, add or remove anything, and anything you already gave stays exactly as it was. If the structure looks wrong it lists the problems instead of fixing them, and every value it had to choose is listed as a guess for you to confirm. You see the proposal first and **Accept** it or not. **Add units (N missing)** fills in only the units that are empty, the same way; units you already set are never changed. After **Promote to model**, **Fill in equations with Describe** hands an Interview's structure to the same step. Names with spaces are written in double quotes in equations (`"Training load"`), exactly as the name appears.

Both are reachable any time from the **Design** tab, not just at model creation — you can start on **Draw** and switch to **Describe** later if you get stuck, or vice versa.

## 11. Advanced features you can ignore at first

Everything below exists for larger or more rigorous models. None of it is required for a basic model, and several of these panels appear automatically once your model has any data for them — you didn't have to open a menu to trigger them.

- **Table Functions** (also called "lookup curves") — one of the tabs along the top of the **Define** editor. Lets you define a relationship as a hand-drawn curve (a lookup table) instead of a formula. Skip it unless you have a specific non-formulaic relationship to capture.
- **Subscripts** (also called "groups") — one of the tabs along the top of the **Define** editor. Lets one variable stand in for several similar things at once (e.g. one "Region" variable covering North/South/East/West) instead of creating a separate variable for each. Only relevant once you have repeated structure. A variable can vary by more than one thing at a time (e.g. Region **and** Product) — pick each dimension in order on its edit form; order matters, since it's also the order Loop expects when you reference a specific combination as `Var[East, Widget]` elsewhere. A same-shape variable (varying by the exact same dimensions, in the exact same order) can be referenced bare inside another equation and it resolves per-combination automatically; anything else needs the explicit `Var[Element]` / `Var[ElementA, ElementB]` form. ⚠️ **Per-element overrides.** A subscripted Stock, Flow, or Auxiliary's edit form has an optional "Per-element overrides" section — every combination uses the same formula by default, but you can give one specific combination (e.g. just `East, Widget`) its own equation instead, without affecting the rest.
- **Segments** (a subscripted model, such as customers split into East and West) — the **Two-Segment Customers** template shows the pattern: one equation shared by every segment, per-segment parameter values, a total computed once, and a check that the total matches its segments. Things worth knowing:
  - **Adding or renaming a segment** happens on the subscript's own form on **Define → Subscripts**. Renaming an element renames it everywhere (values, per-element equations, and references like `Var[West]`). Adding one lists every subscripted Constant that needs a value for it, and offers to copy an existing segment's values or start them at 0. Removing one first says what uses it.
  - **Totals:** `SUM(Var)` adds up every element; `SUM(Var[Region!])` adds up just the Region dimension and keeps the others. `MEAN`, `VMAX`, and `VMIN` work the same way (all under **Insert Function → Arrays (Subscripts)**).
  - **Per-segment lookup curves:** a Table Function can vary by a subscript too, with its own curve for any element (pick the base curve or an element's curve on its Define form).
  - **Evidence and fitting per segment:** evidence or data can be attached to one element (or to an explicit sum or mean), and **Fit to data** scores each element separately.
  - **Tests per segment:** the **Tests** sub-tab's **Conservation checks** can check that a total equals the sum of its segments, and (with **Add stock balance**) that a stock's flows are never clamped.
  - **Scale:** **Run → Dominance** reports how big a subscripted model is (element variables, the largest array, loops counted element by element) and warns when that's too large to scan. A Constant with more than 12 elements gets one uniform slider labelled with the element count, rather than one slider per element; a Constant can also set its own slider range for one element.
- **Sub-models** — one of the tabs along the top of the **Define** editor (this used to be called "Sectors" — has zero effect on how the model runs, still purely organizational). Groups related variables into a named, colored container you can collapse to a single box on the **Draw** canvas, useful once a diagram has enough variables that you want to tuck away a finished section while working on another. Create one on the **Sub-models** tab, then assign variables to it either from that variable's own edit form or by selecting two or more nodes on the canvas and picking a sub-model from the "Add to sub-model…" toolbar that appears. Click the −/+ toggle in a sub-model's corner (or press Ctrl+Home / Ctrl+End with it selected) to collapse or expand it — collapsing hides its members and reroutes any arrow crossing the boundary to the container itself, so the rest of the diagram still reads correctly, and clicking the container opens the same right-hand editor panel as any other node (rename it, change its color, duplicate the whole group as an independent copy). Collapse state carries over to the **Run** tab's **Diagram** replay too: pick a "headline variable" on the Sub-models tab, and a collapsed container shows that variable's live value and a small trend sparkline while you scrub through results, so a collapsed section still tells you something at a glance. The canvas **View** menu's Sub-models section also has a **Flatten sub-models** checkbox — it temporarily expands every container and hides the colored boxes, rendering members flat on the canvas; unchecking it restores the containers and each one's own collapse state. Purely a view convenience, it never changes the model itself.
- **Sub-model interfaces** — by default a sub-model is pure grouping, and its boundary is worked out from the equations each time. Select a sub-model and click **Declare interface** in the Inspector's **Interface** section to turn that boundary into named ports: **Inputs** (what it reads from outside), **Outputs** (what outside reads from it), and **Flow ports** (flows crossing its edge). From then on the validator warns about any crossing that skips a port; **Update ports** adds the missing ones, and **Remove interface** goes back to plain grouping without changing any equation or result. Ports show as badges on the canvas and as pins on a collapsed sub-model.
- **Testing a sub-model on its own** — once a sub-model has an interface, the Inspector's **Test on its own** section lifts it out as a standalone model. Set each input port to a Constant, Step, Ramp, or Pulse, click **Run on its own**, and **Record** the values you expect as tests. While its structure stays the same it carries a **Tested in isolation: n/n passing** badge. That says the part behaves as recorded with its inputs held as given; it doesn't say the whole model is right, since feedback across the boundary isn't exercised. The whole-model **Tests** and **Dominance** still decide that.
- ⚠️ **Coverage** (in the Draw canvas's right-hand **Model** panel) — shows which elements and causal links are backed by cited evidence vs. bare assumptions vs. nothing at all. A rigorous auditing tool for consulting-grade models, not something a first model needs. To actually create or edit an Evidence or Assumption record (rather than just audit coverage), use the **Evidence** / **Assumptions** tabs on the **Define** editor instead — one row per record, with a "Linked to" chip showing everything it backs and a picker for attaching it to another element; the Draw Inspector's own evidence/assumption chips link back to that same Define record with an "Open in Define" icon. Each evidence record also has a **Source** field for its citation; if it contains a web address (`https://…`), that address is shown as a link wherever the record appears — in the Inspector, in Define, and in the model documentation — and opens in a new tab.
- ⚠️ **Reference Modes** — lets you attach a hand-sketched "this is the pattern I expect to see" curve to a variable, for comparing your simulation's actual behavior against expectations. The **Fit to data** run sub-tab compares your simulation output against these curves (or against empirical data points you've attached to a variable) and reports RMSE, MAE, MAPE, and R².
- **Ghost (shadow) variables** — right-click an auxiliary, constant or table function → "Add ghost here" creates a second visual placement sharing the original's value. An existing ghost also offers "Add ghost", and a causal link offers "Replace with ghost" for an eligible source. Stocks and flows cannot have new ghosts. Layout never creates ghosts. Existing entries, including legacy stock aliases, are preserved; **Design → Model → Health** reports legacy stock/flow ghosts for review.

## 12. Reports, sharing, and versions

**Exporting and sharing** all lives in the **Access & Sharing** tab:

- **Share model** — a **Private / Public** visibility toggle (anyone with the link can view a public model), and sharing with a collaborator: invite someone by email as a **Viewer** (can see the model and its results) or **Editor** (can also run, save, and create scenarios/versions).
- **Export & publish** — **Export JSON** downloads the model as a JSON file that can be re-imported from the library; **Export XMILE** downloads it in the standard XMILE format for use in other system-dynamics tools, with equations written in XMILE's own function names (`SMTH1`, `SAFEDIV`, `INIT`, `IF … THEN … ELSE`) and sub-models as groups. If anything may read differently in another tool (for example `SAMPLE_IF_TRUE`, which XMILE lacks, or two names XMILE would treat as one), Loop lists it after the download.
- **Published simulator** — **Publish simulator** turns the model into a stand-alone page anyone with the link can use without signing in: they move the parameters you choose, see the outputs you choose, and compare your saved scenarios as named cases. You decide what goes on it — an **About this model** text, **Outputs to show**, **Parameters they can move**, **Cases to publish**, **Headline numbers**, whether to share the **Evidence and assumptions**, and whether to **Offer downloads** (the model documentation and the case comparison as PDFs). You get a **Simulator link** and an **Embed snippet**; switching it off stops the link working.

**Comments and proposals** are for working with other people on one model. The **Overview** tab has a **Discussion** card: a conversation about the model as a whole, plus everything still open on its parts, with a count of open threads and challenges. A collaborator who is not the owner can **propose** new values for constants instead of editing the model: on **Scenarios** (or from the **Run** sliders) they choose the values and **Submit proposal**, and a reason is required. The owner opens the proposal in **Scenarios**, sees what it changes and what it does to the outputs and goals (both runs are made then, so a proposal made against an older version of the model shows today's answer), and either adopts or declines it with a note. Adopting saves a checkpoint of the model first, so it can be rolled back from **Versions**; the proposer can withdraw one that is still open.

For raw numbers out of any saved run, open the **Run History** tab → **Summary**, switch to the **Raw data** view, and click **⬇ Download CSV** — or **Download JSON** / **Download Markdown** if you want that run's parameters and model structure bundled in alongside its results, not just the output values (see §8).

The **Versions** tab keeps a history of saved checkpoints you can review or roll back to — useful before a big structural change.

---

Still stuck? Ask the Help Assistant (the **?** button in the top bar) — it's grounded in this exact guide, so it should be able to point you at the right tab or explain any of the above in more depth.
