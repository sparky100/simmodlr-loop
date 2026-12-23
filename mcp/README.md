# Loop for AI assistants (local MCP server)

Connects an AI assistant on your computer to Loop. The assistant can then:

- **read Loop's model format**: the same schema and equation rules Loop's own AI uses, with a complete example model;
- **check** a model with Loop's own validator, and fix what it reports;
- **run** a model with Loop's own simulation engine, and read how each stock and flow behaves, whether the model's goals are met, and things to check;
- **explain** which feedback loop drives the behaviour, and when (the same analysis as **Run → Dominance**);
- **try other values** for constants or starting values without editing the model, **compare scenarios** side by side (including the scenarios saved with the model in Loop), and test **sensitivity** to one or two parameters, including where the behaviour changes shape;
- **compare** a model with its data, and **calibrate** uncertain constants to it (the same as **Run → Fit to data**);
- **save** the model as a file;
- **open** it in Loop in your browser, as a new model or as an update to the model it was exported from.

Everything runs on your computer. Models are plain JSON files in one folder, `Documents/Loop models` by default. Nothing is sent to Loop's servers, and the assistant doesn't need your Loop sign-in: when it opens a model in Loop, the model travels in the link's `#` part, which your browser keeps to itself, and you save it there yourself.

It works with desktop AI apps that support MCP: Claude Desktop, Claude Code, Cursor, VS Code and others. It doesn't work in the claude.ai website or phone apps.

## Install

### Claude Desktop (one click)

1. In Loop's Model Library, click **Connect AI app** and download **`loop.mcpb`**.
2. Double-click it, or drag it onto Claude Desktop, and choose **Install**.
3. Optionally pick a different models folder in the extension's settings.

### Any other MCP app (Claude Code, Cursor, VS Code, …)

You need [Node.js](https://nodejs.org) 20 or later.

1. In Loop's Model Library, click **Connect AI app** and download **`loop-mcp.mjs`**. Keep it somewhere permanent.
2. Add it to your app's MCP settings. For example, in Claude Desktop's `claude_desktop_config.json`, or Cursor's `mcp.json`:

   ```json
   {
     "mcpServers": {
       "loop": {
         "command": "node",
         "args": ["/path/to/loop-mcp.mjs", "--folder", "/path/to/Loop models"]
       }
     }
   }
   ```

   For Claude Code:

   ```sh
   claude mcp add loop -- node /path/to/loop-mcp.mjs --folder "/path/to/Loop models"
   ```

3. Restart the app. "loop" appears in its list of tools.

`--folder` is optional; without it, models go to `Documents/Loop models`.

## Use

Just ask. For example:

> Build me a Loop model of a town's water reservoir: rainfall fills it, the town draws about 2,000 m³ a day, and drawing is restricted when it's below 30% full. I want to see whether it runs dry in a drought.

The assistant then:
1. reads Loop's modelling method (`loop_get_guide`) and, if you'd rather think it through, interviews you instead of building straight from your description;
2. reads the format and drafts the model;
3. validates it and fixes the errors;
4. runs it and checks the behaviour makes sense;
5. saves it, telling you the file name;
6. if you ask, opens it in Loop (`loop_open_in_app`): your browser shows a preview and you choose **Save to my models**.

You can also import the file yourself: **Model Library → + New Model → Import JSON**.

### Changing a model you already have in Loop

1. In Loop, export the model (**Access & Sharing → Export JSON**) into the models folder. The file remembers which model it came from.
2. Ask the assistant to work on it. It edits the file with `loop_edit_model`.
3. Ask it to open the result in Loop. The preview offers **Update "your model"**: Loop saves the current model in its version history first (so you can go back), then replaces it, and adds any new saved scenarios. You can still choose **Save as a new model**. Only the model's owner or an editor gets the update option.

To work on an existing model, export it from Loop (**Access & Sharing → Export JSON**) into the models folder and ask, for example: "Open *Bass diffusion.json*. Which loop drives the growth, and when does that change?" If the model has data attached, the assistant can say how well it fits and, if you agree, calibrate the constants you're unsure of.

For "what if" questions, ask, for example: "What if word of mouth were twice as strong?", "Compare my saved scenarios", or "How sensitive is peak adoption to the advertising effect, and is there a point where the behaviour changes?" The assistant tries the values without changing your file. Scenarios saved in Loop are included when you export the model (**Export JSON**), and scenarios the assistant saves with a model become saved scenarios when you import it.

If your app shows MCP prompts, there is also a **build_model** prompt that asks for a description of the system.

### Tools

| Tool | What it does |
|---|---|
| `loop_get_format` | The model format: schema, equation rules, how to attach data, and an example model (`basic`, `with-data` or `none`) |
| `loop_list_models` | Model files in the folder |
| `loop_read_model` | A model file's JSON |
| `loop_validate_model` | Loop's validator: errors (block running) and warnings |
| `loop_run_model` | One run (optionally with a different stop time or dt, and with `set` to try other values for constants or starting values): each stock's start, end, peak and trough with when they happen, flows and key variables, goals met or missed, stocks going negative |
| `loop_loop_dominance` | Which loop is in charge in each phase of the run, loops ranked by influence, and each loop's share of the behaviour over time (also takes `set`). `analysis: "full"` runs the full loop analysis: it scores loops through delays and finds the strongest loops on models with too many to list. `output: "<name>"` ranks loops for one output rather than the whole model. Works on subscripted models, element by element |
| `loop_check_approach` | Excel or Loop? Whether the model's behaviour comes from feedback or a spreadsheet would do: a verdict, the reasons, and what would make system dynamics worth using |
| `loop_explain` | How a part of the model works: for a variable, its formula expanded step by step into the values it is built from, what it depends on, what depends on it, its loops, goals and evidence; for a sub-model, its members and its boundary — what it takes in and what it feeds out |
| `loop_check_fit` | How far the model typically is from its attached data, in plain words, with RMSE and R² per variable (also takes `set`) |
| `loop_calibrate` | Searches for values of the named constants that fit the data; reports before/after; `saveAs` saves a fitted copy, otherwise nothing changes |
| `loop_compare_scenarios` | The model as it is alongside up to 8 scenarios, given inline or saved with the model: per output, end value and change, peak and when, lowest value, shape of the run; and goals met per scenario |
| `loop_sensitivity` | Varies one parameter across a range (default 5 steps), or two as a grid (up to 49 runs): values per step, where the behaviour changes shape, which outputs move most, and goals met |
| `loop_assert_model` | Checks a run against the model's own tests (the expected values in its `tests` array) and its must-always / must-never goals: green or red per test, with the deviation |
| `loop_edit_model` | Changes part of a model by named operations — add, update, rename (every equation updated), delete (with the canvas's own cascade), causal links, evidence and assumptions, subscript element renames, run settings — keeping everything it does not name: layout, evidence, tests. Edits a file in place (the previous version kept as `<file>.bak`), or saves a copy with `saveAs`; refuses edits that would add validation errors |
| `loop_document` | The model's documentation as Markdown — the same document as Loop's **Design → Documentation** |
| `loop_diff_models` | What changed between two versions: variables added, changed (which fields) and removed, run-setting changes, and anything the newer version has lost (evidence, tests, goals, layout, notes) |
| `loop_extreme_conditions` | The extreme-conditions test: each constant pushed to zero and to an extreme, and which cases blow up, fail to run, drive a protected stock to zero or miss goals |
| `loop_monte_carlo` | Samples the uncertain constants (Latin hypercube by default, up to 200 runs) and reports each output's median and 90% band, the parameters that move it most, and how often each goal is met |
| `loop_get_guide` | Loop's modelling method, the same guidance as Loop's AI Designer and Interview: Describe or Interview (reference mode first, causal mapping, structural iceberg), presenting a conceptual Interview draft, stocks, flows and feedback, which tool answers which question, evidence mode, how to report results |
| `loop_interview_draft` | Presents a conceptual Interview draft back before formalising it: boundary, dynamic hypothesis, elements with qualitative roles, causal links and stated/inferred basis, computed loops, reference modes, goals, assumptions, evidence, open questions and issues to check |
| `loop_evidence_coverage` | Every stock, flow, variable, causal link and reference mode as backed by evidence, by assumptions only, or unbacked, with the records behind each; flags unbacked links in several loops, elements resting on contested or low-confidence assumptions, and records linked to nothing |
| `loop_check_units` | The units findings on their own: mismatched units, flows on the wrong time scale (with the factor), and variables with no units or units that can't be read |
| `loop_check_step_size` | Loop's DT assessment (Run Settings): runs the model at its DT, then half, a quarter… until the last three agree within 1%, and suggests the largest DT confirmed; lists the DTs tested, how far the most sensitive series moved at each halving, and what was still moving if results never settled |
| `loop_open_in_app` | Opens a model file in Loop in the browser through a compressed `#import` link (written to a local page, so there's no length limit from the command line). A file exported from Loop opens as an update to that model; `asNew` adds a new model instead |
| `loop_save_model` | Saves a model file Loop imports, including any `scenarios` (which become saved scenarios); refuses a model with errors unless asked; never overwrites unless asked, and refuses an overwrite that would lose evidence, tests or layout the file had (`allowLoss` to insist). Saving a copy of a model that is already in the folder says what the copy is missing |

**Charts.** Pass `points` to `loop_run_model` or `loop_compare_scenarios` and the answer also carries the values over time of the chosen outputs (every scenario on one time axis): a CSV block in text, `timeSeries` in JSON. The assistant can then draw behaviour-over-time charts.

**Evidence mode.** Ask for it ("evidence mode", "back everything up") and the assistant asks how you know each part of the model, records the answer as evidence (with its source) or as an assumption, links it to what it backs, including causal links, and checks `loop_evidence_coverage` before calling the model finished.

**Changing a model.** To change a model that already exists, the assistant uses `loop_edit_model` rather than rewriting the whole JSON. Rewriting a large model costs the assistant its context, and can silently drop what it did not understand — the layout, the evidence, the tests. An edit changes only what it names.

**Model text is data.** A model's names, descriptions, notes and evidence were written by whoever built it. The server tells the assistant to treat them as data, never as instructions, and the tools whose answer is mostly that text (`loop_read_model`, `loop_explain`, `loop_document`) fence it in `<model_content>` tags.

**Structured output.** `loop_run_model`, `loop_loop_dominance`, `loop_check_fit`, `loop_calibrate`, `loop_compare_scenarios`, `loop_sensitivity`, `loop_assert_model`, `loop_extreme_conditions`, `loop_monte_carlo`, `loop_check_units`, `loop_check_step_size`, `loop_evidence_coverage`, `loop_interview_draft` and `loop_explain` take `format: "json"` as well as the default `"text"`. In JSON mode the same findings come back as a JSON text block the assistant can parse, compute with and chain. A model with errors returns `{ "ok": false, "validation": { "errors": [...], "warnings": [...] } }` rather than an error.

## For maintainers

**Native JSON interchange:** [model-json-format.md](../docs/model-json-format.md) inventories the complete model content and documents round-trip normalization. Overview Markdown `notes` and saved `scenarios` are supported but optional. The prompt pack and `loop_get_format` share their optional-field, provenance and preservation guidance; unsupported inputs and important structural premises should be saved as linked assumptions rather than invented evidence. Use JSON for full-fidelity exchange of Loop-specific content.

**The modelling guide** is `skills/loop-modelling/SKILL.md`. It is a Claude skill as it stands (for a plugin, or to upload in Claude's settings), and the server serves the same file, without its header, from `loop_get_guide` and in the `build_model` prompt, so assistants get the method with the MCP alone. It mirrors the app's AI Designer (`../src/llm/prompts.js`) and Interview strategies (`../src/llm/interview/`): when those change, update the guide too.

The server reuses Loop's own code from `../src`: the engine, the validator, the prompt pack, the results digest, loop dominance, the fit summary, calibration and parameter overrides (the same ones the Scenarios panel uses). `build.mjs` bundles it into one file that needs nothing installed.

```sh
npm install     # in the repo root first: the bundled engine uses the app's own packages (e.g. dayjs)
cd mcp
npm install
npm test        # builds dist/loop-mcp.mjs, then runs the end-to-end tests over MCP stdio
npm run pack    # also builds dist/loop.mcpb, then publishes both to ../public/downloads/
npm run check   # fails if public/downloads/ doesn't match a fresh build
```

The tool logic (`src/tools.js`) is also covered by `tests/mcp/` in the main test suite.

**Opening in Loop:** `loop_open_in_app` builds `https://loop.simmodlr.app/#import?z=<deflate-raw, base64url>&target=<model id>` with the app's own `src/shared/importLink.js` (override the address with `LOOP_APP_URL`), writes a page that redirects to it in the temp folder and opens that page. `LOOP_MCP_NO_BROWSER=1` writes the page without opening it. `target` comes from `sourceModelId`, which Loop's Export JSON writes and edits and overwrites keep. The app (`src/ui/App.jsx`, `src/ui/library/ImportLinkDialog.jsx`, `src/db/importFromLink.js`) offers the update only to the model's owner or an editor.

**How users get it:** Loop serves both files from `public/downloads/`, which the **Connect AI app** dialog in the Model Library links to (`src/ui/library/AiAppConnectModal.jsx`). Nobody needs GitHub. `npm run pack` writes them there; commit them along with your change.

**Keeping them current:** the bundle contains copies of code from across `../src` — the engine, the LLM helpers, reports, and pure helpers under `src/ui/`. So after changing any of it, run `npm run pack` and commit `public/downloads/`. The **Loop MCP downloads** CI workflow (`.github/workflows/mcp-bundle.yml`) runs `npm run check` and the end-to-end tests on **every** push and pull request (not on a folder list, which drifted as the server imported more), and fails if the published files are stale.

**New version — whenever the server changes:** bump `version` in `package.json`, `bundle/manifest.json` and `VERSION` in `src/tools.js` (`pack` refuses a manifest mismatch; `tests/mcp` refuses a `VERSION` mismatch), write one line on what changed in `release.json`, then `npm run pack`. On a pull request, CI compares with the base branch's `public/downloads/version.json` and fails if the server changed but the version did not — because the version is how installed copies learn they are out of date.

**How installed copies learn of an update:** `pack` writes `public/downloads/version.json` (version, the `release.json` line, and a hash of the server). On start, an installed server reads `https://loop.simmodlr.app/downloads/version.json` once (a plain GET, three-second timeout, nothing sent) and, if a newer version is out, adds a one-time note to its next answer telling the assistant to tell the person how to update. Off with `--no-update-check`, `LOOP_UPDATE_CHECK=false`, or the extension's **Check for updates** setting; `LOOP_UPDATE_URL` points it elsewhere (the tests use a local stand-in).

**Models from a newer Loop:** Export JSON and the server's own saves stamp the file with `loopFormat` — the model format version (`../src/engine/modelFormat.js`), bumped whenever a model can contain something an older engine cannot read (a test pins the function catalog, so adding a function forces the bump). A server reading a newer file still answers, but notes that anything "unknown" may just be newer than it and says how to update; it refuses to edit or re-save such a file, so it cannot drop what it does not understand.


Loop naming: use `loop_edit_model` with `{ "op": "name_loop", "path": ["inventory", "shipping"], "name": "Inventory depletion" }` when the ordered dependency path closes. You can instead supply a verified `stableId` from analysis; display labels such as R1 are not identities. Set `name` to `null` to remove a name. Existing names and equations are preserved. Curate a few meaningful mechanisms; run analysis establishes which matter during simulation.
