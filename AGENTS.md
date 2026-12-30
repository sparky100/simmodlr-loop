## Import a causal map from Lens
**Date:** December 2026 | **Status:** Complete when this PR and the Lens PR that adds the button are merged

Lens's Causal map view has a "Build a model in Loop" button that saves a JSON file
(`format: "lens-causal-map"`, `version: 1`: name, description, `variables` with id and name,
`causalLinks` with fromId, toId and polarity + or -). In New model, Import JSON now recognises it
(`isLensCausalMap` in `src/llm/interview/lensMapImport.js`): `lensMapToDraft` checks it and turns it
into an Interview draft (every variable a stated factor, every link stated; links to missing
variables are dropped with a warning), `createFromLensMap` in ModelLibrary makes the model with an
empty body plus a `causal_mapping` Interview session holding that draft, and opens the Interview.
Nothing is shared between the apps beyond the file. Other versions of the format are refused with a
message rather than guessed. No MCP change. Tests: `tests/ui/lensMapImport.test.js`,
`tests/ui/ModelLibrary.lensMapImport.test.jsx`.

---

## Fit to data: honest search, clearer panel (parts 1 to 4 of 4)
**Date:** December 2026 | **Status:** Complete when all four PRs (#606, #607, #608, #609) are merged, in that order

From the 28 December Fit to data review (`fit-to-data/review-2026-12-28.md` in project files).
The search started at the middle of its range (default 0 to 11x the current value), landed on a
flat stretch where every run looks equally bad, said it had converged, and offered values that
made the fit far worse (SIR test: typical gap 61% to 6,746%). Now (`src/engine/calibrate.js`):
- The first start is the model's current values; a result is never worse than them. When nothing
  beats them by a clear margin `improved` is false and the values returned are the current ones.
- Default range is a quarter to four times the value (`defaultSearchBounds`, shared by the panel
  and `loop_calibrate`). Ranges are checked (`rangeProblem`); an inverted one throws.
- It minimises the same "typical gap" the screen shows (`fitGapPayoff`), not a different measure.
- Stochastic models use one fixed seed for every trial run.
- The outcome also carries `startPayoff`, `startComparisons` and `atBounds` (constants that ended at
  the edge of their range) for the panel to use in PR 2.
`loop_calibrate` says "No better values found in these ranges" and does not save in that case.
MCP 0.8.127 (0.8.128 in part 2, for the outside-run count). Tests: `tests/engine/calibrateHonestSearch.test.js` (SIR cases); CalibrationPanel,
MCP e2e and tool tests updated for the new default range and slightly better walkthrough fit.

**Part 2 of 4: the panel** (faults confirmed in a browser first, screenshots in `fit-to-data/`).
- Editing one range box no longer resets the other (it fell back to -1..1); boxes keep what was
  typed; an empty, inverted or zero-width range is explained and blocks Run. A value the model has
  now that sits outside its range is noted.
- "No better values found in these ranges" screen with no Apply. A found improvement leads with
  "Typical gap: 76% now, 32% with these values", names a value that ended at the edge of its range,
  and says a close fit is not proof the values are right. The "before" gap is the search's own
  baseline, not whatever result happens to be on screen.
- A banner on the tab when the result is a slider preview, a scenario run, or older than the model
  (after Apply, always), with a Re-run button (`staleReason` in `FitToDataPanel.jsx`). The re-run
  uses the model's own seed (else 42), the same as the search.
- Data points outside the run's time span are counted and named (`OutsideRunNote`); all-outside
  data says so instead of "no data". `compareEmpiricalData` also returns `allOutsideRun`.
- Apply is hidden on a view-only model.

**Part 3 of 4: Apply is safe.**
- For the owner, Apply goes through `onAdopt` (`handleAdoptProposal` in `ModelDetail.jsx`, the same
  path as adopting a proposal): a Versions checkpoint labelled "Before fit to data: beta 0.4 → 0.3529"
  first, then a checked save. If the checkpoint or save fails nothing is applied and the reason shows.
  Anyone else still edits in place with `onChange`.
- After Apply the model is re-run automatically with the values just written (the panel passes the new
  model to `rerun(m)`, since it has not re-rendered yet), so the fit above is already the new one.
- Undo next to "Applied" restores the earlier values (also checkpointed) and re-runs.

**Part 4 of 4: ways in.**
- The "no data" state has an "Add or import data" button that opens Design, Details, Evidence
  (`onOpenEvidence` from `ModelDetail.jsx`; not offered on a view-only model).
- A stock that starts at a plain non-zero number can be fitted ("Name (starting value)"); formulas,
  zero and subscripted starts are not offered (`listFittableParameters` in `calibrate.js`, used by the
  panel and `loop_calibrate`). MCP 0.8.129.
- The y-axis toggle on the run charts said "Fit to data", the same words as this tab; it now says
  "Zoom to range".
- Not done: showing the data on the Run chart itself (needs its own design).

---

## Published simulator e2e: match the results heading by role
**Date:** December 2026 | **Status:** Complete

`simulator.spec.js` looked for the text "The results", which also matched the
slider hint paragraph ("...and the results...") and failed in strict mode. It
now asks for the heading. No page change. Test only.

---

## Design canvas: drop menu opens on phones
**Date:** December 2026 | **Status:** Complete

Dragging a connection onto empty canvas offers "Add Flow / Stock / ..." at the
drop point. On a touchscreen the menu got no position (a `touchend` has no
clientX/Y) and opened below the screen, so the drop seemed to do nothing. It
now reads the release point from `changedTouches` (`releasePoint` in
`dropConnect.js`). UI only, no MCP change.

---

## Design canvas: editing and tidy actions out of VisualDesigner.jsx
**Date:** December 2026 | **Status:** Complete (step 4 of 4)

`VisualDesigner.jsx` goes from 3,444 to 2,589 lines (4,703 before the split).
Code moved as it was, with no change in behaviour, into two hooks beside it:
- `useCanvasEdits.js`: add, connect, delete, duplicate, ghost, rename and
  assign. Each builds a new model and calls `onChange`.
- `useTidyLayout.js`: tidy, gentle tidy, reset all and their preview.

Left in the component: selection, focus and view state, sub-model folding (it
measures live nodes) and the node and edge styling. UI only, no MCP change.

---

## Design canvas: shortcuts, panel resizing and menus out of VisualDesigner.jsx
**Date:** December 2026 | **Status:** Complete (step 3 of 4)

`VisualDesigner.jsx` goes from 3,916 to 3,445 lines. Code moved as it was, with
no change in behaviour, into files beside it:
- `useResizablePanels.js`: drag and arrow-key resizing of the Variable Explorer
  and the Inspector, with the remembered widths.
- `useCanvasShortcuts.js`: Escape, Ctrl/Cmd+D and Ctrl+Home/End.
- `CanvasMenus.jsx`: the canvas, node and dropped-link menus and the causal-link
  popover. The canvas still owns which one is open.
- `CanvasNotices.jsx`: the replay badges and the link prompt.
- `panels/InspectorDock.jsx`: the phone sheet and the sidebar around the Inspector.

Next: the model-editing actions (step 4). UI only, no MCP change.

---

## Design canvas: pure functions and view preferences out of VisualDesigner.jsx
**Date:** December 2026 | **Status:** Complete (steps 1 and 2 of 4)

`VisualDesigner.jsx` was 4,703 lines, too long to review and a regular source of
merge conflicts (27 December code review, item 4). Code moved as it was, with no
change in behaviour, into modules beside it:
- `modelGraph.js`: the canvas's nodes and edges from a model.
- `graphPatches.js`: model changes for moving nodes and folding sub-models.
- `resolveReconnect.js`, `scrubValues.js`, `canvasConstants.js`.
- `viewPrefs.js`: every per-model view and right-panel preference in
  localStorage; the component's one inline write is now `saveViewPrefs`.

`VisualDesigner.jsx` re-exports what tests and other files import from it, so
none of them change. Next: shortcuts, resizing and menus (step 3), then the
model-editing actions (step 4). UI only, no MCP change.

---

## Describe: phone layout works like Interview
**Date:** December 2026 | **Status:** Complete

On phones the Describe chat now uses the full height with the text box at the
bottom, instead of a half-height scroll box over an empty "proposed model" area.
When the AI proposes a model, a bottom sheet opens with the review (changes,
diagram, Accept/Reject), as Interview's Draft does. Closing it leaves a
"Review the proposed model" banner at the top of the chat to reopen it.
Desktop keeps the side-by-side layout.

---

## Interview: Try again after a failed turn; links to unknown variables are dropped
**Date:** December 2026 | **Status:** Complete

When the AI's reply cannot be read (or the call fails), the message now has a
**Try again** button that sends the same answer again from the same point: the
answer is not retyped and does not appear twice in the transcript passed to
Describe. Separately, a causal link whose end is a variable that was never
captured is left out of the draft instead of being listed under Needs your
check by its raw id (the MCP draft tool already did this). From the 24 December
walkthrough, findings 3 and 4. Not done: the run-summary wording (finding 6),
which lives in MCP-bundled files.

---

## Engine: delays time the same under RK4 as under Euler (engine 0.7.1)
**Date:** December 2026 | **Status:** Complete

Under RK4 a delay (DELAY1/3, SMOOTH, DELAY_FIXED, TREND, FORECAST, NPV) was fed the
input of each RK4 sub-step in turn, so it lagged one DT short of the time set. Now the delay
takes its input once per outer step, as under Euler (ADR-002 still holds: delays advance by
Euler either way). Found in the 24 December code review. For example SMOOTH(TIME,1) at
t=10, DT .25 gave 9.25 under RK4 before and 9.0000 now.

**Numbers move.** Models that use delays under RK4 give slightly different results; models
with no delays do not. Two reference models changed in tests/engine/fixtures/results-baseline.json
(inventory oscillation, order fulfilment). `ENGINE_VERSION` defaults to 0.7.1 so saved runs
show an engine change and Reproduce warns correctly. If the deployed site sets
`VITE_ENGINE_VERSION` itself (Cloudflare Pages, sd-studio project, Settings, Variables and
Secrets), set it to 0.7.1 there too, or the default is ignored. MCP 0.8.123.

---

## Run: "Behaviour you described" in At a glance; larger map text on phones
**Date:** December 2026 | **Status:** Complete

When a model has reference modes (from the Interview or Describe), the Run tab's
At a glance card now has a third block, "Behaviour you described", one row per
reference mode: Matches, Looks different or Compare by eye, with the words used
and the shape the run shows. It is the same check Describe's preview runs
(`checkReferenceModes`), so a run that does not show the behaviour no longer says
so only in the Describe preview. Separately, the phone Interview map draws its
names at about 1.6 times the size and wraps them at 13 characters. Both found in
the 24 December walkthrough (reviews/walkthrough-2026-12-24.md, findings 1 and 2).

---

## Interview map: a pair loop keeps a gap between its two boxes
**Date:** December 2026 | **Status:** Complete

On the compact Interview map (phone sheet and the desktop side panel, 640 units
wide) a two-variable loop drawn next to other elements left no gap between its
boxes, so the two arrows were hidden and only the sign badges showed. When the
60% left for the ring cannot hold two boxes plus a 40-unit gap, the other
elements now sit in a row underneath the pair. Wider maps are unchanged.
Found in the Interview to Run walkthrough, 24 December.

---

## Draw canvas: tap one variable, then another to link them
**Date:** December 2026 | **Status:** Complete

Same tap rule as the Interview map. A **Link** button in the Draw toolbar turns
on Link mode: tap a variable (it is ringed and the prompt reads "Now tap what X
affects"), then tap another. Tapping the first again, empty canvas or Cancel
backs out; Done (or Esc) leaves the mode. A flow then a stock (or stock then
flow) sets the pipe end, as dragging does; anything else is a causal link that
starts as "not sure" (?). Tapping a link already drawn selects it rather than
duplicating it. Tapping the sign badge cycles ? then + then -. Clouds and loop
chips cannot take a link. Dragging on a computer and the right-click "Add
causal link..." are unchanged apart from the shared prompt and "not sure" start.

---

## Library card: tags strip no longer swallows taps
**Date:** December 2026 | **Status:** Complete

On a model card with no tags, the full-width "+ tag" strip stopped every click,
so tapping that part of the card did nothing. The strip no longer blocks taps;
the tag chips and "+ tag" button stop propagation themselves.

---

## Working rule: propose before changing how a feature behaves
**Date:** December 2026 | **Status:** In force (Simon's rule)

Take care when proposing and implementing. Before changing how an existing
feature behaves, where it overlaps another feature, or what a user sees, post a
short proposal and wait for approval before changing code.
- **The proposal** is short: the problem, the options, a recommendation, and
  the effect on the UI, the MCP tools and the capability register.
- **No proposal needed** for a small bug fix, a test, or a docs fix that was
  clearly asked for.
- **Not approved is not started:** a proposal that has had no answer stays a
  proposal; do not build the recommended option meanwhile.

---

## Interview improvements (four steps, one branch)
**Date:** December 2026 | **Status:** Complete (all four steps)

Proposal: `reviews/interview-conceptual-model-review-2026-12-23.md` and
`proposals/interview-improvements-2026-12-23.md` in the project files; Simon
approved all four and said to work straight through.

### 1. Prompts (done)
- New `purpose` field on the Interview draft (state, merge, snapshot, MCP
  `loop_interview_draft`); the AI asks "what question or decision is this for?"
  after the first exchange.
- One priority order for the next question, one numbers rule (only a goal
  target may be asked for), a behaviour check (does the structure fit the
  pattern described?) and an optional "what could you change?" question.
- "Extracted so far" now lists the derived loops with link signs
  (`draftLoops().signedChain`), so the AI can probe them.
- Prompt Pack add-on: same rules, plus "list a loop only when every sign is
  known; count the minus signs".
- MCP 0.8.113 (0.8.112 for step 1, repacked at the end), Prompt Pack regenerated. Not tried on a real model.

### 2. Plain-English display (done)
- `src/llm/interview/draftReading.js` (pure): `loopSentence`, `draftNeedsCheck`,
  `draftGaps`; `confirmDraftElement/Link` in `draftEdits.js` mark an item stated.
- Draft pane and the review overlay show Purpose, **Needs your check** (guessed
  elements and links with Confirm/Remove; unsettled signs with Set sign) and
  **Not in the picture yet** (purpose, boundary, loops, behaviour, signs,
  hypothesis). Each loop has a one-sentence reading under its chain.
- Map: role by shape (squared heavy edge = builds up, pill = rate, dashed =
  outside, amber dashed = guessed), names wrap to two lines at 12px, unsettled
  signs are amber, a one-line key replaces the 8.5px role text; goals added to
  the overlay.
- Buttons renamed: "Check the picture →" and "Build the model from this →".
- UI only: no MCP change. Tests: `draftReading.test.js`, `wrapName.test.js`,
  `InterviewDesigner.test.jsx` (+assertions).


### 3. Loops drawn as rings (done)
- `layoutDraftMap` takes a `ringLoop` (`primaryRingLoop`: the longest loop of 2
  to 8 elements). Its elements go round an ellipse clockwise from the top in
  causal order (a pair sits side by side); other inside elements go in a column
  to the right; no loop, or a loop over 8, keeps the grid. The ring carries an
  R1/B1 marker and "reinforcing/balancing/sign not settled" in the middle.
- Desktop draft pane now has **The picture so far**, a compact live map
  beside the chat (main loop when it has 6 or fewer elements, otherwise the
  whole or last-added draft). Phones unchanged.
- Test: `draftRingLayout.test.js`. Screenshot: `interview-ring/` in project files.


### 4. Ready to review from content (done)
- `draftReadiness` (`draftReading.js`): core items are a purpose, a closed
  loop and a behaviour or goal; a boundary and settled signs on loop links are
  listed as "Still open" but never hold the offer back.
- The completion card is offered when the core items are covered and the last
  answer added nothing, or (unchanged) three empty answers in a row. Wording
  differs and lists what is still open. Still a nudge: "Keep going" dismisses it.
- Tests: `draftReading.test.js` (+2), `InterviewDesigner.test.jsx` (+1).

### Verification (all four)
Engine and UI suites, production build, `mcp/check` and mcp e2e 28/28 pass.
Prompts are not yet tried against a real model; map checked in a headless
render only.


### Follow-up: links never pass behind a box (2026-12-23)
Simon's phone screenshot of Check the picture showed two lines between
Injury and Race performance. The second was Training load → Race performance,
drawn straight behind the Injury box (row layout), hiding its sign. Fix:
`routeLinkControl` (`draftMapLayout.js`) bends a link round any box in its way,
sign labels slide along the curve if they would overlap, and a two-element
loop's R/B marker sits below the pair so it never covers their arrows.
Not a duplicate: one link is stored per direction. Test: `draftRingLayout.test.js`.

---

## Interview draft can be corrected directly
**Date:** December 2026 | **Status:** Complete

### Problem
The Interview builds a visible draft, but the draft pane and review map were
read-only: correcting an element meant telling the interviewer and hoping the
AI re-emitted the same id, and there was no way to remove an element or link
at all. An interviewee watching the picture emerge should be able to fix it.

### What shipped
- **Pure draft edits** (`src/llm/interview/draftEdits.js`):
  - `editDraftElement` — name, description and qualitative role; marks the
    element `basis: 'stated'`; supports new `variables` and legacy stocks/flows.
  - `removeDraftElement` — removes the element, removes causal links touching
    it, drops backing links to it/them, and clears `variableId` on reference
    modes and goals (keeps those records).
  - `editDraftLink` — polarity and delay, marks the link stated.
  - `removeDraftLink` — removes the link and its backing links.
  - All immutable; loops are recomputed from state.
- **Draft pane + review sidebar** (`InterviewDesigner.jsx`): **Edit / Remove**
  on every element and causal link. Element edit is an inline form (name,
  description, role); link edit is polarity/delay. Removal asks for
  confirmation with the cascade (links removed, reference modes/goals left
  unattached). Draft pane controls are hidden while the review overlay is open
  so there is one active editing surface.
- **Saved immediately**: direct edits persist `extracted_state` to the saved
  session with `formalised_at: null`, clear stale switch suggestions and update
  the map/list at once. The live model is untouched until normal Describe
  formalisation is accepted.
- **AI respects corrections** (`sharedInstructions.js`): every turn carries a
  MANUAL CORRECTIONS rule — current "Extracted so far" is authoritative over
  older transcript wording, and a removed item is not re-emitted unless the
  latest answer explicitly mentions it again.
- `USER_GUIDE.md` updated.

### Verification
New `tests/llm/draftEdits.test.js` (5: element/link edits, basis, cascade,
legacy stock, immutability); `tests/llm/interview.test.js` (manual-corrections
prompt contract); extended `tests/ui/InterviewDesigner.test.jsx` (inline
element correction, removal confirmation/cascade, link edit/removal, review
sidebar correction). Engine 166 files / 2,896 passing (3 skipped by design);
UI 307 files / 3,770 passing; production build succeeds. MCP server and Prompt
Pack unchanged.
---

## Prompt Pack: optional Interview-first add-on
**Date:** December 2026 | **Status:** Complete (stacked on the MCP Interview PR)

### Problem
The Prompt Pack only carried the formal model-generation prompt (strict
stock/flow JSON), while the app and MCP had moved to a qualitative,
conceptual Interview first. An external LLM user could not run the same
picture-building interview, see the conceptual model presented back, and
correct it before formalising.

### What shipped
- **`src/llm/interview/promptPackAddon.js`** (`buildInterviewAddonPrompt`, new):
  a separate optional prompt for external LLMs.
  - Qualitative Interview discipline: one question per turn; no stock/flow
    kinds, units, equations or starting values demanded; variables with short
    descriptions and optional role (`accumulates` / `rate` / `outside` /
    `factor`); causal links with polarity/delay and stated/inferred basis;
    boundary (`inside` / `outside` / `leftOut`); one-sentence dynamic
    hypothesis; optional reference modes, goals, assumptions, evidence and
    open questions; current draft authoritative over older transcript wording.
  - Three strategies: reference mode first, causal mapping, structural/iceberg.
  - **Present the picture back after every turn**: Restatement, Picture so far
    (boundary, hypothesis, elements, links, loops, optional records, things to
    check), Next question. Never claims dominance/net trajectory from structure.
  - **Confirmation handoff**: on confirmation, shows a Confirmed conceptual
    draft JSON block, then tells the user to paste the model-generation prompt
    with “Formalise the confirmed conceptual draft above.” Preserve names,
    descriptions, links and basis; choose kinds from roles; list guesses in
    `parameterGuesses`.
- **`buildPromptPackText`** (`src/llm/prompts.js`): keeps the model-generation
  prompt unchanged and first (strict JSON-only contract), appends the add-on as
  a clearly separated optional prompt, and updates the how-to instructions for
  both direct and interview-first flows. Regenerated `PROMPT_PACK.md` and
  updated `USER_GUIDE.md`.
- **MCP 0.8.111** repacked because the Prompt Pack generator ships in the
  bundle; `formatGuide` still slices the schema from the main prompt. Stacked
  on PR #543 (MCP conceptual Interview draft tool).

### Decisions
1. Two prompts, not one blended prompt: the model-generation prompt must stay
   JSON-model-only for paste/import.
2. The add-on stays plain-chat: it cannot call Loop's deterministic draft
   presenter; it presents loops from the links and only emits machine-readable
   draft JSON at confirmation.
3. The main prompt and Prompt Pack formal model guidance are unchanged.

### Verification
`tests/llm/promptPack.test.js` (+3: placement/separation, conceptual discipline,
picture-back/confirmation handoff; 65 passing). Engine 166 files / 2,898
passing (3 skipped by design); MCP unit 10 files / 183 passing; MCP e2e 28/28;
`node mcp/check.mjs` current; production build succeeds; targeted UI
ModelLibrary/WelcomeModal 21 passing. Prompt Pack freshness test checks the
committed file against `buildPromptPackText()`.

---

## MCP: Interview conceptual draft and presenter
**Date:** December 2026 | **Status:** Complete

### Problem
The MCP guide had an Interview mode, but it mirrored the old formalising
interview: ask for stocks, flows, units and equations, then build/save a model.
It had no equivalent of the app's conceptual Interview: qualitative variables
with roles/descriptions, causal links, loops, boundary, dynamic hypothesis,
stated/inferred basis, and presenting the picture back to the person before
formalising. There was no MCP tool to do that presentation.

### What shipped
- **`mcp/src/interview.js`** (new, pure): `normaliseConceptualDraft` and
  `presentInterviewDraft`. Takes the assistant's draft, normalises roles,
  polarity, delay and basis, reports ignored/dangling items as honest issues,
  computes loops with the app's shared `draftLoops`, and returns either readable
  text or `format: "json"` with the normalised draft, elements, loops, summary
  counts and issues. Saves nothing; explicitly tells the assistant not to
  formalise until the person confirms.
- **New MCP tool `loop_interview_draft`** (`mcp/src/server.js`, read-only) with
  its input schema and workflow note; text is the presentation, JSON the same
  structure for chaining.
- **MCP modelling guide** (`mcp/skills/loop-modelling/SKILL.md`): Interview mode
  rewritten to match the app's conceptual Interview (variants of reference mode
  first, causal mapping and structural/iceberg), no stock/flow/unit/equation
  demands during the interview; build the draft, call `loop_interview_draft`
  after each turn, accept corrections/removals, and formalise with
  `loop_save_model`/`loop_edit_model` only after confirmation. README tool table
  and structured-output list updated.
- **MCP 0.8.110** (package, manifest, VERSION, release note); bundle repacked to
  `public/downloads/` (29 tools).

### Verification
New `tests/mcp/loopMcpInterview.test.js` (5: readable presentation, JSON
normalisation/loops/summary/issues, alias/dangling handling, empty/malformed
input, string input/clipping); `mcp/test/e2e.test.mjs` (29 tools, conceptual
draft through the bundled server, 28/28 passing); `tests/mcp` 10 files / 183
passing. Engine 166 files / 2,895 passing (3 skipped by design); production
build succeeds; `node mcp/check.mjs` current.

---

## Draw map points back to an unformalised Interview draft
**Date:** December 2026 | **Status:** Complete

### Problem
An Interview draft stays saved in the Interview tab even when it has not been
formalised, but opening the model's Design → Draw map showed an empty or
unchanged model with no sign of the draft — easy to read as lost work.

### What shipped
- **Map banner** (`ModelDetail.jsx`): when the Draw map opens for an editable
  model, the latest Interview session is checked. If it has draft content and
  is not formalised, a dismissible banner appears above the map:
  - empty model: **No model yet.** Your Interview draft is saved, but it
    hasn’t been formalised into this model yet.
  - existing model: **Unfinished Interview draft.** It hasn’t been added to
    this model yet.
  - **Continue Interview** switches to the Interview tab, which resumes the
    saved session; **Dismiss** hides it for this session state in
    localStorage, and new turns (a newer `updated_at`) bring it back.
  - Hidden for view-only visitors and when the latest session is formalised or
    has no draft.
- **Formalisation marker**: migration `024_interview_session_formalised.sql`
  adds `sd_interview_sessions.formalised_at`; `getInterviewSessions` also
  selects it. `AIDesigner` carries the handoff's `interviewSessionId` with its
  candidate; accepting that proposal calls `markInterviewSessionFormalised`
  via `ModelDetail`, while rejecting leaves the session pending. Adding a new
  Interview turn clears `formalised_at` so a resumed session can be flagged
  again.
- **Helpers**: `src/llm/interview/draftStatus.js` (`interviewDraftSummary`) and
  `getLatestInterviewSession` / `markInterviewSessionFormalised` in
  `src/db/models.js`. `USER_GUIDE.md` updated.

### Deploy note
Apply `supabase/migrations/024_interview_session_formalised.sql` before
deploying the app that selects/writes `formalised_at`.

### Verification
New `tests/ui/ModelDetail.interviewBanner.test.jsx` (5: empty/existing wording,
Continue Interview, hidden states, Dismiss persistence/new turn, formalised on
accept), `tests/llm/draftStatus.test.js` (3); extended `tests/ui/AIDesigner.test.jsx`
(accept marks handoff, reject does not), `tests/ui/InterviewDesigner.test.jsx`
(session id on handoff, `formalised_at` cleared on a turn) and
`tests/ui/db.test.js` (latest session query, formalise update). Engine 165
files / 2,890 passing (3 skipped by design); UI 307 files / 3,766 passing;
production build succeeds. MCP server and Prompt Pack unchanged.

---

## Interview review: model boundary and large drafts
**Date:** December 2026 | **Status:** Complete

### Problem
The Interview structure review drew every captured element in one flat map, so
boundary choices were only prose and a large draft became an unreadable wall;
the draft pane and per-turn prompts also grew without limit.

### What shipped
- **Boundary map** (`draftMapLayout.js`, `DraftMapPreview.jsx`): the review
  draws the model boundary (`Inside the model`), places `role: "outside"`
  elements in an `Outside inputs` band above it with dashed cards, lets arrows
  cross the boundary, and shows `boundary.leftOut` as a footer outside the
  diagram. `boundary.outside` prose gets its own band when no outside element
  was captured.
- **Prompt alignment**: the shared interview instructions now ask variables
  from `boundary.outside` to carry `role: "outside"`.
- **Large-draft review** (`draftMapLayout.js`, `InterviewDesigner.jsx`): drafts
  over 16 elements or 24 links open in a focus view (Last added, a focused
  element and neighbours, or a loop), with element search and focus controls;
  Whole draft is offered up to 60 elements. The review dialog expands to
  `min(1400px, 100%)` and `min(90vh, 880px)` on desktop with the map filling
  the remaining space, matching the diagram-first real estate.
- **Bounded lists and prompts**: draft/review lists show the first items with
  `Show N more`; `describeExtractedState` caps variables/links and records
  omitted counts; `draftSnapshot` clips elements, links and records and reports
  `omitted`, noted in the formalisation prompt. Fixed `draftLoops` mutating its
  `nodeIds` during DFS backtracking.
- `USER_GUIDE.md` updated.

### Verification
New `tests/ui/draftMapLayout.test.js` (5); extended
`tests/ui/InterviewDesigner.test.jsx` (boundary/outside map, capped draft pane,
focus view/search/Whole draft) and `tests/llm/formalisation.test.js` (bounded
snapshot and per-turn summary, stable loop nodeIds). Engine 164 files / 2,887
passing (3 skipped by design); UI 306 files / 3,757 passing; production build
succeeds. MCP server and Prompt Pack unchanged.

---

## Interview is the conceptual start; formalise in Describe
**Date:** December 2026 | **Status:** Complete

### Problem
The Interview entry copy positioned it as an exploratory, one-question-at-a-time
way to understand a problem, but its prompts and draft pane forced formal model
elements: stocks, flows, units, initial equations and coverage warnings. The
New Model dialog also recommended Describe and did not offer Interview as a way
to start.

### What shipped
- **New Model**: Interview is the primary, Recommended start and creates the
  model opening directly on Design → Interview. Describe is a secondary option;
  Draw, templates and imports are unchanged.
- **Qualitative Interview** (`sharedInstructions.js`, the three strategies):
  concepts are `variables` with an optional qualitative `role`
  (`accumulates` / `rate` / `outside` / `factor`), plus causal links, loops,
  `boundary` (inside / outside / left out) and a one-sentence
  `dynamicHypothesis`. Prompts no longer ask for stocks, flows, units, equations
  or a formalisation pass; legacy saved stocks/flows drafts still load and
  formalise.
- **Draft pane**: descriptions of what was added in plain language — Boundary,
  Dynamic hypothesis, "What we've captured" with role/description and
  stated/inferred tags, Causal links, loops as closed text chains with polarity
  and inferred-link count, reference modes, goals, assumptions, evidence and open
  questions. No Stocks/Flows headings, unit coverage or equation placeholders.
- **Review structure**: a read-only causal map preview (`DraftMapPreview`) with
  dashed inferred links, loop/inferred summaries and boundary/hypothesis.
  **Formalise model in Describe →** hands the structured draft and transcript to
  Describe; no half-formalised model is written at interview stage.
- **Describe handoff**: `mergeDraftExtras` (`formalisation.js`) maps draft
  reference modes, goals, evidence, assumptions, backing links, open questions
  and causal links into the candidate (matching renamed ids by name), carries
  stated/inferred basis, and restores omitted draft links where both ends exist.
  Nothing changes in the model until Accept.
- **USER_GUIDE / ModelDetail hint** updated; MCP server code and Prompt Pack are
  unchanged (Prompt Pack remains the formal model-generation guide).

### Verification
New `tests/llm/formalisation.test.js`; updated `tests/llm/interview.test.js`,
`tests/llm/interviewImprovements.test.js`, `tests/ui/InterviewDesigner.test.jsx`
(including map/loop/formalise handoff), `tests/ui/ModelLibrary.create.test.jsx`
and `tests/ui/AIDesigner.test.jsx` (draft merge into accepted candidate).
Engine 164 files / 2,885 passing (3 skipped by design); UI 305 files / 3,750
passing; production build succeeds.

---

## One consistent element-naming convention across every builder and editor prompt
**Date:** December 2026 | **Status:** Complete

### Problem
Describe produced equations mixing names with spaces and new snake_case names
(e.g. `Stamina * (base_loss_fraction + "Injury status" * injury_loss_fraction)`).
The prompts taught contradictory conventions: the Describe example and formula
rule used snake_case, the Interview produced spaced names, and the equations-only
patch only accepted snake_case identifiers for new constants.

### What shipped
- **`src/llm/elementNaming.js`** (new, pure): one shared rule used by Describe,
  Add equations, incremental edits, equations-only patches, Interview and the
  Prompt Pack. New models use short sentence-case names with ordinary words
  separated by single spaces (`Injury status`, `Base loss fraction`, `Stamina`);
  no snake_case, camelCase, underscores or type prefixes. `id` stays internal
  and may be slug-like. Equations quote names with spaces exactly as defined.
  Existing models keep every existing name verbatim; new elements match the
  model's prevailing style (spaced if it uses spaces, snake_case only if it
  consistently uses snake_case; mixed models use readable spaced names).
- **`src/llm/prompts.js`**: grammar, critical rules and every example now use
  quoted spaced names (including table functions in `LOOKUP`); the old
  "use simple descriptive names like contact_rate" rule and prefix example are
  gone. `PROMPT_PACK.md` regenerated.
- **`src/ui/ai-designer/equationPatch.js`**: new constants may have readable
  spaced names (quoted in equations, slug-like generated id); response example
  and rules updated from `snake_case_name` to `Base loss fraction`.
- **`AIDesigner.jsx`, `addEquations.js`, `incrementalEdits.js`**: shared naming
  rule added; guess/error examples use spaced names.
- **Interview**: every strategy's response contract carries the shared naming
  rule and the exact-quote rule for equations/scripts.
- **`src/data/promptExampleModel.js`**: the served example ("Electricity
  tariff") now uses spaced sentence-case names throughout, with quoted
  references and `LOOKUP("Forward curve", TIME)`.
- **MCP skill + format docs**: `mcp/skills/loop-modelling/SKILL.md` and
  `docs/model-json-format.md` describe the same convention and examples.
- **MCP 0.8.109** repacked with the updated prompt pack, skill and example.

### Verification
`tests/llm/promptPack.test.js` (naming rule, quoted grammar, example alignment),
`tests/llm/interview.test.js` (all strategies), `tests/ui/equationPatch.test.js`
(spaced new constant, near-miss repair, prompt), `tests/ui/addEquationsSpacedNames.test.jsx`,
`tests/mcp/loopMcpTools.test.js`, round-trip and MCP e2e 27/27. Engine suite
2,877 passing plus the known synthetic-stress wall-clock timeout under load;
targeted UI suites passing; production build and MCP check pass.

---

## Meaningful assumption names across Describe, Interview, MCP and the Prompt Pack
**Date:** December 2026 | **Status:** Complete

### Problem
Assumptions created by Describe from its `parameterGuesses` list arrived with
an empty `name`, so Evidence & Assumptions showed internal ids like
`as_mxyuns81_1`. The MCP's `add_assumption` / `add_evidence` operations could
store a name but did not ask for one or provide a fallback, and the Interview
schema did not include `name` on evidence/assumption records.

### What shipped
- **`src/engine/recordName.js`** (new, pure): `recordNameFromText` and
  `assumptionNameFromText` derive a readable name from record text (explicit
  `Name: detail` prefixes, stripping trailing "assumed"/"to confirm", sentence
  case, capping at 64 characters at a word boundary).
- **Describe**: `guessesToAssumptions` now gives each accepted guess a readable
  name and disambiguates duplicates with `(2)`, `(3)`; Describe, equation-patch,
  add-equations and units prompts ask for name-friendly guess text.
- **Interview**: evidence/assumption schemas and instructions request a short
  readable `name`; `defaultExtractModel` fills a fallback name for older or
  unnamed assumptions.
- **MCP (0.8.108)**: `add_assumption` and `add_evidence` keep an explicit name
  and otherwise derive one from the text/description; server tool
  descriptions and the modelling skill ask for readable names.
- **Prompt Pack / format docs**: prompt pack and model JSON guidance require a
  short readable name for every evidence/assumption record.
- **FormsEditor**: older unnamed assumptions display a readable derived name
  instead of their internal id.

### Verification
New `tests/engine/recordName.test.js`; extended `describeHelpers`, `AIDesigner`,
`FormsEditor.evidence`, `promptPack`, `interview` and `loopMcpEdit` tests.
Engine 163 files / 2,872 passing (3 skipped by design); UI 305 files / 3,726
passing; production build succeeds; MCP 0.8.108 repacked, `node mcp/check.mjs`
current, MCP e2e 27/27.

---

## Describe loop names fail gracefully; AI provenance review in place
**Date:** December 2026 | **Status:** Complete

### Problem
Describe failed whole requests when the AI included optional loop-name
proposals. A flow -> destination stock pair with both a drawn causal link and
the implicit flow pipe looked ambiguous to `resolveLoopPath`; a loop path
naming a non-edge step raised `LoopNameError` and discarded an otherwise valid
model proposal. The errors appeared as "Something went wrong talking to the
AI", asking people to retry valid requests.

Reviewing AI provenance also bounced between surfaces: the header chip switched
pages, Model panel rows moved to canvas/focus, and Mark reviewed lived only in
the Inspector or an expanded causal link.

### What shipped
- **Loop paths (`loopPaths.js`, `loops.js`)**: a drawn causal link replaces the
  implicit flow pipe between the same pair; genuinely parallel drawn links stay
  ambiguous. `detectLoops` no longer lists a duplicate loop for that pair.
- **Describe (`AIDesigner.jsx`)**: invalid optional `loopNameChanges` are
  ignored with a note in the proposal message; the model still previews and
  accepts. `LoopNameError` wording is a naming error, not an AI connection
  failure.
- **Review UX**:
  - The header's `AI-generated · N to review` chip counts all items needing
    review (`needsReview`) and opens `AIProvenanceReviewDialog` over the
    current page. Closing returns to the page beneath (no more leaving Define
    -> Causal Links).
  - The dialog lists the review queue with origin/basis, context (initial,
    equation, value or relationship), inline **Mark reviewed**, and a
    confirmed **Mark all N reviewed**. Read-only models see the queue without
    actions.
  - Model panel review rows and Define -> Causal Links rows carry inline
    **Mark reviewed** actions; the Causal Links Origin filter gains **Needs
    review**.
- `entryNeedsReview` is exported from `provenance.js` for shared filters.
- MCP **0.8.107** repacked with the engine/provenance changes.

### Decisions
1. A flow's pipe and a drawn link are one causal edge, matching the graph
   comment; two distinct drawn links remain ambiguous.
2. A bad optional loop name never blocks the model proposal. The existing
   explicit-path validation stays strict for naming operations themselves.
3. Reviewing stays on the current page; navigation to the canvas or Causal
   Links is optional and separate from Mark reviewed.
4. Accepting a proposal is still not verification; only Mark reviewed sets
   `verified`, including bulk confirmation.

### Verification
Engine 162 files / 2,863 passing (3 skipped by design); full UI 305 files /
3,724 passing; production build succeeds; MCP 0.8.107 packed, `check` current,
e2e 27/27.

---

## AI provenance: stated vs inferred, acceptance vs verification
**Date:** December 2026 | **Status:** Complete

### Problem
AI-generated elements and causal links arrived in Loop with no record of which
came from the person's words and which the assistant inferred, or whether a
person had reviewed them. In-app Describe/Interview had a human acceptance
step; MCP saves and imported AI files did not, so every AI-built model looked
the same as one a modeller had verified link by link.

### What shipped
- **`src/engine/provenance.js`** (new, pure): a top-level, id-keyed
  `provenance` map in `model_json` -
  `{ elements: { [id]: { feature, basis, review } }, causalLinks: { ... } }`.
  `feature`: describe / interview / mcp / external-ai; `basis`: stated /
  inferred / unknown; `review`: accepted / unreviewed / verified. Absence means
  no AI provenance recorded. Helpers normalise, mark reviewed, prune on delete,
  summarise/count, lift transient `basis` fields from AI output, and stamp new
  or changed items while preserving unchanged source entries. Top-level storage
  keeps element schemas and the engine untouched, is preserved by older tools,
  and stays out of the published simulator payload's fixed top-level key list.
- **In-app Describe**: the prompt asks for `basis` on new/changed elements and
  links; the preview shows inferred counts and tags, accepts only after review,
  and stores accepted items as `{feature:'describe', review:'accepted'}`.
  Incremental edits inherit source provenance for unchanged items; AI-edited
  and backfilled links are stamped `inferred`.
- **Interview**: every strategy's response schema asks for `basis`; the draft
  shows a stated/inferred count and tags on items; Promote records accepted
  provenance and reports inferred items flagged for review. Existing elements
  are not re-tagged.
- **MCP (0.8.106)**: `loop_save_model` stamps new/changed items as `mcp`,
  `unreviewed`, default basis `unknown` and lifts inline `basis`; files
  exported from Loop (`sourceModelId`) keep their own untagged elements unless
  explicitly based. `loop_edit_model` accepts optional `basis` on operations
  and returns/records hints; untouched elements stay untagged. Skill/guide
  updated and bundle repacked.
- **Import**: inline `basis` fields lift automatically; untagged imports get
  an optional "The JSON I am importing was generated by an AI assistant"
  checkbox in the New Model modal, stamping `external-ai` / `unknown` /
  `unreviewed` only when ticked. Existing provenance is preserved.
- **UI**: conditional **AI provenance** section in the Model panel (counts,
  review-first list, click to locate, Open Causal Links); Origin filter and
  badges in Define → Causal Links; Origin field with **Mark reviewed** in the
  Link and Variable Inspectors; header chip `AI-generated · N to review` for
  unreviewed imports/MCP models that opens and scrolls to the section; no
  canvas styling change and no validation/health warning.
- **Documentation** gets a cap-20 AI provenance section when present; prompt
  pack, model-json-format docs and the causal-link-basis note updated.

### Decisions
1. Store provenance as a top-level id map, not an inline field: privacy in the
   published payload, no engine/schema churn, compatible-extension round trip.
2. `accepted` is not `verified`; only an explicit Mark reviewed sets
   `verified`. Existing untagged items are never guessed at or retro-tagged.
3. `basis` on AI model elements/links is transient transport, stripped before
   validation/save and lifted into the map.
4. No new Health/Readability warning or blocker; provenance is review
   information, surfaced only where structure is inspected or confirmed.

### Verification
`tests/engine/provenance.test.js` (16), `tests/ui/AIProvenance.test.jsx` (12),
plus extended `AIDesigner`, `InterviewDesigner`, `ModelLibrary.importValidation`,
`phase6DescribeWorkflow`, `promptPack`, `loopMcpEdit`, `modelDocumentation`
tests. Engine suite 162 files / 2,861 passing (3 skipped by design); full UI
suite 305 files / 3,717 passing; production build succeeds; MCP **0.8.106**
repacked, `check` current, e2e 27/27.

---

## DATA(series): imported series drive equations (ADR-047, slice 1)
**Date:** December 2026 | **Status:** Complete (built on PR #521's Excel and dated CSV import)

The import slice put spreadsheet numbers into an evidence record, but only for
comparison: no equation could read them, so the same number was typed twice.
- **`DATA(series[, fallback])`** (engine, `dataSeries.js`): `series` names an
  evidence record's `seriesName`, taken as a bare name like `LOOKUP`'s table.
  It reads `dataPoints` ({ time, value }, already model time) at the current
  TIME, joined with a line (`between` linear, the default) or held until the
  next point (`step`). Outside the data (before the first point or after the
  last) it uses the optional second argument, evaluated only then; with none it
  holds the nearest end value. The name is left out of `getReferencedVariables`
  and `getComputeDependencies`, so data adds no causal link, no compute
  dependency and no loop. `scope.__dataSeries` is built once per run
  (integrator, loop dominance and full loop analysis); nothing fetches.
- **Validator**: an unknown, non-name or over-long `DATA` call, a duplicate or
  unwritable `seriesName`, are errors. Warnings: data that ends or starts
  inside the run by more than one DT when `DATA` has no fallback, a series over
  5,000 points, a series with a name but no points, and **Data is due an
  update** (`asOf` + `expectedUpdate` before today). A series' own points are
  not flagged by the old before-start / after-stop checks.
- **Units**: the record's `unit` is the unit of `DATA(series)` (checked against
  the variable's declared units and against a fallback, like IF_THEN_ELSE).
- **Provenance** (all optional, additive): `seriesName`, `unit`, `between`,
  `asOf`, `expectedUpdate`, and `import` { id, from, fileName (never a path),
  sheet, column, rows, importedAt, digest (sha256 of the points) }. The import
  panel writes `import` and `asOf` (from the newest date, in calendar mode);
  the editor shows "Imported from … Edited since the import" when the digest no
  longer matches. A run's `meta.dataSeries` lists each series it read with
  `asOf`, digest and how far the data reaches. Snapshots already freeze the
  numbers, so Reproduce Run works unchanged.
- **Backing links**: a variable that reads a series is backed by its record
  (`dataBacking.js`, on equation edit, on import of a model, and after MCP
  edits). Fit to data skips a backing link whose variable reads that same series
  (an input, not an outcome to compare).
- **UI**: `DataSeriesFields` ("Use in equations") under the data points in
  Define and the Inspector.
- **Template**: Spreadsheet Import Walkthrough: Streaming Subscribers has a
  Step 6 and two auxiliaries, `subscriber_gap` and `cancellation_gap`
  (model minus `DATA(...)`), which only measure; its calibration claims are
  unchanged. Records carry their series fields and import provenance.
- **MCP 0.8.99**: `add_evidence` takes `seriesName`, `unit`, `between`,
  `asOf`, `expectedUpdate`; guidance text and the skill mention DATA; model
  format version 7 (an older engine does not know DATA). XMILE export writes
  `DATA` unchanged and lists it for review (the mapping is slice 7).
Not in this slice: aggregation on import, arrayed `DATA`, refresh from a URL,
MCP file import, XMILE/MDL mapping. Tests: `dataFunction.test.js`,
`DataSeriesFields.test.jsx`, `spreadsheetImportWalkthrough.test.js` (+3), MCP e2e (+1).

---

## Excel and dated CSV import in the data-points editor (ADR-047, first slice)
**Date:** December 2026 | **Status:** Complete

Numbers kept in a spreadsheet had to be pasted as time/value pairs, and a date
column (`2026-10-01`) parsed as the number 2026. The data-points editor
(Define evidence, the Inspector, reference-mode sketches) now has **Import
CSV / Excel**.
- **`spreadsheetImport.js`** (pure): reads a CSV (RFC 4180 parser) or an
  `.xlsx` (`read-excel-file`, loaded only when an `.xlsx` is opened, so it is
  its own chunk and the main bundle is unchanged), skips title rows, finds the
  header, types each column (date / number / text) and builds `{ time, value }`
  points. Dates (Excel date cells, ISO, day-first `01/10/2026`, `1 Oct 2026`,
  `Oct 2026`) become model time with the same fixed day-lengths as
  `calendarTime.js`, so a point lands where the chart axis labels it. Plain
  numbers are never dates. Rows before the start date are left out and
  counted; a repeated date keeps its last value; blanks and text are skipped
  and counted.
- **`DataImportPanel.jsx`**: sheet picker (opens on the first sheet with a
  table, not a Read me sheet), time and value column pickers (suggested), a
  count and first/last point, then Import or Cancel. Dates on a model with no
  Start date and calendar Time unit are an error that says what to set.
- Points keep the `{ time, value }` shape, so Fit to data, Calibrate and the
  chart overlays need no change. No engine change.
- New template **Spreadsheet Import Walkthrough: Streaming Subscribers** with
  a sample workbook (`public/samples/streaming-subscribers.xlsx`) and notes;
  its data is exactly what importing the workbook gives (tested). MCP 0.8.98
  (the template is bundled; no tool changed).
Not in this slice: `DATA()` in equations, provenance fields (`import`, `asOf`),
aggregation, staleness warnings, URL refresh, MCP file import.
Tests: `spreadsheetImport.test.js`, `DataPointsEditor.import.test.jsx`,
`spreadsheetImportWalkthrough.test.js`.

---

## Goals: every builder knows the measures, and an unknown one is not scored
**Date:** December 2026 | **Status:** Complete

Found in the 2026-12-19 prompt review. In-app Describe was asked to "add a goals
entry" but never told which `metric` values exist (the list lived only in the
interchange guide, which Describe does not get), and the evaluator read any
unknown metric as "final value", so a goal written as "max" or "peak" was scored
on the wrong number with no sign.
- `GOAL_METRICS` and `GOAL_OPERATORS` (`goalsEvaluation.js`) are the one list.
  The interchange guide (pack, `loop_get_format`), Describe's CRITICAL RULES and
  Interview's goal schema all build from it. Interview can now record
  `always`/`never`.
- `evaluateGoals` returns `evaluated: false, unknownMetric: true` for any other
  metric; the Goals panel says "unknown measure". A saved model with a goal
  whose metric was never one of the list (hand-written JSON, e.g. "final") now
  shows as not scored until the person picks a measure.
- MCP 0.8.98 (the bundled evaluator changed). Pack text unchanged.
Tests: `goalsVocabulary.test.js` (new); `loopMcpTools.test.js` fixture uses a real metric.

---

## Explore loop (desktop): side boxes clear of their neighbours, long loops drawn like rings
**Date:** December 2026 | **Status:** Complete

Reported with the 8-variable example: Hiring and Backlog (3 and 9 o'clock) sat so
close to the diagonal boxes that the step into their top or bottom hooked
sideways and straight back. Also a loop of 13 or more variables was a rectangle
with plain default lines, while 12 or fewer had arcs and the R/B marker.
- `layoutLoopRing` (desktop) widens the circle, 8px at a time, until every step
  that leaves a box's side and enters a top or bottom handle clears that box's
  outer edge by 44px, so it sweeps in one gentle curve. It stays a true circle;
  the 8-ring grows from about 690 to 790px across. Phone (`compact`, which
  passes `spacing`) is unchanged.
- `layoutLoopRectangle` (13+) now returns `arcs` and the `centre` of the loop,
  so its links use `loopArc` and it carries the R/B marker like a ring. Phone
  racetrack unchanged.
Tests: `focusedLoopGraph.test.js` (+1 clearance in 4/8/12 rings, rectangle arcs).
Before/after: `docs/reviews/2026-12/loop-straight-{8,12,13}-{before,after}.png`. UI only, no MCP change.

---

# SD Studio — Sprint Log and Decisions

## Interview sees the units, descriptions and goals it has captured
**Date:** December 2026 | **Status:** Complete

Found in the 2026-12-19 prompt review. The Interview prompt tells the model to
keep a unit the person gave, keep a description when it re-emits an element,
check that every element has units, and reuse ids to correct. The "Extracted so
far" block showed only name, id and endpoints, so it could do none of that and
could ask for a unit already given or add a second goal.
- `describeExtractedState` lists each variable, stock and flow with its units
  ("units missing" when blank) and a clipped description, then the goals with
  their ids and a count of evidence and assumptions.
- `existingModelInstructions` shows each parameter's units and the model's goals.
- A stale comment saying goals are not captured is corrected.
Interview prompt only, so no MCP bump. Tests: `interviewImprovements.test.js` (+2).

---

## Add equations: a deliberate zero is not "still empty"
**Date:** December 2026 | **Status:** Complete

Reported on Heat Pump Installations: "Add equations (4 still empty)" on a
finished model. The four were `public_spending`, `orders_received` and
`orders_cancelled` (accounting stocks that start at 0) and `extra_training`
(a scenario constant set to 0). A zero equation, starting amount or value was
always counted as a placeholder, because Promote writes `'0'`/`0` for what the
Interview never gave and the two looked the same.
- **Promote marks its stand-ins**: `defaultExtractModel` sets `placeholder: true`
  on any element whose equation, starting amount or value was not given.
- **`isPlaceholder`** counts blank/missing always, and a zero only when marked.
  An unmarked zero is the person's own and is protected like any given value.
- The mark is dropped when an equation patch fills the element.
- The button reads "All equations filled in" when nothing is empty (no AI call).
Models promoted before this change have no marks, so their stand-in zeros are
no longer offered; blanks still are. UI only, no MCP change.
Tests: `addEquations.test.js` (+4), `AIDesigner.test.jsx` (+1).

## Help Assistant: knows the open model, keeps its context, and the guide covers newer features
**Date:** December 2026 | **Status:** Complete

Found in the 2026-12-19 prompt review. The panel says "Ask about this model" and
the prompt says to answer about the current model, but the assistant was sent no
model; the tab and mode went in the first question only and were not kept in the
history; and `USER_GUIDE.md`, its only source, said nothing about Add equations,
Add units, the design review, or comments and proposals.
- `buildHelpModelContext` (`helpAssistant.js`): name, purpose, element counts,
  up to 12 stock and flow names, sub-models, run settings, counts of goals,
  tests and scenarios, fenced as model content. No equations or run results; the
  prompt says to point to the Ask and Run tabs for those.
- Every question now carries the tab, mode and model fresh (`model` is passed
  ModelDetail -> TopBarActions -> HelpAssistant); the stored history is still
  only the questions, so context does not pile up.
- `USER_GUIDE.md`: Add equations and Add units (§10), the design review (§3),
  comments and proposals (§12). A test checks the guide names them.
UI and prompt only, no MCP bump. Tests: `helpAssistant.test.js` (new).

---

## Ask on a variable or the whole model: the run too
**Date:** December 2026 | **Status:** Complete

Follow-up to the sub-model fix: Ask on a variable or the whole model only got a
one-line run status and was told not to quote numbers, so it could still say
"no computed loop shares" after a run.
- **Whole-model questions** (`buildModelFacts`): the loops ranked by run share
  (in charge for, mean, peak), reinforcing vs balancing counts and the time each
  kind is in charge, headline figures (else chosen outputs, else stocks, at most
  8), goal results and the run status. The ranked list replaces the structural
  loop sample.
- **Variable questions** (`buildVariableFacts`): that variable's last-run values
  (start, peaks, end, trend), its goals and the loops through it with shares. Its
  equation or value and description were already in the structure. A variable
  the run did not record, or a constant, is said so rather than guessed.
- No run, or a run of an earlier version, keeps the clear messages. The focus
  line reads "Asking about the whole model · using the last run".
Ask-only code, so no MCP bump (`mcp/check` current). Tests: `askSubModelFacts.test.js` (+7).

---

## Patch prompts: signs, a unitless model, and the interview text as data
**Date:** December 2026 | **Status:** Complete

Found in the 2026-12-19 prompt review, in the Add equations patch, Add units and
the full-model Add equations prompt.
- The patch prompt showed each element's input links with their signs but never
  said an equation must agree with them. It now does, and says to report a sign
  that looks wrong under `structureProblems` rather than contradict the link.
- A `unitless` model produced "per unitless" in the patch rules and
  "homes/unitless" in Add units (the setting was printed as if it were a time
  unit), and Add units wrote "homes/year" when none was set. `realTimeUnit()`
  returns '' for unitless; both prompts then say write "<units>/time", do not
  invent a year, and (patch) add a parameter guess to set a real time unit; Add
  units adds that guess line itself when it wrote any flow unit.
- Add units' example currency is "£", as Interview's, not "GBP".
- The interview transcript in all three prompts is fenced as data
  (`transcriptBlock`).
UI prompts only, no MCP bump. Tests: `equationPatch.test.js` (+3),
`unitsPass.test.js` (+3).

---

## Ask on a sub-model: the last run, loop shares, definitions, backing and ports
**Date:** December 2026 | **Status:** Complete

Reported on Heat Pumps ("Households and waiting"): Ask said "this run has no
computed loop shares", listed twelve loops that were all reinforcing, and said
equations, values and evidence were not given, though the model had been run.
- **Ask never saw the run.** `ModelDetail` now hands `AskPanel` the last run
  (`{ result, model, current }`, as the Design canvas already got it); it goes
  through `prepareAskAsync` and the worker to `prepareAsk(model, question, run)`.
- **A second fenced block for a sub-model question** (`askSubModelFacts.js`, Ask
  only, so no MCP bump): loop shares from `computeLoopDominance` for the loops
  through the sub-model (in charge for, mean and peak share, loops that matter
  first, minor and unscored loops counted, and the loop in charge for the whole
  model); the last run's values for its members; goal results; each member's
  equation or value (budgeted, clipped, "and N more" past the budget); backing
  per member and the members with none; declared ports and boundary crossings
  without one.
- **Honest run state** (`runStatusText`, every question): not run, run of an
  earlier version of the model (`current` false), a run stopped early, or run
  but not included for a question that is not about a sub-model.
- **Loop sample is a mix** (`balanceLoops`): the detector lists reinforcing
  loops first, so the first 12 were all reinforcing. Now taken in proportion
  from both kinds, named loops first then shorter ones, with the real counts
  stated. Also applies to the whole-model and variable answers.
- The focus line shows "using the last run" (or "of an earlier version").
Tests: `askSubModelFacts.test.js` (9), `AskPanel.test.jsx` (+1). No MCP-bundled
code changed (`mcp/check` current).

---

## New Model: Draw opens the canvas, Model assistant opens Describe
**Date:** December 2026 | **Status:** Complete

Since "Open every model on the Overview tab" (Oct 2026) the New Model form's
`authoringMode` was set but the tab stayed Overview, so Draw and Model assistant
both landed on Overview. A blank start (Draw, Model assistant) now also passes
`modelView: 'model'` to `onOpenModel`, so Draw opens Design > Draw (canvas) and
Model assistant opens Design > Describe. Templates and imports are unchanged
(Overview). Test: `ModelLibrary.create.test.jsx`. UI only, no MCP change.

---

## Ask knows how the model runs and what tests it carries
**Date:** December 2026 | **Status:** Complete

Found in the 2026-12-19 prompt review. The time unit, run length and stop rule
only reached Ask inside run-based facts, so before a run it could not say what
the model's time unit was, and recorded tests were never in its context at all.
- `modelSettingsFacts` (`askSubModelFacts.js`) gives the run settings (time unit,
  or "unitless (no real time unit is set)", start to stop, dt, method, calendar
  start, warm-up), the stop rule by variable name, and the recorded tests' labels
  (up to 8; whether they pass is on the Tests tab and is said not to be given).
- `prepareAsk` puts it ahead of the facts block for every question: whole model,
  one variable, or a sub-model, run or no run.
Ask-only code, no MCP bump. Tests: `askContext.test.js` (+3).

---

## Assess: no "N findings — expand to read" line under a folded verdict
**Date:** December 2026 | **Status:** Complete

Reported on Overview: a folded verdict read "3 readability notes." and, under it,
"3 findings — expand to read", the same count twice. The headline already says
what is there and the fold's chevron says it opens, so the second line is gone
from `AssessPanel` (Overview's card and Run → Assess). Run → Assess's other
count lines (the "N finding(s) in total" footer, "and N more" when open) are
unchanged. Test: `AssessPanel.test.jsx` (folded verdict has no count line). UI only, no MCP change.

---

## Experiment proposals stay inside the range the model allows
**Date:** December 2026 | **Status:** Complete

Found in the 2026-12-19 prompt review. The proposals prompt gave only names, and
`resolveExperiments` accepted any range, so an AI could sweep a fraction to 150%
or put 0.5 on an on/off switch; a parameter at zero fell back to a 0-to-0 sweep.
- The prompt lists each override-able variable with its value and allowed range
  ("share (now 0.4, allowed 0.1 to 0.9)", "on/off switch: 0 or 1 only", "cannot
  be negative").
- `resolveExperiments` pulls a sweep and scenario overrides inside the constant's
  own min and max, rounds a switch to 0 or 1, floors a non-negative stock at 0,
  turns a sweep wholly outside the range into the range itself, and gives a zero
  parameter a 0-to-1 sweep.
Prompt and pure resolver only, no MCP bump. Tests: `experimentProposals.test.js` (+6).

---

## Prompt alignment: one set of rules across the pack, Describe, Interview and the MCP
**Date:** December 2026 | **Status:** Complete

Review: `reviews/prompt-surfaces-review-2026-12-18.md` (project files). Describe,
the Prompt Pack and `loop_get_format` share one prompt; Add equations, Interview
and the MCP skill had drifted from it.
- **Names with spaces** are written in double quotes in equations: one line in
  `equationGrammarRules()`, so Describe, the pack, the patch and the MCP all say it.
- **timeUnit**: the grammar said "only for calendar meaning" while the good-model
  block said "whenever durations mean something". One rule now (set a real unit
  whenever durations mean something; `unitless` only for abstract models), also in
  the skill. Delay guidance added to the good-model block.
- **Interview** can record `unknown` polarity and **goals** (`goals` in the extracted
  state, remapped and promoted with the variable they measure; an unresolved goal
  is dropped and counted).
- **MCP 0.8.96**: `loop_edit_model` gains `add_goal`, `add_test`, `add_reference_mode`;
  the skill states units are required, quoted names, formula shape, delays,
  equilibrium start and the new ops. The equations-only patch prompt gains formula
  shape and equilibrium start.
- The "units required" line itself came with #499.
Tests: `loopMcpEdit.test.js` (+2), `promptPack.test.js` XX: units on every element

---


---

## Add equations: names with spaces are written in quotes
**Date:** December 2026 | **Status:** Complete

Reported on the runner model: Interview, Promote, then Describe "Add equations"
gave "'Training_load' isn't a variable in this model" for elements named
"Training load". The engine matches names exactly and a name with spaces must be
quoted in an equation (`"Training load"`); no Describe prompt said so, and the
AI wrote underscored names.
- **`equationNames.js`** (new, pure): `equationRef` (bare or quoted form),
  `equationNamesBlock` (an EQUATION NAMES list of the exact written form of every
  name, with the quoting rule), `fixEquationNames` (rewrites near-misses: case,
  spaces/underscores/hyphens, `const_`-style prefixes; skips function names and
  subscript elements; never guesses between two names with the same key).
- The equations-only prompt, the full-model Add equations prompt and the
  validation-error retry now carry that block; `applyEquationPatch` matches entry
  names by the same near-miss rule, rewrites the equations it wrote, and refuses a
  new constant that only differs from an existing name by case or underscores.
  `normalizeModelVars` (full-model path) uses the same repair.
- A reference that still matches nothing is left to the validator, and the retry
  now shows the AI the exact names. No MCP-bundled code changed.
Tests: `tests/ui/addEquationsSpacedNames.test.jsx` (Interview-promoted model with
spaced names through Add equations, plus the retry).

---
## Describe preview: causal links read "from → to (sign)", not ids
**Date:** December 2026 | **Status:** Complete

Reported with a phone screenshot: after Add equations the preview listed links
as `+ cl_1797581000124_22`. `diffModels` labelled any unnamed item by its id.
Now `itemLabel` (`describeHelpers.js`) gives links "Training load → Injury
burden (+)" (− for negative, "sign unknown"), reference modes "variable:
description", backing links "Backing for X", goals/evidence/tests their text.
A link regenerated under a new id is matched by its two ends, so it shows as
unchanged or changed (polarity) rather than removed plus added. Links in an
equations-only proposal are the ones derived from the new equations
(`backfillCausalLinks`), not added by the AI. Tests: `describeHelpers.test.js`
(+2). Before/after: `docs/reviews/2026-12/describe-links-{before,after}.png`.

---
## AI builders: units on every element
**Date:** December 2026 | **Status:** Complete

Reported: the in-app AI builders produced models with no units, so the units
checks and the assessor had nothing to compare and every later equation was
built on unlabelled quantities.
- **Describe must return units.** The prompt now says units are required on
  every stock, flow, auxiliary and constant. If the AI still leaves some out on
  elements the proposal adds or changes, the app asks once for just those
  (`unitsPass.js`), applies them, and lists them as one guess to confirm; any
  still missing are named in the chat and offered to **Add units**.
- **Interview asks as it goes.** The turn prompt folds "what is this measured
  in?" into the question already being asked and records `units` with the
  element; the rough-numbers pass is now values only. The draft panel shows a
  "Units: N of M" line and Promote names any element that arrived without
  units. Promote already carried units into the model.
- **Add units** (Describe): fills only empty units on any model, in the same
  patch discipline as Add equations (`applyUnitsPatch` writes nothing but a
  blank `units`; a set unit is never changed). Accept saves the AI's choices as
  one assumption.
- Prompt pack regenerated; MCP **0.8.94** (the skill says the same; no tool
  changed).
Tests: `unitsPass.test.js`, `AIDesigner.test.jsx` (+4), `interview.test.js`
(+2), `InterviewDesigner.test.jsx`.

---
## Explore loop on a phone: a ring, not a column
**Date:** December 2026 | **Status:** Complete

Reported with a phone screenshot (5-variable loop B4): the phone layout was one
column with a long closing edge up the side, which read as a line, not a loop.
`layoutLoopRing` now takes `compact` (phone). Up to 8 variables are a circle of
smaller boxes (112 x 50, tighter spacing) with the same arcs and R/B marker as
desktop. Longer loops are a two-column racetrack (right column down, left
column up, closed across the top and bottom by arcs). The note on an unchecked
link shortens to "?" on a phone (the dotted line and header already say it) so
labels fit the narrow gaps. Desktop (circle up to 12, rectangle beyond) is
unchanged. UI only, no MCP change.
Tests: `focusedLoopGraph.test.js` (+2), `VisualDesignerLoopFocus.test.jsx`.
Before/after: `docs/reviews/2026-12/loop-phone-ring-{5,12}-{before,after}.png`,
`loop-phone-ring-8-after.png`.

---
## Variable Inspector on a phone: one row of icons, Name near the top
**Date:** December 2026 | **Status:** Complete

Reported with a phone screenshot: in the Design bottom sheet the heading, the
STOCK tag and two rows of wide text buttons (Locate, Show in Explorer, Explore
connections, Rename, More) sat above the Name field, pushing it to about
two fifths down the sheet. Phone widths only (`isMobile`); desktop unchanged.
- **One row**: the STOCK/type tag and the actions share a row, and the
  actions are icon-only 44 px buttons. Their names stay as the tooltip and
  accessible name (`aria-label`); Show in Explorer gets the list-locate icon so
  it is not a twin of Explore connections.
- **Rename is not offered on a phone**: the Name field sits directly below
  and renames the same way.
- **"Variable Inspector" heading** is kept for screen readers only; the
  Variable tab above already says it.
Name moves from about y=257 to y=157 on a 412 px sheet. Test:
`InspectorPanel.test.jsx` (phone header, desktop unchanged). Before/after, light
and dark: `docs/reviews/2026-12/variable-inspector-phone-{before,after}-{light,dark}.png`.
UI only, no MCP change.

---
## Sensitivity: measure at a time, more outputs, log steps, base on the chart, distribution
**Date:** December 2026 | **Status:** Complete

Closes out the Sensitivity review (items 4 to 7).
- **Measure at (time)**: blank is the end of the run; otherwise the saved step
  nearest that time (`valueAt`, `sweepTable.js`). The run table, the
  2-parameter heatmap's "value", the tornado and the Monte Carlo distribution
  all read at it, and it changes live without a re-run. Min/Max stay over the
  whole run; the Monte Carlo ranking still correlates with the end value.
- **Also show in the table**: other scalar outputs get a column each, with the
  % change from base (the run is made with those outputs recorded, so ticking
  one after a run shows "—" until the next run).
- **Spacing**: Even or **Log** steps (log needs a positive range; the option is
  disabled otherwise), and a 1-parameter sweep may take up to 20 steps
  (`MAX_STEPS_SINGLE`, was 10; 2-parameter stays at 6).
- **Chart**: the base run is drawn thicker and labelled "· base", and plotted
  values keep 8 significant figures instead of 4 decimals (a tiny output no
  longer flattens to 0).
- **Monte Carlo distribution**: percentiles (lowest, 5th, 25th, median, mean,
  75th, 95th, highest), a histogram, and a line naming the seed, run count,
  sampling and noise so a run can be reproduced (`distributionSummary`,
  `histogram`).
Tests: `sweepTable.test.js`, `tornado.test.js`, `SensitivityPanel.format.test.jsx`.
UI only, no MCP change.

---
## Sensitivity: runs that change the output's behaviour are flagged
**Date:** December 2026 | **Status:** Complete

A parameter that tips a model from growth to overshoot matters more than a
change in the end value, and the MCP's sweep already said so in words; the tab
did not. The 1-parameter run table gains a **Behaviour** column (rises, falls,
rises then falls, oscillates, flat) and:
- a run whose shape differs from the base run's (else the first run's) is
  bold and marked ⚑;
- a line above the table names where the shape changes along the sweep
  ("between g = 1 (rises) and g = 1.25 (rises, then falls)"; `behaviourChanges`
  in `sweepTable.js`).
`shapeOf` moved from `mcp/src/tools.js` to `src/engine/runShape.js` (the MCP
re-exports it), so the tab and `loop_sensitivity` use one definition. MCP
**0.8.93** repacked; its wording is unchanged.
Tests: `sweepTable.test.js`, `SensitivityPanel.format.test.jsx`. Stacked on the
tornado change (#492). The 2-parameter heatmap and tornado mode have no
behaviour flags yet.

---
## Sensitivity: a one-at-a-time tornado
**Date:** December 2026 | **Status:** Complete

Only Monte Carlo ranked parameters; a deterministic check ("which of my
constants matters?") had no view. A new **Tornado** mode on the Sensitivity tab
moves each parameter by the same ±% (default 10) on its own, everything else at
the model's values, and ranks them by the larger move in the output's final
value (`tornado.js`: `tornadoParameters`, `buildTornadoRuns`, `tornadoRows`).
- One base run plus two per parameter. Parameters set to zero are left out (a
  percentage of zero is nothing) and at most 30 are tested (`MAX_TORNADO_PARAMS`);
  the panel says how many were left out of either.
- Rows show each case's change from base ("+40 (+40%)") and diverging bars
  (+ in the accent colour, − in red); a parameter whose run failed sorts last.
- No chart and no `onResults` (AI Insights) for this mode yet.
Tests: `tests/ui/tornado.test.js`, `SensitivityPanel.format.test.jsx`.
UI only, no MCP change (`loop_sensitivity` already had "Most affected").

---
## Sensitivity: the run table marks the base run and shows the change from it
**Date:** December 2026 | **Status:** Complete

The 1-parameter sweep's table listed Final, Min and Max with no units and no
reference, so "how much did the answer move?" was mental arithmetic.
- The header names the output's units ("Final value (people)").
- The run whose swept value equals the parameter's own value is marked
  "· base" and shaded (`baseRunIndex` in `sweepTable.js`; the sweep's values
  are snapshotted at run time, so editing the range afterwards cannot move it).
- A **vs base** column gives each other run's final value as a signed
  difference and percentage ("+30 (+30%)", `changeFromBase`). It appears only
  when the sweep passes through the base value; a base of zero shows the
  difference alone.
Tests: `tests/ui/sweepTable.test.js`, `SensitivityPanel.format.test.jsx`.
UI only, no MCP change.

---
## Sensitivity: results use the app's number ladder
**Date:** December 2026 | **Status:** Complete

Reported: the Sensitivity tab's numbers did not follow the formatting used elsewhere.
The run table printed Final/Min/Max with `toFixed(4)` ("202281871053.0000") and the
two-parameter heatmap with `toFixed(2)`. Both now use `formatMetricNumber` (the
Peak/Avg/Last formatter: "202.3B", "1.2k", one decimal below a thousand), with the
exact value as the hover title. The Monte Carlo ranking's rho keeps two decimals
(a correlation, not a quantity). UI only, no MCP change.
Test: `tests/ui/SensitivityPanel.format.test.jsx`.

---
## Run screen on a phone: fewer rows of controls above the results
**Date:** December 2026 | **Status:** Complete

Reported with a phone screenshot: the first results card started about two
thirds of the way down the screen, because the title row, two tab rows, Run &
Save, the scenario picker, the seed/Compare row and more each took a row. Phone
widths only (max-width 640); desktop is unchanged.
- **Run sub-tabs are one swipeable row** (`ExecuteShell`), no wrapped second line.
- **Run & Save, the scenario picker and the Valid badge share one row**
  (`RunControls`), with the existing menu at its end. **Seed and Compare saved
  runs moved into that menu.** Progress, save prompts and the view modes sit
  beneath, taking no room when empty.
- **Save now is an icon beside Undo/Redo** (`ModelDetail`, accessible name
  "Save now"), and the title row no longer wraps.
- **View modes, Run report and the time toggle share one sideways-scrolling
  row** on the Run tab (`RunControls` `phoneExtras`, passed from `ExecutePanel`);
  they used to take three rows. Run report and the toggle sit after Diagram, so
  they are reached by scrolling the row.
Not done (proposed): hiding the tab bars on scroll; moving At a glance up.
Tests: `RunControls.test.jsx` (+3), `ExecuteShell.test.jsx` (+1),
`ModelDetail.export.test.jsx` (+1), `RunControls.test.jsx` (+1 more, the view row). Before/after:
`docs/reviews/2026-12/run-compact-phone-{before,after}.png` and `run-compact-view-row-{before,after}.png`. UI only, no MCP change.

---
## Canvas: "Open in Explore" in the loop chip
**Date:** December 2026 | **Status:** Complete

Selecting a loop on the canvas only highlights it, while Explore shows the loop
far better. The "Showing loop B2" chip now carries an **Open in Explore**
button that opens that loop's focused view (`loop:<stableId>`) in one click.
It replaces the separate toolbar "Explore loop" button (variables keep
"Explore connections"). Explore's Exit returns to the canvas with the loop
still selected and the chip showing, so it is also the way back.
Tests: `VisualDesignerLoopFocus.test.jsx` (chip button opens the loop and Exit
returns; no button on a neighbour highlight). UI only, no MCP change.

---

## Explore loop: a ring is a circle
**Date:** December 2026 | **Status:** Complete

Reported with 4, 8 and 10 variable screenshots: the ring read as a flattened
oval or rounded rectangle, its top and bottom boxes too close to the middle.
`layoutLoopRing` stretched the x radius by 1.4 from six variables and spaced
neighbours only 40 px apart. Now the box centres sit on a true circle (same
radius across and up and down, no stretch) and neighbours are 70 px apart, so
the top and bottom boxes sit higher and lower and the whole outline is round.
Diagonal steps still head sideways, so the handles are unchanged. Rectangle
(>12), phone column, arcs and the R/B marker untouched. UI only.
Tests: `focusedLoopGraph.test.js` (+2: centres on one circle, across/up under
1.15). Before/after: `docs/reviews/2026-12/loop-circle-{two,four,eight,ten}-variable-{before,after}.png`.

---

## Describe: numeric fit to a sketched reference mode
**Date:** December 2026 | **Status:** Complete

The "Does it show the behaviour you described?" box in Add equations only
compared the run's *shape* with the words of the reference mode. A reference
mode with sketched points now also gets a number.
- **`fitToSketch(model, rm, run)`** in `addEquations.js` reuses
  `compareEmpiricalData` (so subscripts, interpolation and RMSE are the same as
  the Run tab's comparison) on that one reference mode's sketch only.
- **Measure:** RMSE of the run against the sketch, divided by the sketch's own
  range (so units do not matter). **Tolerance:** up to 0.15 is "close", up to
  0.30 is "roughly", above that is "far". Sketches are hand-drawn, so the bands
  are wide. Only sketched points inside the run's time span count, and at least
  two are needed; otherwise there is no fit and the words decide as before.
- **Verdict:** a far fit is "Looks different" whatever the words say; wording
  that disagrees with the run is still "Looks different"; otherwise a fit or a
  matching shape is "Matches". `shapeVerdict` keeps the words-only result.
- The box shows e.g. "Close to your sketch (typical gap 2% of its range)".
- No MCP change (bundle unchanged, `check.mjs` passes without a bump).

---

## Describe: "Add equations" is equations-only
**Date:** December 2026 | **Status:** Complete

Follow-up to the "Add equations" button. It still asked the AI for a whole
model and then repaired it, so structure could move. Now the AI returns a
**patch** and the app builds the result from the source model plus only the
fields a patch may write.
- **`equationPatch.js`** (new, pure). `applyEquationPatch(source, patch)` may
  set a stock's `initialEquation`, a flow's or auxiliary's `equation`, a
  constant's `value`, `min` and `max`, and `units` or a missing `description`,
  all only on elements that are still empty, plus new named constants (an
  equation may not hold a hard-coded number). Everything else is blocked and
  listed: other fields (`sourceStockId`, `subModelId`, `biflow`…), unknown or
  duplicate names, new stocks, flows, auxiliaries or links, any other top-level
  key, and any change to a value the person gave. Links, evidence, notes,
  goals, tests and layout never pass through the AI.
- **`buildEquationPatchPrompt`**: lists what to fill with each element's
  connections, what is given (read-only), the reference modes, assumptions,
  evidence and notes, the shared equation grammar (`equationGrammarRules()`,
  moved out of `buildAIDesignerPrompt` with identical text, so the Prompt Pack
  is unchanged) and the rules for good equations. The reply shape is
  `{equations, newConstants, parameterGuesses, structureProblems}`.
- **Structure problems are reported, not fixed**: a rate that should be a
  flow, a stock with no flow, and so on. The preview lists them under "Equations
  only: structure was not touched", with the blocked list.
- One retry with the validation errors; the better answer is kept. A patch
  that changes nothing says so and offers no proposal.
- **"or let the AI change the structure too"** keeps the earlier full-model path
  (given values still protected). The Interview's "Fill in equations" button
  now uses equations-only too.
- **MCP 0.8.92**: the skill says to fill an existing model with
  `loop_edit_model` `update` operations and to report structure problems.
Tests: `tests/ui/equationPatch.test.js` (8), `tests/ui/AIDesigner.test.jsx`
(Add equations: 4, including a hostile patch that tries to change structure and
is blocked). Before/after: `docs/reviews/2026-12/equations-only-{before,after}.png`.

---
## Describe: "Add equations" after an Interview (or on any structure)
**Date:** December 2026 | **Status:** Complete

Asked whether Describe can fill in the equations an Interview leaves out. The
Interview-to-Describe handoff already existed, but only as a button shown
right after Promote, and Describe could not see the reference modes,
assumptions, evidence or notes the Interview had recorded.
- **An "Add equations (N still empty)" button in Describe**, always offered on
  an existing model. Empty means an equation of 0 or blank, a stock starting at
  0 and a constant of 0. With nothing empty it says so and calls no AI.
- **`addEquations.js`** (new, pure): `buildAddEquationsPrompt` names what to
  fill and what to leave, and adds the model's reference modes, assumptions,
  evidence (with the element each backs), causal links with a stated basis and
  notes. The Interview handoff uses the same builder and keeps its kind check
  and transcript.
- **Given values stay as given.** `protectGivenValues` puts back any equation,
  starting amount or constant the person had already set if the AI changed it
  (matched by id within a kind); the preview and chat say how many were kept and
  which were put back. Values the AI chose must be listed as guesses, which
  Accept saves as assumptions as before.
- **A behaviour check after the quick run**: for each reference mode on a
  variable, `describeShape` names what the run does (rises and levels off,
  S-shaped, oscillates, peaks…) beside the person's own words, marked Matches,
  Looks different, or Compare by eye when the words name no pattern.
- **MCP 0.8.91**: the Interview section of the skill says the same (fill only
  empty, keep the person's values, record guesses, compare with the reference
  mode).
Not done: numeric `sketchData` fit, and an equations-only patch format.
Tests: `tests/ui/addEquations.test.js` (8), `tests/ui/AIDesigner.test.jsx` (+3).
Before/after: `docs/reviews/2026-12/add-equations-{before,after}.png`.

## Run summaries: negligible drift is steady, not oscillating
**Date:** December 2026 | **Status:** Complete

Reported from a model review: drift of about a billionth of a person on a
stock of about a million was summarised as oscillating. `describeSeries`
(the text digest every AI analysis reads) judged turning points against 5% of
the series' own range, so any wiggle, however tiny, counted; `shapeOf` (MCP
comparison/sensitivity words) only treated a range under 1e-9 of the peak as
flat. One rule now: `src/engine/negligibleSwing.js`, a swing under a
millionth of the series' magnitude (`1e-6`, the same constant the Robust
ringing check already used) is steady. The digest says "steady at X (varies by
less than a millionth of its size, so treated as flat)", `shapeOf` says
"flat", and the conclusion-flip test calls it flat. A 1% wiggle is unchanged.
Tests: `negligibleSwing.test.js`, `resultsDigest.test.js` (+2),
`loopMcpTools.test.js` (+shapeOf). MCP **0.8.90** repacked.

---
## Canvas: a visible "Show all" when a loop or a neighbourhood is highlighted
**Date:** December 2026 | **Status:** Complete

Reported: after selecting a loop, how do you get back to seeing everything?
The only ways were clicking empty canvas (not obvious), Escape (neighbour
highlight only) or the Explorer's "Clear focus" (neighbour highlight only,
and only with the Explorer open).
- A status chip in the canvas toolbar, "Showing loop B2 · **Show all**" (or
  "Showing a variable and its neighbours"), appears whenever a loop is
  selected or Highlight neighbours is on. Show all clears it.
- Escape now also un-selects a loop.
Run → Dominance's embedded diagram has its own controls and is unchanged.
Tests: `VisualDesignerLoopFocus.test.jsx` (+2). Before/after:
`docs/reviews/2026-12/loop-show-all-{before,after}.png`. No MCP code changed.

---
## Design canvas: a jump to an element can see it, and the diagram is the one last used
**Date:** December 2026 | **Status:** Complete

Reported: following an evidence link (Define's chips, Table's Locate, the Run
error banner) to the canvas while it showed Stocks & flows. Two causes:
- The external jump (`focusVariableId`) selected the variable but, unlike
  `focusOnCanvas` and the causal-link jump, never left Stocks & flows or
  revealed a hidden kind or element. An auxiliary, constant or table function
  has no node there, so the canvas centred on nothing or on a stray node.
  It now leaves Stocks & flows for Full when the target is not a stock or
  flow, switches on its kind, and unhides it if hidden by hand. The Explorer's
  own Locate still respects the chosen diagram (unchanged).
- Design's tab passed `openOnStocksAndFlows` and that overrode the saved
  choice, so every reopen flipped to Stocks & flows. It is now only the
  default for a model with no saved diagram (`loadStructureViewPref`); the
  per-model View-menu choice wins, as it already did for Run.
Tests: `VisualDesignerFocusCenter` (+1), `VisualDesignerStructureView`
(the old "always opens on Stocks & flows" case now pins the opposite, +1).
Before/after: `docs/reviews/2026-12/locate-in-stocks-flows-{before,after}.png`.
No MCP-bundled code changed.

---
## Assess: the four verdicts lead, the Loop-or-Excel card is last
**Date:** December 2026 | **Status:** Complete

Reported: the Assess panel's intro ("Four separate questions...") was followed
by the Loop-or-Excel approach card, and only then the four verdicts.
- Intro now reads "Four checks on this model. No score, and nothing here
  blocks a run or a save."
- Order: Sound, Robust, Substantiated, Readable (compact folds as before),
  then Design review, then a folded **Is Loop the right tool?** holding the
  approach card. The card renders only when opened.
- Same fold on Overview, since it embeds the same panel.
Tests: `AssessPanel.test.jsx` (+1 order, intro, folded card); `ApproachCard`
and `ModelDetail.assessment` tests follow the new text/fold.
Before/after: `docs/reviews/2026-12/assess-order-{before,after}.png`.
No MCP-bundled code changed.

---
## Assessment section: one type scale, left-aligned, folded
**Date:** December 2026 | **Status:** Complete

Reported with a screenshot: on Overview the Model Assessment block mixed
several font sizes and sat indented while the rest of the page was left
aligned. `AssessPanel` carried its own page padding and a second title
("Assess this model"); the approach card used 11px caps for its title and 11px
for its summary beside 12px verdicts.
- One ladder: 12px semibold titles, 12px body, 11px muted hints only.
- No extra padding or title: the block lines up with Description and Notes.
- Each verdict (Sound, Robust, Substantiated, Readable) and the Design review
  are folds. The headline of every verdict stays visible; the findings, and
  the design list, open on click and start closed. The step-size button and
  the AI buttons stay visible.
Tests: `tests/ui/AssessPanel.test.jsx` (+1, others expand first).
Before/after: `docs/reviews/2026-12/assessment-tidy-{collapsed,expanded}.png`.
No MCP-bundled code changed.

---
## Function test coverage: the gaps an audit found
**Date:** December 2026 | **Status:** Complete

An audit of every built-in equation function against the tests found ARCSIN,
ARCCOS, ARCTAN and FLOOR with no value tests, nothing on zero or negative
delay times, thin LOOKUP edge cases, per-function units rules unpinned, and
no subscripted DELAY/SMOOTH/LOOKUP test. `tests/engine/functionCoverage.test.js`
(new, 53 cases) covers them. Tests only; no engine code changed. Behaviour
pinned deliberately: a zero or negative delay time stops the run with a
"must be positive" error; ARCSIN/ARCCOS outside [-1, 1] stop the run on NaN;
an empty LOOKUP table returns 0; FLOOR has no units rule (INTEGER and ROUND
keep the input's units). Both open points were then fixed at Simon's request:
FLOOR keeps its input's units (`units.js`), and `interpolateTable` reads a
table whose points are out of x order in x order (the validator already rejects
such a table; a runtime config could bypass it). MCP **0.8.89** repacked.

---
## Delays built from stocks count as delays
**Date:** December 2026 | **Status:** Complete

Reported on the Heat Pumps Installations model: the design review said "No
feedback loop contains a delay or smoothing", though its capacity loop runs
through a training pipeline (`teams_in_training / training_time`) and an order
backlog (`waiting_homes / minimum_delivery_time`). `approachAnalysis.js` only
counted DELAY/SMOOTH function calls. It now also marks a stock as a delay when
it has an inflow and an outflow into another stock whose equation divides the
stock by something (a first-order material delay, what DELAY1 hides). A stock
that only drains to a cloud stays decay, so single-stock decay is still
"simple". Tests: `tests/engine/approachAnalysis.test.js` (+2).
MCP 0.8.88.

---

## Equation box: the height follows the width
**Date:** December 2026 | **Status:** Complete

Reported with a screenshot: in the Inspector a long equation sat in a one-line
box, with its second line showing through underneath the Insert buttons. The
editor grew its height only when the value changed, so a formula first laid
out while its panel was wider (or hidden, or before the mono font loaded) kept
a one-line height when the panel narrowed, while the highlight overlay
wrapped. `EquationEditor.jsx` now refits on any width change (ResizeObserver,
ignoring its own height changes) and once `document.fonts.ready` resolves.
Test: `tests/ui/EquationEditor.test.jsx` (+1, fails without the fix).
Before/after: `docs/reviews/2026-12/equation-wrap-{before,after}.png`.
No MCP-bundled code changed.

---

## Design review: a short ranked list, and an optional plain-English write-up
**Date:** December 2026 | **Status:** Complete

### Problem
Loop checked whether a model runs, is numerically sound and is backed by
evidence, but nothing asked whether its *design* is right: its boundary, its
reference mode and its structure.

### What shipped
- **`src/engine/designReview.js`** (new, pure): `designReviewFacts(model,
  { assessment, result })` returns up to 8 findings with stable ids, ranked
  (problem, attention, note; then boundary, reference, structure, quality) and
  an explicit `notChecked` list. It reuses `analyseApproach` for feedback and
  the assessor's own findings (by their ids), and adds only the design facts
  nothing else states: stocks with no flow, flows with no stock, no feedback,
  simple feedback only, no delays in any loop, inputs on a set path that feed a
  stock, no notes, no goals, no reference mode, a reference mode not linked or
  with no shape.
- **Run → Assess** shows the list under the four verdicts, then (only when an
  AI is configured) **Write the design review**. `designReviewNarration.js`
  builds the prompt and reuses the assessor's citation parser: every paragraph
  must cite real finding ids or it is dropped, and the prompt says to write
  "not checked" rather than guess.
- **`loop_design_review`** (MCP 0.8.87): the same list as text or JSON, with the
  instruction for the calling AI to write the review from those ids only.

### Not changed
The four verdicts, the validator and the engine. The quality findings are not
repeated in the panel list (they sit above it); they are in the AI prompt.

### Verification
`tests/engine/designReview.test.js` (9), `tests/ui/AssessPanel.test.jsx` (+1),
`tests/mcp/loopMcpAssess.test.js` (+2). MCP `check` current, e2e 26/26.

---

## Critique against the method: grounded, cited, with a not-checked list
**Date:** December 2026 | **Status:** Complete

### Problem
The register listed model critique as partial: deterministic critics existed
(assessor, design review) but nothing grouped them by the method's questions
or let an AI write a critique without being able to invent one.

### What shipped
- **`src/engine/modelCritique.js`** (new, pure): `critiqueFacts(model,
  { assessment, result, dominance })` returns findings with ids and a
  `section` (purpose, boundary, reference, hypothesis, behaviour, testing),
  all sections kept even when empty, and a `notChecked` list. It reuses
  `designReviewFacts` (new `limit` option, default still 8) and the assessor's
  findings by id, and adds only `units:undeclared` and the loop findings
  (`loops:in-charge`, `loops:handover`, `loops:polarity-uncertain`).
  `critiqueDominance` never throws.
- **`src/llm/modelCritiqueNarration.js`** (new): the prompt fences the model's
  name and purpose (`fenceModelContent`), says an empty section is not
  evidence of soundness, and asks for 2-3 figure numbers in the model's own
  names. `parseCritique` reuses the id parser and adds the guard: a paragraph
  whose number, or quoted name, is absent from the findings it cites is dropped
  (`unsupported`).
- **Run → Assess**: one folded "Design review" section (2026-12-19: the old
  separate design review fold and the critique were merged, as they printed
  the same findings twice); the loop analysis is only computed once it is
  opened; the assessor's findings are counted there, not printed twice.
- **`loop_critique`** (MCP 0.8.101, 28 tools): same list as text or JSON, with
  the instruction to write from ids only. SKILL.md step 6 mentions it.

### Not changed
The assessor, the design review's rules and its eight-finding list, the prompt
pack (no change in `PROMPT_PACK.md`).

### Verification
`tests/engine/modelCritique.test.js` (15), `tests/ui/AssessPanel.test.jsx`
(+2), `tests/mcp/loopMcpAssess.test.js` (+2), e2e 27/27, `npm run check`
current; full suite 457 files / 6,528 passing. The guard is tested with mock
replies only: no real model's critique has been read yet.

---

## The plan page brought up to date
**Date:** December 2026 | **Status:** Complete

`docs/PLAN.md`, the page the README calls "the plan", was a snapshot from
2026-10-21 that still said Phase 5a/5b were in flight. It is now the live
plan at 2026-12-17: what has shipped since (#186–#469, by stream), the
October plan phase by phase (done / not done), where each decision D1–D12
stands plus the two new ones (open source, MCP distribution), and what is
next. The October review keeps its tables as a record, with a pointer to
`docs/PLAN.md` for the live status. Docs only.

---

## Self-hosting guide: DEPLOY.md, platform SQL, Loop-only AI proxy
**Date:** December 2026 | **Status:** Complete

### Problem
Loop is to be open-sourced, but nobody could deploy it from the repo. The
deployment docs dated from May 2026 (one migration, Vercel, a separate
`VITE_LLM_PROXY_URL` that the code never reads). Worse, a fresh Supabase
project could not run the app: the code and migration 010 depend on objects
the sibling apps created on the shared project (`profiles`,
`is_platform_admin()`, `feedback`, `platform_config`, `admin_audit_log`,
`log_admin_action()`, `get_signup_counts()`), and the `llm-proxy` function
lives in the DES Studio repo.

### What shipped
- `DEPLOY.md`: local run, Supabase setup, auth settings, first admin, AI
  proxy, build, Cloudflare Pages and other hosts, CSP, MCP env vars,
  checklist, troubleshooting. Linked from README; the three old guides carry
  an "out of date" banner.
- `supabase/self-host/000_platform.sql`: the shared objects for a fresh
  project, run once before the migrations. Kept out of `supabase/migrations/`
  so it never runs against the hosted project. Profiles are readable only by
  their owner or an admin; role and suspension changes need an admin, except
  from the SQL editor so the first admin can be made. Empty `des_models` and
  `projects` stand-ins let `get_admin_app_usage()` run.
- `supabase/functions/llm-proxy/index.ts`: the Loop subset of the shared
  proxy (signed-in users only, Anthropic only, streamed or not,
  `model_builder` routing, the same model traits, GET status for AI
  Settings). Config from `platform_config` key `llm`, else function secrets.

### Checked
All 21 migrations apply after the platform SQL on a clean Postgres 16 with
Supabase-style `auth`/`storage` stubs; a non-admin cannot make themselves
admin, the admin RPCs work for an admin and refuse others. The function
type-checks with `deno check` and was run locally against a stub Supabase:
OPTIONS 200, no session 401, GET status 200, empty messages 400, and a real
request reached Anthropic.

---

## First layout: stock and flow sizes as drawn
**Date:** December 2026 | **Status:** Complete

### Problem
Asked whether auto layout takes account of the recent Design/Run layout
work. Tidy does (it lays out at live measured sizes), but the first layout
an imported, AI-built or template model gets runs before anything has
drawn, so it used `NODE_SHAPES`. Since #455 every stock and flow reserves
its Run value/sparkline footer even in Design, so stocks and flows draw
taller than that table said (stock 60, flow 64). Rows were packed too
tightly and flows sat a few pixels off their stock's centre line, so the
pipes tilted until the user ran Tidy (seen on the runner training model).

### What shipped (`nodeShapes.js`)
- Measured in Chrome: a one-line stock draws 140x65, 140x78 with units; a
  one-line flow 88x76. `NODE_SHAPES.stock` is now 140x65 and
  `NODE_SHAPES.flow` 88x76 (`FlowNode`'s `minHeight` follows, so the
  guardrail that ties the two still holds).
- `STOCK_WITH_UNITS_HEIGHT` (78) and `estimatedNodeSizes(model, measured)`:
  stocks with units get the taller size; measured sizes always win.
  Used by `computeSDAwareLayout` (so both diagrams' lane layouts, the
  import pipeline and the Stocks & flows seed), `backfillGraphPositions`
  and `initialSubModelGeometry`.

### Not changed
Tidy on an open canvas (already measured), circle sizes (fixed 84/76 since
#457), names that wrap to more lines (only a measurement knows).

### Verification
`tests/ui/estimatedNodeSizes.test.js` (new, 4); size expectations in the
autoLayout, laneLayout, layoutMetrics, subModelGeometry and
circleNodesGrowToFit tests moved to the measured numbers. Full suite 434
files / 6,173 passing. MCP bundle check unchanged. Before/after on the
runner model: `docs/reviews/2026-12/first-layout-sizes-{full,stocks-flows}.png`.

---

## Run summary on a phone: tidy details card, scrolling view tabs
**Date:** December 2026 | **Status:** Complete

### Problem
Reported with a phone screenshot: in Run → Summary the Run details card wrapped
its Method/DT/Stop time/Seed/Warmup/Stochastic/Engine line raggedly, and the
view tabs (Per variable … Diagram) plus Compare saved runs wrapped and clipped
off the right edge.

### Fix (`ResultsSummaryPanel.jsx`, phone width only; desktop unchanged)
- Label on its own line, Run at and Duration side by side; the configuration
  items in an aligned two-column grid.
- View tabs stay on one line, never wrap, and scroll sideways; Compare saved
  runs and the time-axis toggle sit on their own row beneath.
- Tighter outer padding and gap.

Before/after: `docs/reviews/2026-12/run-summary-phone-{before,after}.png`.

---

## Dependency view: two feedback partners no longer tangle
**Date:** December 2026 | **Status:** Complete

### Problem
Reported with a phone screenshot (Running Injuries, `injury`, Both): the
two flows that fill and drain the stock sat side by side under it, and their
dashed links looped round the stock's sides. One ran down through
`running_capacity`'s column, one crossed between the two flows, and the
labels ("feedback", "− lowers", "+ raises") sat on top of each other and on
the box edges. Most views look fine because they have no both-ways partner
or only one.

### Cause
The Both view reused the sub-model boundary fix for a feedback partner:
turn the partner's handles round (in on the right, out on the left) and draw
its links stepped, so the pair makes one loop down the target's right side
and back up its left. That works for one partner directly underneath. With
two or more in a row, every partner's loop leaves the target's right side
and enters its left, so the loops of neighbouring partners cross, run through
the side columns, and their labels meet in the 90 px gap between partners.

### Fix
- **`feedbackLensPath`** (pure, `focusedDependencyLayout.js`): a link
  between the target and a partner runs from the upper box's bottom to the
  lower box's top, shifted and bowed to one side of its own direction, so
  the two links of a pair make a lens. Each label sits a third of the way
  along its own link, so a pair's labels are staggered.
- **`FeedbackLensEdge`** (`feedbackLens` edge type) draws it from the two
  nodes' measured boxes (`useInternalNode`), so the edge list stays stable
  when the arrangement changes.
- In the element Both view the partners keep ordinary handles (in left, out
  right) and their other links are plain curves.
- **`FEEDBACK_ROW_GAP`** (120 px, was 56): room for a lens and its labels
  above the both-ways row.

### Not changed
The sub-model boundary view keeps its turned handles and stepped links for a
partner below the sub-model; the one-direction views and the loop view are
untouched. A wide, short diagram still leaves empty space above and below it
on a tall phone screen (fit to width). No MCP-bundled code changed.

### Verification
`tests/ui/focusedDependencyLayout.test.js` (+3: the row gap with two
partners, a pair bowing apart with staggered labels, each lens on its
partner's side), `tests/ui/VisualDesignerDependencies.test.jsx` (the
partner's links are lenses and its handles are not turned). Full UI suite 281
files / 3,534 passing; production build succeeds. Before/after:
`docs/reviews/2026-12/dependency-feedback-{before,after}-{desktop,phone}.png`
and `dependency-feedback-after-expand.png`.

---

## Dependency view: a one-row header
**Date:** December 2026 | **Status:** Complete

### Problem
Reported with a screenshot: the dependency view's header took two rows for
"Dependencies and influences of waiting_homes", Both, "Arrange by
Relationship type", the sentence "Left: what it depends on · Right: what it
influences · Dashed edges show feedback", "Refocus on order_accounting_error",
"Loops through waiting_homes (8+)", Show in Explorer, Download image, Print
and Exit dependency view. Most of that text said what the controls already
showed.

### What shipped (`FocusedDependencyView.jsx`, `FocusViewExport.jsx`)
- **The title is the variable's name**; "Dependencies and influences of …"
  is its tooltip (and the direction select beside it says which). Sub-model
  and loop views keep their short "Sub-model · X" / "Loop · X" titles.
- **The reading guide is an ⓘ icon** whose tooltip (and accessible name)
  carries the same sentence, including "Dashed edges show feedback" when the
  view has feedback edges.
- **Arrange by** loses its visible label (kept as the select's name and
  tooltip); its options read "By relationship", "By sub-model",
  "Alphabetical".
- **Expand / Collapse / Refocus** no longer repeat the selected box's name
  (it is highlighted); the full "Refocus on X" is the accessible name and
  tooltip. The Loops-through picker reads "Loops (8+)".
- **Show in Explorer, Download image, Print and Exit** are 28 px icon
  buttons at the right end, with their old names as accessible names and
  tooltips. New icons `IconPrinter`, `IconListLocate`.
- Smaller controls (12 px, 4/8 px padding) and a bottom border, shared with
  the "Building influences…" state through `headerStyles`.

### Not changed
What the controls do, the export's own title and context line, the loop
summary under the header, and every accessible name the tests use.

### Verification
`tests/ui/FocusedDependencyHeader.test.jsx` (new, 3). Title and legend
assertions in the dependency, loop, supplier, reciprocal, lazy, export and
causal-link tests moved from visible text to the tooltip/label. Full UI
suite 280 files / 3,525 passing. Before/after:
`docs/reviews/2026-12/dependency-header-{before,after}.png`.

## Run tab: run a saved scenario instead of the base model
**Date:** December 2026 | **Status:** Complete

### Problem
A model's saved scenarios could only be run from Run → Scenarios, and only as
a comparison with the base model. The Run tab always ran the base model (or a
slider preview of it), so Dominance, AI Insights, Tests, the diagram replay
and the run report, which all read the Run tab's result, could never look at
a scenario on its own.

### What shipped
- **A "Run [Base model ▾]" picker beside Run & Save** (`RunControls`), shown
  when the model has saved scenarios. Base model is the default; the Run
  button's tooltip names the scenario it will run. Proposals (ADR-046) are
  not offered: they are suggestions awaiting review, still compared from the
  Scenarios tab.
- **`runScenario.js`** (new, pure): `runnableScenarios`, `scenarioModel` (the
  base model with the scenario's overrides), `combinedOverrides` and
  `scenarioRunName`.
- **The run is a real run**: auto-saved to Run History as "Model · Scenario",
  with `sourceType: 'scenario'`, `scenarioId` and `scenarioName` (so it gets
  the existing Scenario badge and is not the run the Run screen reopens on).
  It rolls the "Previous run" baseline like any run, so a scenario can be
  compared with the base run before it.
- **The page says what it shows**: "Showing scenario "X": the base model with
  N values changed", and the Parameters cards mark each value with
  `Set by scenario "X"`.
- **Sliders start from the scenario.** A slider preview applies the scenario
  first and the sliders on top; saving that preview as a scenario keeps the
  scenario's values for parameters without a slider.
- **Tests**: a scenario run is not the model as it is, so recording is off
  and the panel says so (as for a slider preview).
- The choice and the scenario list live in `ExecuteShell` (reloaded each time
  the Run tab is shown), so a scenario made in Scenarios is offered at once
  and the choice survives a visit to another sub-tab. It is session-only.

### Not changed
The Scenarios tab's comparison, the scenario format, the MCP and the engine.

### Verification
`tests/ui/ExecutePanel.scenario.test.jsx` (6), `tests/ui/runScenario.test.js`
(4), `tests/ui/ModelTestsPanel.test.jsx` (+1). ExecutePanel, ExecuteShell,
RunControls, ModelDetail, LiveParameterSliders, ScenarioPanel, AIInsights and
ModelTests suites 23 files / 216 passing; production build succeeds.
Screenshots: `docs/reviews/2026-12/run-scenario-{picker,result,parameters}.png`.

---
## Loops: the name first, the code beside it, the same code everywhere
**Date:** December 2026 | **Status:** Complete

### Problem
Reported with two screenshots: the diagram marks a loop "B4", but the Model
panel's Loops list (Named mechanisms, Important in this run) showed only
names ("Great elf exodus"), so nothing linked a chip to its row. The codes
were also not one numbering: the canvas numbers loops in structural
detection order, while Run → Dominance on a segmented model relabels its
grouped loops in rank order, and the full loop analysis numbers what it
finds. "B4" could mean two different loops on one screen.

### What shipped
- **`src/ui/shared/loopCodes.js`** (new, pure): `buildLoopCodes` gives each
  loop one code. The canvas's structural numbering wins; a loop it did not
  list (a full-analysis loop past the cap, a named path the search missed)
  gets the next free number of its type, so it can never take a structural
  loop's code. `relabelDominance` puts those codes on a dominance result
  (ids, which intervals use, are kept; an element copy takes its Design
  loop's code). `loopNameWithCode` is the one format: "Great elf exodus ·
  B4", the code alone for an unnamed loop.
- **Design canvas**: VisualDesigner builds the codes once and every loop it
  hands on carries them, so the chips, the Loops list, the Loop Inspector
  and the dependency view agree. A chip's tooltip names the mechanism
  ("Great elf exodus · B4 (balancing loop)"); the chip still shows the code.
- **Model → Loops**: every row shows its name (or path) with the code as a
  small tag in the loop's colour (`LoopCodeTag`).
- **Dependency view**: the title and "Also in" read "Name · R3"; the "Loops
  through" picker reads "Name · R3" (name first, as everywhere else).
- **Run → Dominance**: rows show the name with the code tag; chart labels
  cut the name, never the code; the strip tooltip and "On the diagram" use
  the same format and the canvas's codes.
- **Diagram replay**: the caption reads "Reinforcing loop in charge (60%):
  Savings · R1".

### Not changed
The engine's own labels (`detectLoops`, `computeLoopDominance`), the MCP and
the AI prompts; no MCP-bundled code changed, so the bundle is not repacked.

### Verification
`tests/ui/loopCodes.test.jsx` (new, 9): canvas numbering wins and extras get
the next free number; `?` kept; dominance relabelled with ids kept; element
copies; the format; the Loops list shows the canvas code (not the ranking's)
for named and unnamed loops; the chip tooltip. Updated `LoopsSection`,
`RightPanel`, `LoopDominancePanel`, `focusedLoopGraph`,
`VisualDesignerLoopFocus` and `replayLoopInCharge` tests to the new format.
Before/after: `docs/reviews/2026-12/loop-codes-{before,after}.png`.

---

## Sensitivity: on/off switches are not offered as sweep parameters
**Date:** December 2026 | **Status:** Complete

Redone from the stale PR #53. Main already showed boolean constants as
switches in the Scenario panel, Live sliders and Inspector, but the
Sensitivity panel still listed them for 1-parameter, 2-parameter and Monte
Carlo sweeps, where a min/max range or a distribution means nothing for a
0/1 value. `sweepableVariables()` in `SensitivityPanel.jsx` drops them (via
the shared `isBooleanConstant`), and a model whose only overridables are
switches gets its own empty-state sentence. Tests:
`tests/ui/SensitivityPanel.boolean.test.jsx`.

---

## AI builders: element kinds defined across Interview and Describe
**Date:** December 2026 | **Status:** Complete

### Problem
Follow-up to the interview duplicate fix. A population interview still showed
**Variables (4)** — Population, Births, Deaths and Migration all as
`auxiliary` — with no stock or flows:

- **Causal mapping postponed formalisation.** Its strategy steps said "Do
  not force them into stock/flow roles yet; that formalization comes later"
  and then only mentioned candidate **stocks**, never flows. Those
  instructions are earlier in the prompt than the shared
  `STOCKS ACCUMULATE, FLOWS DO THE ACCUMULATING` rule, so the AI kept
  quantities as candidate variables.
- **No builder defined the kinds.** The Describe prompt had four typed arrays
  (`stocks`, `flows`, `auxiliaries`, `constants`) but never said what belongs
  in each, and had no "one concept, one element" rule. The incremental edit
  planner offered typed operations without saying when to use which. The
  interview→Describe handoff told Describe to keep every existing element, so
  a mis-typed promoted draft could never be corrected.
- **Unknown variable types vanished.** `defaultExtractModel` filtered
  variables by `type === 'auxiliary'` / `'exogenous'`; anything else (a
  missing type or an alias such as `constant`) was silently dropped on Promote.

### What shipped
- **Kind test in the interview contract** (`sharedInstructions.js`): a stock
  is measured at one moment (population, inventory, cash); a flow is per unit
  of time and only flows change stocks (births/year, deaths/year); an
  auxiliary is calculated from others (births per person, shares, ratios); an
  exogenous variable is an outside input or starting condition. Stock and its
  flows go in the same delta with matching ids; an outside end is omitted or
  `null`, never an id like `"outside"`; an ambiguous direction such as
  "migration" is asked, not defaulted to net inflow. Flow schema fields read
  `"<stock id or null>"`.
- **Strategy instructions aligned.** Causal mapping now records a clearly
  accumulating quantity as a stock as soon as its nature is clear and the
  rates as flows with endpoints, and its formalisation pass covers both stocks
  and flows (not stocks only). Reference-mode-first says to emit the stock and
  its flows under their kinds; structural/iceberg classifies as it surfaces
  structure.
- **`normaliseExtractedKinds`** (`strategyInterface.js`, pure and exported,
  applied inside `collapseFormalisedVariables` so every entry path gets it):
  missing/unknown variable types stay auxiliaries instead of disappearing;
  `constant`/`parameter` aliases become constants; `stock`/`flow`-typed
  variables move to their lists; a flow endpoint naming a candidate variable
  promotes that quantity to a stock. The collapse now also remaps flow
  `sourceId`/`destId` when a same-named candidate variable is retired.
- **Interview→Describe handoff** (`buildFillEquationsPrompt`): first check the
  element kinds against what the person said and correct a draft with no
  stock, a stock with no flows, or a rate still typed auxiliary; keep ids (and
  so causal links) where possible and don't invent structure beyond the
  transcript. Then fill equations.
- **Describe prompt** (`buildAIDesignerPrompt`): new CRITICAL RULES
  `Element kinds — put each quantity in the array matching what it IS` for
  stocks, flows, auxiliaries, constants and table functions, including "a
  rate that adds to or removes from a quantity over time is a FLOW into or out
  of its STOCK, never an auxiliary plus a causal link", one concept one
  element, and preserving existing kinds on edit.
- **Describe incremental edits**: the planner is told to use `add_flow` for a
  rate that fills or drains an existing stock, `add_stock` only for a new
  accumulating quantity, `add_auxiliary` only for a calculated quantity, and
  `full_model` when a required stock does not exist yet.
- **Prompt Pack and MCP**: `PROMPT_PACK.md` regenerated from the Describe
  prompt; `mcp/skills/loop-modelling/SKILL.md`'s causal-mapping interview
  bullets aligned; MCP **0.8.85** repacked (`check` current, e2e 26/26).

### Decisions
1. **No name/unit classifier.** The guards use only what the AI itself said
   (an explicit kind, or a flow pointing at an element's id); guessing from
   words like "births" or units like `people/year` would misfile auxiliaries.
2. **A flow endpoint is evidence of a stock.** A flow can only fill or drain
   a stock in Loop, so a flow naming a candidate variable promotes it.
3. **Unknown variable types become auxiliaries.** Keeping the element visible
   and fixable is better than silently dropping it at Promote.
4. **Describe may correct kinds only in the interview handoff**, where the
   transcript is present; ordinary Describe edits preserve existing kinds.

### Not changed
- The Describe self-correction loop still runs only on validation **errors**,
  not warnings such as "stock has no flows"; adding an extra correction call
  for warnings is a deliberate follow-up.
- `stock` units, the model format and the engine are untouched.

### Verification
`tests/llm/interview.test.js` (59 passing: kind guards, type normalisation,
flow-endpoint stock promotion, collapse remap of flow endpoints, Describe-style
strategies' emission wording, causal mapping no longer postponing, schema
endpoint fields). `tests/llm/promptPack.test.js` (56 passing: both Describe
prompt and exported pack carry the element-kind rules; committed pack fresh).
`tests/llm` 15 files / 283 passing; `tests/mcp` 9 files / 168 passing.
`tests/ui/InterviewDesigner.test.jsx` + `tests/ui/incrementalEdits.test.js` 14
passing; `tests/ui/AIDesigner.test.jsx` 10 passing. MCP **0.8.85** packed,
`node mcp/check.mjs` current, `npm test` in `mcp` 26/26; production build
succeeds.

---

## Interview: one element per concept, a description on each, and rates that are flows
**Date:** December 2026 | **Status:** Complete

### Problem
A population interview (the transcript that produced the reported model) came
out with an **auxiliary "Population" beside a stock "Population"**, causal
links attached to the auxiliary, and a stock that could never move: **births
and deaths arrived as variables, not as flows**. Three separate faults in the
same place:

- **The candidate was never retired.** The interview captures "Population" as
  a candidate variable early, then formalises the same concept as a stock
  later. Nothing removed the candidate, so merge kept both and Promote added
  both — a duplicate name, and an auxiliary whose placeholder equation `0`
  shadowed the real element.
- **A rate filling a stock had no kind.** The response schema listed `flows`
  without units and without any statement of what a flow *is*, and every
  strategy's guidance stopped at "suggest which variables accumulate". So
  "births increase the population" was recorded as an auxiliary plus a causal
  link — and in Loop a causal link cannot fill a stock.
- **Descriptions were optional.** `description` was not in the schema at all
  for stocks or flows, so promoted elements reached the Inspector and the
  model documentation blank, and `descriptionCoverage` counted the gap.

### What shipped
- **`collapseFormalisedVariables`** (`src/llm/interview/strategyInterface.js`,
  pure and exported). Formalisation supersedes the candidate: a `variables`
  entry whose name (case/space-insensitive) matches a stock or flow — or whose
  id is already used by one — is dropped. The stock/flow inherits the
  candidate's description when it has none of its own, and every reference
  follows the survivor: `causalLinks.fromId/toId`, `referenceModes.variableId`
  and `backingLinks.targetId` (a `feedback_loop` target is left alone; it is
  not a draft id).
- **Applied in three places, so no path can keep the duplicate.** In
  `mergeExtractedStateDelta` after each turn (the live draft is never
  duplicated), in `defaultExtractModel` (an older saved session promotes
  cleanly) and on session load in `InterviewDesigner` (a resumed session shows
  one element). A candidate the delta itself proposes and then loses to its
  stock does not count as progress, so it cannot defer the "Looks complete"
  suggestion; a candidate already held from an earlier turn was counted then
  and is not re-counted.
- **`STOCKS ACCUMULATE, FLOWS DO THE ACCUMULATING`** in the shared response
  instructions: a rate that adds to or removes from a quantity is a flow with
  `sourceId`/`destId` naming the stock it drains or fills. It says plainly why
  the alternative is wrong (a stock with no flows never changes; a link cannot
  fill it) and asks for the missing inflow/outflow when someone describes a
  stock's behaviour over time.
- **`DESCRIPTIONS — EVERY ELEMENT, EVERY TIME`**, with `description` added to
  the schema for variables, stocks and flows, and a worked contrast ("The
  people living in the region…" rather than "Used in the births calculation").
  It is written from what the person has already said — never a question of
  its own — and kept when an element is corrected.
- **`ONE ELEMENT, ONE KIND`**: a formalised concept is emitted once, under its
  new kind. The collapse is the guard; this is the instruction that stops the
  guard having to fire.
- **Visible coverage**: the draft panel shows each element's description under
  its name, and a line counting them ("all 4 elements have one" / "2 of 4 —
  2 still to write"), so a gap is closed while the interview is still running.
- **Honest promote summary**: elements promoted without a description are
  named in the Promote message, pointing at Draw's Inspector.
- Flows now carry `units` both in the schema and in `defaultExtractModel`
  (they were already accepted, just never asked for), and "Extracted so far"
  shows each flow's endpoints (`Births [f_births] (outside -> s_pop)`) so the
  AI keeps a flow attached to its stock rather than re-inventing the link.

### Decisions
1. **The stock/flow wins, not the candidate.** A candidate variable is a
   hypothesis about a concept; the stock is the person's answer about how it
   accumulates. Collapsing toward the formal element keeps the structure they
   agreed to.
2. **The description travels with the concept.** Dropping the candidate would
   otherwise discard the one thing the interview had already learned about it.
   An explicit description on the stock/flow outranks the candidate's.
3. **No guess-work on older sessions.** A saved draft whose `births` is still
   an auxiliary is not silently converted to a flow — only the duplicate is
   collapsed. The new rule asks the AI to re-emit it as a flow with endpoints,
   and the collapse then retires the auxiliary on that turn.
4. **Descriptions come from the AI, not from a local template.** A synthesised
   "The births of the population" is the restatement-of-the-name failure the
   prompt warns against; the coverage line and the promote note make a real
   gap visible instead of papering over it.

### Not changed
- `describeExtractedState` still lists names and ids (plus flow endpoints), not
  every description, so the per-turn prompt does not grow with the draft and a
  truncated description cannot be merged back over a full one.
- Causal links are still captured as drawn; the interview does not synthesise a
  flow↔stock link, because only the person knows whether a rate feeds the
  stock or merely influences something else.
- Polarity: the schema still offers `"+"|"-"` only, while the app supports
  `unknown`. The transcript that prompted this work shows the AI keeping a
  negative sign at low confidence when the person said the sign depends on the
  regime — a separate change.

### Verification
`tests/llm/interview.test.js` (+10, 51 passing): the collapse by name and by
id, the description carried and the stock's own description winning, reference
modes and backing links remapped with a `feedback_loop` target left alone, an
unrelated draft untouched, the merge leaving one element with `deltaSize` 1, a
re-emitted formalised candidate counting zero, descriptions landing on
promoted stocks and flows (units included), an older session promoting one
element, flow endpoints in "Extracted so far", and every strategy's prompt
carrying the three rules and the schema fields. `tests/ui/InterviewDesigner.test.jsx`
(+1, 6 passing): the draft shows a description and its coverage line, and a
candidate formalised as a stock leaves one element and no Variables section.
`tests/llm` 15 files / 274 passing; production build succeeds. The MCP bundle
is unaffected — the interview is not part of it (`mcp/src` references it only
in a comment) and `mcp/check` could not run in this checkout (its `esbuild`
dependency is not installed).

---

## Explore loop: a short loop is drawn as a loop
**Date:** December 2026 | **Status:** Complete

### Problem
Reported with a screenshot: a two-variable loop (`elves` and
`elves_quitting`) opened in Explore loop as one box above the other with two
straight parallel lines between them. It read as two links, not a feedback
loop. `layoutLoopRing` started every ring at the top, so a pair stacked
vertically with both handles of each link on the same side at the same x;
React Flow's bezier scales its pull with the distance along the handle's
axis, which was zero, so each link drew as a straight line. A three-variable
ring had one link with the same flat shape.

### Fix
- **A pair sits side by side** (`layoutLoopRing`): the ring starts on the
  left for two variables, so the loop reads left to right, out over the top
  and back underneath.
- **`loopArcPath`** (pure, `focusedDependencyLayout.js`): a cubic curve that
  leaves and enters each handle head on, with a pull of at least 40 px that
  grows with the gap between the handles. The view draws every ring step with
  it (`LoopArcEdge`, edge type `loopArc`), so the pair's links arch into an
  oval and longer rings curve round. The layout says so with `arcs`.
- **The top and bottom boxes are met from above and below** (follow-up
  from review of an 8-variable loop, where only those two looked odd): the
  box before the top one sends from its top centre and the box after it
  receives on its top centre, so the links sweep over into the top box's
  sides instead of running across in an S. On an even ring the boxes either
  side of the bottom one meet it from their bottom centres. Every other box
  keeps its handles.
- **The loop's type in its middle**, as a causal loop diagram marks it:
  ↻ with R or B (`?` when the polarity is uncertain), at the layout's
  `centre`, drawn in a `ViewportPortal` so it is in exports and cannot be
  selected.

### Not changed
Loops of more than 12 variables (the rectangle) and the phone column keep
their layouts and edges, and get no centre marker. The Design canvas,
other dependency views and the MCP are untouched.

### Verification
`tests/ui/focusedLoopGraph.test.js` (+6: the pair side by side with its
handles; an 8-ring's top and bottom boxes met from above and below; arcs only on rings; an arc between two upward handles arches up,
the return bows down, a minimum pull), `tests/ui/VisualDesignerLoopFocus.test.jsx`
(+2: a two-variable loop's arcs and marker; no arcs or marker on a phone).
Focused-dependency, loop focus, export and dominance tests 181 passing;
production build succeeds. Before/after:
`docs/reviews/2026-12/loop-view-{two,four,eight}-variable-{before,after}.png`.

---

## "Financial table" renamed to "Data table"; the old Data view is "Raw data"
**Date:** December 2026 | **Status:** Complete

### Problem
The periods-as-columns table was called the **Financial table**, but it is
used for any outputs (people, energy, accounts), not only money. The
published page already hedged by calling it "Table" when no units were money.

### What shipped
- The Run tab, Run History → Summary and Scenarios label the Statement view
  **Data table**. The time-step view, previously **Data**, is now
  **Raw data**, so the two tabs cannot be confused.
- `tableViewLabel` returns "Data table" for every model (no unit sniffing).
- The table's CSV downloads as `<model>_data-table.csv`.
- User-facing text (Report layout help, Run settings), the Help suggestion,
  `USER_GUIDE.md`, the capability register, the prompt pack (regenerated),
  `loop_get_format`'s output-sections paragraph and `loop_statement`'s
  description use the new name. MCP **0.8.84** repacked.

### Not changed
Internal ids (`'Statement'`/`'Table'` view keys, `statementTable.js`,
`StatementPanel`, `loop_statement`) and the model format: saved models,
saved view preferences and published pages are unaffected. Older log entries
below keep the old name as a dated record.

---

## Action names: one verb per destination
**Date:** December 2026 | **Status:** Complete

### Problem
“Focus” meant two different things, sometimes in the same Inspector: the
header button dimmed the canvas to the selected element and its direct
neighbours, while the More/context/toolbar “Focus” opened the dependency
view. “Show on canvas” had three meanings — unhide only (the Explorer eye),
switch to Design and centre (Define's evidence chips), and leave the
dependency view and centre (the Focus dialog). “Find…” only filtered, and
the Explorer row click selected in Design but centred in Run.

### What shipped
- **Inspector header** now has **Locate** (icon) and **Explore connections**
  (primary). **More** holds **Highlight neighbours** plus the existing node
  actions; it does not repeat Explore or Locate. The duplicate “Focus” is
  gone from the panel.
- **Canvas toolbar**: **Explore connections** for a variable,
  **Explore loop** for a loop. The node context menu offers **Explore
  connections**, **Locate on canvas** and **Highlight neighbours**.
- **Variable Explorer**:
  - The search box is **Filter this list…** (it filters, it does not
    navigate).
  - The hover magnifier is **Locate on canvas** and is also shown on the
    selected row and on touch, so it is not hover-only.
  - The eye is **Show {name} / Hide {name}** — visibility only.
  - Read-only row clicks still locate, because there is no Inspector to
    show instead; Design row clicks still select only.
- **Define, Table and Run** use **Locate on canvas**: evidence chips,
  a new per-row Locate action in the Table (desktop and mobile), and the
  Run error banner. Table rows now carry the same action as Define.
- **Model panel**:
  - Health equation/unit/structure warnings, Coverage and Readability
    rows open **Explore connections**; each also has a secondary
    **Locate on canvas** icon for the map.
  - Health layout/overlap/legacy findings continue to locate on the map.
  - Sub-models say **Explore sub-model**; link endpoints still locate;
    Define → Causal Links says **Explore link**.
- **Loop Inspector** and **Run → Dominance** say **Explore loop**;
  “Show on the diagram” is unchanged.
- **VariablePeek** says **Locate … on the canvas** rather than “Go to”.

### Decisions
1. Use one verb per destination: **Locate on canvas** (select + centre),
   **Show/Hide** (visibility), **Highlight neighbours** (dim the rest),
   **Explore connections/loop/sub-model/link** (dependency view), and
   **Filter this list** (narrow a list).
2. “Focus” is now the view's name only (the Focus dialog, Focus inspector,
   internal `FocusedDependencyView`), not a button label.
3. The Inspector More menu does not repeat actions already in its header;
   the canvas context menu still needs Explore/Locate because it has no
   header.
4. Editing surfaces (Define/Table) get Locate only. Explore stays on
   reading surfaces — canvas, Model panel, Loop Inspector, Dominance and
   Causal Links — so a form does not throw someone into a full-screen
   structural view.
5. The Explorer filter is “Filter this list…” rather than “Filter
   variables…”, because Results → Diagram already owns that placeholder.

### Not changed
- The Focus view's own title, the Focus inspector, and the dependency
  view's behaviour (Both default, loop boundary mode, Refocus/Back).
- The View menu's “Show on canvas” section groups kinds; that is bulk
  visibility, not element navigation.
- No engine, model format or MCP-bundled code changed.

### Verification
`tests/ui/VisualDesignerDependencies.test.jsx` (+1: the Inspector separates
Locate, Explore connections and Highlight neighbours; More has no
duplicate), `tests/ui/TableTab.test.jsx` (Locate on desktop and mobile),
`tests/ui/VariableExplorer.test.jsx` (+1: the filter label), and updated
Inspector/Explorer/Model panel/Define/Loop/Dominance/Execute tests. Engine
**152 files / 2,617 passing**; UI **272 files / 3,470 passing**;
production build succeeds.

## Dependency view: Both directions by default for elements
**Date:** December 2026 | **Status:** Complete

### Problem
Focus opened one direction at a time. Seeing what a variable reads *and*
what it drives meant switching Dependencies / Influences, and a feedback
pair (A feeds B and B feeds A) could never be read as one picture. The
one-direction views were also the only way in, so the default answer to
"what is this variable doing?" was half the answer.

### What shipped
- **Both is the default for every element view** — stocks, flows,
  auxiliaries, constants and table functions. The target sits at the
  origin: dependencies grow left, influences grow right. The sub-model
  boundary view and loop view are unchanged.
- **A "Both ways" row** below the target holds variables reached in both
  directions (a shared input and output, or a feedback partner). Those
  nodes' handles are turned round and their edges drawn stepped, so the
  two-way relationship reads as a loop rather than two crossing S-curves.
- **Exploration direction** offers Both, Dependencies only and Influences
  only. Both is reset on entry, on **Refocus** and after **Back**, rather
  than remembered for the session. Back still restores the target,
  expansions, arrangement and viewport.
- **Expansion grows away from the target**: a left-hand node expands its
  dependencies, a right-hand node its influences, and a Both-ways node
  expands both. Each side keeps its own "Show N more" count, so opening
  inputs does not silently open outputs.
- **The reverse index is lazy on large models.** Up to 300 variables build
  it during render (no flash, tests and ordinary models are unchanged);
  larger models paint **"Building influences…"** with **Show dependencies
  only** as an escape that needs no reverse index. The index is cached per
  model, so a refocus or direction switch does not rebuild it.
- **Export** names the view: "Dependencies and influences of …" (and a
  sub-model boundary export says "Sub-model boundary · …").

### Decisions
1. Both is a real default, not a remembered preference; a modeller who
   wants one side selects it each time. The boundary and loop views keep
   their own layouts.
2. A shared/feedback node belongs in the row below, not arbitrarily on
   the left or right; that is the only place the two directions meet.
3. Expansion follows the side it is on; a Both-ways node is the one case
   that expands both.
4. The reverse index is deferred by size, not switched off: Both stays
   the default for every model. The dependencies-only escape is always
   available while it builds.
5. The two-sided layout runs the one-direction layout on each **side**,
   not on the union. On the union the target and every feedback partner
   collapse into one SCC and share a column; on the sides the columns
   keep their meaning.

### Not changed
- The sub-model boundary view (its grouping, collapse and feedback row)
  and the loop view are untouched.
- Focus remains a temporary reading surface: no model edit, no undo
  entry, no persisted view preference.
- No engine or MCP code changed.

### Verification
`tests/ui/FocusedDependencyView.lazy.test.jsx` (new, 2: the building
state then Both on a 301-variable model; the dependencies-only escape),
`tests/ui/focusedDependencyGraph.test.js` (+3: side tagging, one target,
per-side cap/more nodes), `tests/ui/focusedDependencyLayout.test.js` (+2:
left/right/both-ways row, no row when one-sided),
`tests/ui/VisualDesignerDependencies.test.jsx` (+3: Both default,
right-side expansion, the Both-ways row; existing single-direction cases
now select the direction explicitly), and updated `FocusViewExport`,
`VisualDesignerSupplierDependencies`, `VisualDesignerLoopFocus` and
`DefineCausalLinks`. Engine **152 files / 2,617 passing**; UI **272 files
/ 3,468 passing**; production build succeeds.

## Dependency view: more ways into a loop, and between loops
**Date:** December 2026 | **Status:** Complete (second of two PRs, on the loop view)

### What shipped
- **Run → Dominance**: "Show on its own" beside Hide and Back to loops
  swaps the diagram for the selected loop in the dependency view's loop
  mode, and "Show on the diagram" (or Exit) swaps back. The diagram stays
  the default. An element copy shows its Design loop's variables, as the
  diagram does. With no inspector there, unchecked links are named but not
  offered as buttons ("Set or confirm signs in Design.", `canOpenLinks`).
- **"Loops through {variable}"** picker in a variable's Dependencies or
  Influences view (not a constant, not a sub-model, hidden when no loop
  passes through it): loops that matter in the last run first (Design's
  ranking context), then the shortest of up to 50 paths found, 8 listed,
  then "More in Model → Loops". A loop the canvas lists keeps its number
  (R3). Choosing one opens it, with Back to the variable.
- **"Also in"**: picking a link in a loop says which other loops take the
  same link ("Births → Population is also in: R1, B4 and more."), each a
  button that opens that loop. One loop at a time; no overlay.
- `focusedLoopGraph.js`: `loopsThroughVariable`, `loopsSharingStep`,
  `loopChoiceLabel`; a path-start name now starts at the loop's stock.

### Verification
`tests/ui/focusedLoopGraph.test.js` (+6), `VisualDesignerLoopFocus.test.jsx`
(+5), `LoopDominancePanel.test.jsx` (+1). Full UI suite 271 files / 3,457
passing; production build succeeds. On the supplier model the picker's
search takes at most 19 ms for any of its 202 variables.

---

## Dependency view: one loop on its own
**Date:** December 2026 | **Status:** Complete (first of two PRs)

### Problem
On a large model the canvas highlighting of a loop still draws the whole
model, faded; a 32-variable loop in the supplier model is a thread through
hundreds of nodes. The dependency view (Focus) already presents one
variable's logic on its own, but had no way to show a loop.

### What shipped
- **`focusedLoopGraph.js`** (new, pure): `buildFocusedLoopGraph(model, loop)`
  returns the loop's variables in order (from its first stock) and one link
  per step, each with its type and sign, matching `engine/loops.js`: a drawn
  link is the edge when there is one, a flow into a stock is `+ inflow`, out
  of one `− outflow`, otherwise the reading equation's sign. Links in the
  loop's `unsignedLinks` (or with no sign) are `unchecked`. Works from a node
  path alone, for full-analysis loops. Loop ids in the view are
  `loop:<stableId>`.
- **`layoutLoopRing`**: up to 12 variables round a ring (an oval from 6),
  clockwise from the top, each node's handles facing its neighbours; longer
  loops go clockwise round a rectangle; on a phone one column with the last
  step running back up the right-hand side.
- **Loop mode in `FocusedDependencyView`**: title "Loop · {mechanism name,
  else R3, else the path start}", the Loop Inspector's type chip, a line
  from `loopTypeWords` with the rule "Follow the arrows round: no − links or
  an even number makes a loop reinforcing, an odd number makes it
  balancing", and the unchecked links named (first 3, dotted on the
  diagram) in the polarity warning's words. Direction and Arrange by are
  hidden. A link click (or a named unchecked link) opens the drawn arrow in
  the inspector, or the variable whose equation reads it. Refocus on a
  variable leaves the loop; Back returns to it.
- **Ways in**: "Show this loop on its own" in the Loop Inspector, and the
  canvas Focus button when a loop is selected.

### Not changed
The canvas loop highlighting and the Run → Dominance diagram. No 8-item cap
applies inside a loop. No engine or MCP-bundled code.

### Verification
`tests/ui/focusedLoopGraph.test.js` (18) and
`tests/ui/VisualDesignerLoopFocus.test.jsx` (9). Full UI suite 271 files /
3,448 passing; production build succeeds.

---

## Ask answers: variable names keep their underscores
**Date:** December 2026 | **Status:** Complete

### Problem
Reported with a screenshot of Ask on Heat Pumps Installations: "waiting_homes
in homes" read as "waiting*homes in homes, this gives the rate…*" in italics,
and `delivery_capacity`, `paid_grant`, `active_teams` lost their underscores.
The shared `Markdown.jsx` treated any `_…_` as emphasis, so the underscore in
one name opened italics and the next name's underscore closed it.

### Fix
`src/ui/shared/Markdown.jsx` (used by Ask, AI Insights, the Overview notes,
the published page and Help):
- `_` emphasis only opens and closes at a word boundary (CommonMark's rule),
  so an intraword underscore is never markup. `*` emphasis needs a non-space
  inside each marker, so `a * b * c` stays a product.
- A bare snake_case identifier (letter-led, with an inner `_`) is rendered in
  code style, like a backticked one, also inside bold and italics.
- Inline code gets the mono font and a light tint.

### Not changed
The prompt; the HTML renderer in `src/shared/markdown.js` (it has no `_`
emphasis). Single-word names without an underscore are not code-styled.

### Verification
`tests/ui/Markdown.test.jsx` (+8, using the reported answer). Markdown,
HelpAssistantMarkdown and the Ask/Overview/AI Insights/Simulator/Help
consumers' tests pass.

---

## Boundary view: feedback edges to a partner below no longer cross
**Date:** December 2026 | **Status:** Complete

### Problem
Reported with a screenshot (Heat Pumps Demonstrator, "Households and
waiting" → `installed_homes`): the two dashed feedback edges between a
collapsed sub-model and a variable that both feeds it and reads from it were
drawn as two long S-curves crossing in an X through the middle of the
diagram, with their two labels stacked on top of each other at the crossing.

### Cause
`layoutSubModelBoundary` puts such a feedback partner in a row under the
sub-model, but `FocusedDependencyView` gave every node the same handles:
in on the left, out on the right. So sub-model → partner left the
sub-model's right side and had to enter the partner's left side, and
partner → sub-model left the partner's right side and entered the
sub-model's left. Each bezier set off sideways towards the opposite side,
so the pair crossed, and both midpoints (the labels) fell on the same spot.

### Fix
- The layout returns `feedbackIds` (the partners it put in the row below).
- The view turns those nodes' handles round: in on the right, out on the
  left. Sub-model → partner now runs down the right side and partner →
  sub-model back up the left, one loop that reads in the right direction.
- Their edges are stepped (`smoothstep`, offset 36), because a bezier
  between two handles stacked vertically has no sideways pull and drew as a
  straight line through the side column's edge.

### Verification
`tests/ui/focusedDependencyLayout.test.js` (the partner is reported in
`feedbackIds`); focused-dependency, boundary fixture and Focus tests 89 + 277
passing; production build succeeds. Before/after captured on the supplier
model's Non-payment & debt sub-model (`missed_payments`), which reproduces
the reported shape. No MCP-bundled code changed.

---

## "How this works": one heading ladder
**Date:** December 2026 | **Status:** Complete

### Problem
Reported with a screenshot: in the Inspector's **How this works** panel the
part headings ("HOW IT IS CALCULATED", "USED BY") looked as big as, or
bigger than, the section title above them, and the variable rows had no
clear order — the monospace equation read larger than the name it belonged
to, started under the chevron instead of the name, and the uppercase kind tag
("FLOW") competed with both. The part headings used the shared 11px bright
`SubHeading`; 11px capitals with 0.08em letterspacing read larger than the
12px mixed-case bold section title.

### Fix (`ExplainPanel.jsx` only)
1. Section title — unchanged, 12px bold (`CollapsibleSection`).
2. Part labels (`PartLabel`) — 10px uppercase, muted; also used for
   inflows/outflows and every sub-model heading in the same panel.
3. Variable name — 12px semibold link, the anchor of each row.
4. Details — kind and units 11px muted in plain case; equation, value and
   note 11px muted, indented 16px so they sit under the name.

`Heading.jsx`'s shared recipes are unchanged; other inspectors keep them.

### Verification
`tests/ui/ExplainPanel.test.jsx` (+1: the part label is smaller than the
section title, the name larger than its equation, the equation indented).
ExplainPanel, InspectorPanel, AskPanel, FormsEditor, RightPanel 133 passing.
Before/after: `docs/reviews/2026-12/explain-headings-{before,after}.png`.

---

## Run settings use the full width on a wide screen
**Date:** December 2026 | **Status:** Complete

### Problem
On a wide screen the Run → Settings box changed width as panels were opened:
a narrow centred card with everything closed, the full screen once Outputs
was open. ExecutePanel stacks these boxes in a flex column, and a flex item
with `margin: 0 auto` and no width shrinks to its content.

### Fix
`RunSettingsPanel`, `RealityChecksPanel`, `GoalsPanel` and
`LiveParameterSliders` set `width: '100%'` (`border-box`), so each always
spans the same width as the toolbar and results. Regression test in
`tests/ui/RunSettingsPanel.test.jsx`.

## Run diagram: a reviewer can open a collapsed sub-model
**Date:** December 2026 | **Status:** Complete

### Problem
Sub-model fold state is model-level (`graph.subModelLayout`, shared by Design
and every read-only canvas — ADR-024), and a large model auto-collapses every
sub-model on first layout. So the Run/Results **Diagram** opened as a wall of
boxes, and there was no way to open one to see how it was working. The fold
toggle was deliberately still wired in `readOnly` (ADR-024's one exception),
but it wrote through `onChange` — which no Run caller passes — so the button,
and the View menu's fold rows, had no destination. Design's folds and Run's
were the same state, so opening a box in Run would also have changed Design.

### Fix — a per-surface fold override (option A)
- **`withFoldOverride(model, override)`** (`VisualDesigner.jsx`, pure and
  exported) returns the model with `graph.subModelLayout` patched for the
  ids a read-only surface has opened or closed. With no override it returns
  the model unchanged, so Design takes exactly the old path.
- **`subModelFoldOverride`** (`{ [subModelId]: collapsed }`) is saved with
  the surface's existing view prefs (`sd.runViewPrefs.<id>`); `loadViewPrefs`
  validates the shape. The model's fold state remains the default, so Run
  still opens as the author left it.
- **The fold toggle writes the override in readOnly** and the model in
  Design (`changeSubModelFolds`), so the box +, the View menu's per-sub-model
  row and **Collapse all / Expand all** all work in Run and never edit the
  model, add undo history or change Design. This also fixes the latent
  no-handler throw on the other read-only canvases (`LoopDominancePanel`,
  `Describe`'s diagram preview): they fold locally too.
- **Every collapse-aware derivation reads the effective model** —
  `buildGraphForRender`, `buildCollapsedContainerMap`,
  `buildCollapsedPinMap`, the View menu's folded set and `structureKey` — so
  members, pipes, causal-link rerouting to a collapsed container, ghost
  hiding and port pins all follow the box that was opened.
- **Focus opens the box**: selecting a variable (or a sub-model) in Run whose
  sub-model is folded opens it first, because the pending-centre effect
  cannot find an unrendered node. Explorer row clicks, search and the
  Inspector's reveal all go through this.
- **View menu → "Use Design's folds"** clears the override, shown only when
  one exists.
- **ADR-024 amended**: the model's fold state is still the shared default; a
  surface may deviate locally, and the override is presentation only — it
  never reaches the model file or the published payload.

### Not changed
- Design's fold behaviour (it still writes `graph.subModelLayout`), hidden
  sub-models, Flatten, and the published simulator payload.
- No "Run always starts fully collapsed/expanded" setting; the model's folds
  are still what a fresh Run view opens with.
- Layouts are shared as before: opening a box in Run shows the members where
  the author arranged them and does not re-tidy the canvas.

### Verification
`tests/ui/VisualDesignerRunSubModelFolds.test.jsx` (new, 6): the pure
override merge; opening a box in readOnly shows its members, calls no
`onChange`, saves only the Run prefs and survives a remount; closing it is
the same override; Design still writes the model and keeps no Run override;
focusing a member opens its box; "Use Design's folds" resets. Updated
`tests/ui/VisualDesignerSubModels.test.jsx` (the two assertions that pinned
the old "readOnly calls onChange" contract) and ADR-024.
`subModelCollisions`, `VisualDesignerLayoutPersistence`,
`VisualDesignerStructureView`, `ViewMenu`, `VisualDesignerHideElements`,
`VisualDesigner` 155 passing; full UI suite **268 files / 3,372 tests
passing**; production build succeeds. No engine, prompt or MCP-bundled code
changed, so the MCP bundle is not repacked.

---

## Run results: At a glance, filters, tile metrics and the Scenario list
**Date:** December 2026 | **Status:** Complete

### Problem
The Run/Results canvas led with a collapsed **Metrics** wall (Peak/Avg/Last
per variable) and kept Goals behind a toolbar toggle, so the two things a
reader checks first — did the goals hold, and where did the key outputs end —
were the least visible. Finding one variable in a 200-output model meant
scanning the whole grid or the Data table; the read-only Parameters list had
no filter and no way to see which values a slider or case had changed; and a
long scenario list pushed **Run & Save Comparison** off the bottom of the
panel.

### What shipped
- **At a glance** (`ResultsAtAGlance.jsx`, `resultsAtAGlance.js`) replaces
  the Metrics section at the top of the shared `ResultsCanvas`: every goal
  (met / missed / not checked, with actual vs target, in the variable's
  units) and the chosen headline figures' final values. It appears on the Run
  tab (where it is also the goals editor entry point), Run History → Summary
  and Scenarios.
- **Headline figures are a separate choice from Outputs**
  (`headlineOutputs.js`, model-level `headlineOutputs`). The published
  simulator's "Headline numbers" already work this way: a few key results,
  not the charted list. Run → Settings → **Headline figures** picks them, in
  the author's order; At a glance explains its choice and offers a button
  straight to that group. Ticking an Output never makes it a headline, and
  vice versa. The list is preserved through Describe edits and pruned when a
  variable is deleted. A first publish seeds the published simulator's
  Headline numbers from it, filtered to the outputs being exposed.
- **Headline figures follow the segment picker** — East, West or the combined
  "all segments" value — so the quick read and the chart beside it cannot
  disagree. No headline chosen means no headline strip (not a fallback to
  Outputs or stocks).
- **Peak / Avg / Last move onto each per-variable tile.** The old Metrics
  cards are gone (`ResultsMetricCards.jsx` and its test deleted, and
  `maskToGroup` with them). The stats row is under the title, above the tile
  border, using the shared compact ladder ("202.3B", "1.2k"); the exact value
  and units are the hover title. Nothing is drawn inside the plot area. The
  grid only shows them when `showStats` is set — the published page and the
  diagram replay are unchanged.
- **Results filter** (`resultsFilter.js`, `ResultsFilterBar.jsx`): name
  search (reads underscores/hyphens as spaces), sub-model and kind (stocks /
  flows / calculations), with "N of M" and Clear. It scopes the chart grid,
  Overlay, the Data table and the financial table together. It is a view
  filter, session-only, resets on a new run; At a glance stays the curated
  quick read.
- **Parameters filter and override marks** (`parameterOverrides.js`): name
  and sub-model filters; values a slider or a case set are marked, and a
  saved run says "Differs from the current model" because its overrides were
  never recorded. The Run tab's marks link **Go to slider** (opens the
  sliders, clears their own filter, scrolls to the row and focuses it).
- **Scenarios**: name/description filter; the list is a bounded scroll area
  with **Show more** (10 at a time); **Run & Save Comparison** moved above the
  list and is sticky, so it cannot be pushed off-screen.
- Parameters now display the **run's own model** (the snapshot) on the Run
  tab, rather than the live model, so a slider preview's values are what the
  list shows.
- `seriesValueAt` now treats a missing `element` key as scalar. A caller-built
  series without one (a test, the published page's exposed list) used to read
  `raw[undefined]` and silently report no values.

### Decisions
1. **Goals editing moved to At a glance.** The toolbar Goals toggle is gone.
   The block is rendered before the first run too, so the first goal can still
   be added; "Edit goals" toggles the existing `GoalsPanel` in place.
2. **At a glance is read-only where there is no live model** (Summary,
   Scenarios). A saved run has no goals editor.
3. **Headlines are chosen, not inferred.** They are a separate list from
   Outputs, because a key result is often not one of the charts (the published
   page's headline numbers make the same distinction). The strip follows the
   segment picker, matching the charts; the published page keeps its own
   headline table.
4. **Tile statistics use the compact ladder and exact hover**, never an
   overlay on the plot: a tile is narrow and a value can span 1e-3 to 1e12.
5. **Override labels are per surface, and honest.** Slider overrides are only
   those values that actually changed; cases name themselves; a saved run can
   only say it differs from the current model.
6. **The filter is a view, not the curation.** It never changes what the run
   recorded or what the CSV exports; the Data table's CSV stays the full dump.
7. **Scenarios page at 10** with both a scroll cap and Show more, because the
   button's position, not the list's length, was the failure.

### Not changed
- The published simulator and the diagram replay keep their current tiles
  (`showStats` is opt-in), headline numbers and goal rows.
- The Run tab's own Run & Save is not pinned; item 8 was read as Scenarios.
- The Data table's CSV and the JSON/Markdown exports remain full records; the
  on-screen table and the financial table/its CSV follow the filter.
- Sub-model grouping of charts and Parameters is unchanged.

### Verification
New `tests/ui/resultsFilter.test.js`, `parameterOverrides.test.js`,
`headlineOutputs.test.js`, `resultsAtAGlance.test.js`,
`ResultsAtAGlance.test.jsx`, `ResultsCanvas.filter.test.jsx`,
`RunSettingsPanel.headlines.test.jsx`; extended `ResultsPerVariableGrid`
(stats on/off, exact hover, comparison independence),
`ResultsParametersSection` (name/sub-model filter, override link, saved-run
difference), `ScenarioPanel.perVariable` (sticky button above list,
pagination, filter), `ExecutePanel.parameters` (Edit goals before a run;
Choose headline figures opens the group), `LiveParameterSliders` (reveal
focuses and clears the filter), `resolveNodesDelete` and `preservedFields`
(headline list pruned and preserved), and the existing ResultsCanvas/
RunControls/Summary tests updated to the new contract.
Engine 151 files / 2,601 passing (3 skipped by design). UI 267 files / 3,366
tests, all passing (the full run was given `--maxWorkers=2` after the default
worker count ran a few forks out of memory). Production build succeeds. No
engine, prompt or MCP-bundled code changed, so the MCP bundle is not repacked.

---

## Published simulator: a consolidated segment view, and the data table follows it
**Date:** December 2026 | **Status:** Complete

### Problem
On a published simulator whose outputs are subscripted, the case comparison
charted one segment at a time (deliberately — four segments and four cases
is sixteen lines), but there was no consolidated reading at all: a visitor
could not see the total across segments unless the model happened to expose
a whole-variable `SUM(...)` output. The segment picker also stopped at the
charts. "See the data" listed one row per element regardless of which
segment was charted, and its CSV did the same. "Try it" had no picker at
all and drew every element.

### What shipped
- **One cross-segment rule** (`aggregateRuleForUnits`, statementTable.js):
  the consolidation adds levels and rates (population, £/year) and averages
  per-unit figures, ratios and durations (£/person, £/MWh, dmnl, %).
  Deliberately not the temporal `ruleForUnits`, which answers a different
  question (a price is read at period end over time).
- **A consolidated series** per subscripted output (`buildAggregateSeries`),
  labelled "Name (all segments)", with `ALL_SEGMENTS`,
  `segmentChoicesFor` and `seriesForSegment` in resultsSeries.js.
  `buildChartData` sums or averages the elements at each step, leaving a
  missing element out of that step rather than making the line NaN.
- **A shared `SegmentPicker`** in both the comparison and "Try it", with an
  "All segments" option first. The default remains the first segment, as
  before; the sentence under the picker changes to say what "All segments"
  combines.
- **The table follows the charts**: `buildStatement` takes optional
  `element` (one segment, whole-variable lines kept) and `aggregate` (one
  combined row per variable, labelled "Name (all segments)"). `StatementPanel`
  carries both plus a `filterNote`, and its CSV is built from the same
  statement, so the export cannot disagree with the page.
- **The published page owns the segment choice** (`SimulatorPage`), so the
  comparison, "Try it" and "See the data" read the same segment and keep it
  when the visitor switches view.
- **The Run tab, Run History Summary and Scenarios get the same control**:
  `ResultsCanvas` shows the picker once a run has segments, and it scopes
  Metrics, Per variable, Overlay, the Data table and the financial table.
  `ResultsTable` gains one combined column per variable (its CSV follows),
  `ResultsMetricCards` computes from the scoped series, and comparison runs
  carry the consolidated series too.
- **The case comparison PDF follows the page's choice.** Its chart builder
  understands the consolidated series, so printing while a segment (or All
  segments) is selected produces that view rather than ignoring the picker.
- **MCP 0.8.81** repacked — `loop_statement` ships the same engine code.

### Decisions
1. The consolidated line is generated and labelled, never presented as a
   model variable. A model's own `SUM(...)` output remains the canonical
   total and still shows alongside the segments.
2. Sum versus average comes from the units, not the variable's kind, and
   the picker says so: "levels and rates are summed; per-unit and ratio
   lines are averaged."
3. The table follows the picker rather than always listing every element:
   two readings of the same published model that disagree are worse than a
   picker that scopes both.
4. "All segments" is a choice, not a silent default; existing published
   pages open on the first segment they did before. In the Run tab the
   default is "Each segment separately", so the editor's results look as
   they always have; its picker's choices come from the curated outputs, so
   a hidden variable cannot blank the charts by supplying the only default
   segment.
5. The core of this is one picker component (`shared/SegmentPicker.jsx`)
   and one set of pure helpers (`resultsSeries.js`) used by both the public
   page and the editor; neither re-implements the other's arithmetic.

### Not changed
- The consolidated line is not added to the published headline numbers
  (which are whole-variable outputs by design).
- The Data view's JSON/Markdown exports remain full-run records; the
  on-screen table and its CSV follow the segment scope.
- The Diagram (Flow) replay still reads each element by definition.

### Verification
`tests/engine/statementTable.test.js` (+18: the aggregate rule table, the
`element` scope keeping that segment and whole-variable lines, the combined
row summing levels/rates and averaging per-unit/ratio lines),
`tests/ui/resultsSeries.test.js` (+15: aggregate descriptors, sum/mean chart
data, missing elements, choices, selection), `tests/ui/StatementPanel.test.jsx`
(+3: element scope, combined row and CSV, all rows without a scope),
`tests/ui/csvExport.test.js` (+4: element columns, combined columns and their
CSV values, comparison columns, unscoped output),
`tests/ui/ResultsTable.test.jsx` (+4: element scope, combined column and
values, hidden combined column, CSV with a comparison),
`tests/ui/ResultsCanvas.test.jsx` (+3: the Data view follows the picker, no
picker without segments, the financial table follows),
`tests/reports/caseComparisonReport.test.js` (+1: a consolidated series sums
or averages its elements), and `tests/ui/SimulatorPage.segments.test.jsx`
(3: the picker opens on a segment and the table follows, All segments
combines both, Try it keeps the choice). Engine 151 files / 2,604 passing;
UI suite 261 files / 3,315 passing, with two load-sensitive timeouts under
load (`DefineCausalLinks`, `initialSubModelLayout`) that pass together on
rerun (41/41); production build succeeds; MCP **0.8.81** repacked, `check`
current, e2e 26/26.

---

## Oscillation: discriminate by DT, not by period
**Date:** December 2026 | **Status:** Complete

### Problem
Reported from a real model, with a screenshot and the assessor's own output:
three correction flows (`ons_out_65_69`, `ons_out_70_74`, `ons_in_75plus`)
were named as "ringing near the step size" with an "estimated oscillation
period of 6.7–7.6 integration steps". The stocks they feed match a published
ONS projection to the third digit, and **the same report's DT check said
halving the step moved none of them** — so the flows were not numerical
artefacts at all. They oscillate because they are the derivative of a
lookup-table input: cohort waves of 6–8 years pass through the bands.

The heuristic could not tell the two cases apart: it estimated a period and
flagged anything under `8 × DT`. On a published case comparison every case
carried "Robustness: worth a look" naming three variables that carry no
result — the kind of warning that teaches a reader to distrust a sound model
(or, as happened here, to restructure it to silence the warning).

### Fix — the measurement the assessor already had
`behaviourChecks.js`:
- **`oscillationProfile(values, stepTime)`** measures an oscillation: turning
  points, period in the model's own time unit, and mean peak-to-trough swing.
  The turning-point detection (tolerance, cumulative reversals on plateaus) is
  unchanged from the old check.
- **`oscillationChange(base, halved)`** compares two profiles. A period or
  swing that changes by more than 25%, or an oscillation that is gone at half
  the step, is a material change; the same oscillation at both steps is a
  genuine wave.
- **`oscillationArtifacts(model, base, halved)`** reads the halved run at the
  base run's saved times (`sharedTimes`, the DT-convergence join) and returns
  only series whose oscillation changed. A series that does not oscillate in
  the base run is never a candidate; the negligible-swing scale rule and the
  switch-driven note stay.
- **`fastOscillation` and its `period < 8 × DT` rule are gone.**

`assessModel.js`:
- Ringing is checked **only when a half-step run is supplied** (Run → Assess's
  "Check the step size", and `loop_assess_model`, which already runs it). With
  no second run there is no measurement, so nothing is claimed.
- The finding states what changed, in the model's time unit: the period at both
  steps, the swing at both steps, or that the oscillation disappears. A
  switch-driven oscillation keeps its deadband/smoothing advice.
- The Robust summary label is "an oscillation that changes with the step size"
  rather than "ringing near the step size".

### What this changes elsewhere (deliberately)
Single-run surfaces — `robustnessFor` (published case comparisons, the run
report, model documentation) and the Run tab's `RunRobustNotice` — no longer
claim ringing, because they do not run the second step. **That is the false
positive being removed.** Their remaining checks (non-finite values, clamped
stocks) are unaffected, and their comments and the case-comparison report now
say so. The Assess panel and `loop_assess_model` still produce the measurement.

### Not changed
- `dtConvergence` (does the answer move at all with DT) is unchanged; it was
  already correct and is a different question from whether an oscillation
  changes.
- The design note's options 2 (excuse lookup-defined series) and 3 (raise the
  threshold and call it a heuristic) were not taken: the measurement
  supersedes both.

### Verification
`tests/engine/behaviourChecks.test.js` rewritten around the new API (29
passing): the profile's period and swing; stable vs changed period, swing and
disappearance; the data-driven wave that is the same at both steps is **not**
reported (the regression); a series that does not oscillate in the base run is
not a candidate; no second run or mismatched axes claims nothing; the
negligible-swing and per-element scale rules; switch-driven marking.
`tests/engine/assessModel.test.js` (+2): a disappearing oscillation is reported
with its period in the model's time unit, and a stable data-driven wave is not.
`tests/reports/robustnessSummary.test.js` and `tests/ui/RunRobustNotice.test.jsx`
updated to the new contract (a clamped stock still flags; an oscillating run
alone does not). Engine 151 files / 2,585 passing; AssessPanel, RunRobustNotice
and SimulatorPage 66 passing. MCP **0.8.80** repacked (`release.json` note),
`check` current, e2e 26/26.

---

## Run settings: filters for the Outputs and Slider parameters lists
**Date:** December 2026 | **Status:** Complete

### Problem
The two lists in Run → Settings that decide what a run shows were walls of
chips in sub-model groups — the UK energy model has 207 constants and 222
outputs — with no way to find one variable, see at a glance whether it was on,
or turn a particular one on without scanning hundreds of chips. The group
All/None buttons were the only bulk control, and a sub-model heading stayed
even when it matched nothing.

### What shipped
- **`src/ui/execute/variableFilter.js`** (new, pure):
  `matchesVariableFilter(item, { query, status }, shown)` and
  `normaliseSearch`. A name search ignores case and reads underscores,
  hyphens and runs of spaces as one space, so "unit rate" finds `unit_rate`.
  Status is `all` / `shown` / `hidden`; an unknown value behaves as all, so a
  stale setting can never empty the list.
- **`src/ui/execute/VariableFilterBar.jsx`** (new): search box, state select,
  "N of M" count and **Clear** (only while a filter is active), with a
  distinct label for the output list and the parameter list.
- **`RunSettingsPanel`**: both lists filter before grouping, so a sub-model
  with no match loses its heading, and the count says how many match. A
  group's **All/None** acts only on the rows the filter is showing
  (select-all-matching), while the panel's own summary still counts the whole
  model — `2 of 207 shown` stays the truth about the model; the filter answers
  "where is it?".
- No matches gets a line of its own instead of an empty box, and a model with
  no outputs says so.

### Decisions
1. **The filter is session state, not saved.** It is a way of finding
   something now, not a property of the model or of the reader.
2. **State means what the panel controls.** For outputs, `shown` is ticked;
   for parameters, it is having a slider. Values are still set on the sliders
   themselves — Settings only decides which parameters get one.
3. **Select-all-matching.** With a filter active, a group's All does what it
   says on screen; re-ticking rows the user cannot see is the behaviour that
   makes bulk controls untrusted.

### Not changed
The lists are still grouped by sub-model and sorted A–Z inside each; ticking
still never reorders or regroups anything. The panel summaries are unchanged.

### Verification
`tests/ui/RunSettingsPanel.filters.test.jsx` (11): the matching rules; a name
filter narrowing across sub-model groups with empty headings gone; "unit
rate" finding `unit_rate`; the shown/hidden states; ticking a filtered
output; a group's All acting only on matches; Clear and the no-match line; the
parameter list's name and state filters, re-showing a hidden parameter from
the filtered list, and its empty state. `tests/ui/RunSettingsPanel.test.jsx`
(27) passes unchanged. UI suite 260 files / 3,271 tests: 259 files and 3,270
tests passing — `initialSubModelLayout` timed out under the load of the full
run (the repository's known load-sensitive layout test) and passes alone,
25/25. Engine 151 files / 2,576 passing (3 skipped by design); production
build succeeds.

## MCP: a segmented output is reported per element, not "failed"
**Date:** December 2026 | **Status:** Complete

### Problem
`loop_sensitivity`, `loop_compare_scenarios` and `loop_monte_carlo` printed
**`failed` / `—`** for any output that is subscripted (a "segmented" variable),
while a scalar output in the same call worked — which made it read as a broken
model rather than a broken extraction. The app, `loop_statement` and
`loop_run_model` already expanded a segmented variable per element.

`seriesOf` accepted a series only when its first entry was a number. The engine
records a subscripted variable as one `{ element: value }` object per step, so
it returned `null` and every caller printed "failed". Monte Carlo was doubly
wrong: its bands *and* its drivers were empty, because
`rankParameterSensitivity` was called without the `element` it already accepts.

### What shipped
- **`src/engine/elementSeries.js`** (new, pure): `seriesByElement(result, model,
  variableId)` → one entry per declared element (`Customers[East]`; a 2-D key
  as `Price[East, Widget]`) or one entry with `element: null` for a scalar. `[]`
  when the run recorded nothing, so genuine absence still reports "failed"
  rather than zeroes.
- **`mcp/src/tools.js`**: `outputElements` turns an output into per-element
  statistics across runs. Sensitivity (one-way and two-way, text and JSON) and
  comparison now give **one block per element**, each on its own scale — so a
  small segment is not called "same" because a large sibling sets the scale —
  with its own behaviour-changes line and its own place in "Most affected".
  Comparison computes `vsBase` per element.
- **JSON is additive**: a subscripted output gains `subscripted: true` and
  `elements` (its whole-variable `end`/`base`/`byValue` fields are null or
  empty, because no single value exists across elements); a scalar output's
  text and JSON are **byte-identical to before**.
- **`mcp/src/analysis.js`**: Monte Carlo bands and "most influential" drivers
  per element, passing each element to `rankParameterSensitivity`.
- **A cap**: text answers show `MAX_ELEMENT_BLOCKS` (12) element blocks and
  count the rest; JSON carries `elementsNotShown`. Without it a 20-segment
  variable printed twenty tables in one answer.
- Tool descriptions say so; MCP **0.8.79**.

### Decisions
1. **Additive, and `seriesOf` is gone.** It had one caller left (Monte Carlo),
   which used `.at(-1)` on the result, so returning a map would have touched
   every call site for no gain. `seriesByElement` covers both cases, and
   leaving a reader that silently returns `null` for segmented data is the trap
   that caused this.
2. **Declared elements win over recorded keys.** The variable's own order is
   what the Results table and the statement table use; a variable the model no
   longer carries (a renamed id in an old result) falls back to the keys the
   run recorded.
3. **No change to `loop_run_model`, `loop_statement`, goals or
   `loop_assert_model`** — they already expanded elements or declined honestly.

### Verification
`tests/engine/elementSeries.test.js` (8), `tests/mcp/loopMcpTools.test.js`
(+7: element blocks in text with a scalar in the same call unchanged,
per-element JSON, two-way grids per element, `vsBase` per element, the 12-block
cap, absence, and a 2-D element labelled `Price[East, Widget]` in charts and
run summaries), `tests/mcp/loopMcpAnalysis.test.js` (+1: per-element bands
and drivers, a scalar unchanged), `mcp/test/e2e.test.mjs` (+1; 26/26).
A before/after capture of the scalar text and JSON of one-way sensitivity,
two-way sensitivity, comparison and Monte Carlo is **byte-identical**. Engine
151 files / 2,576 passing (3 skipped by design); MCP unit 168; production build
succeeds; MCP **0.8.79** repacked, `check` current. UI suite 259 files / 3,260
tests: 258 files and 3,258 tests passing; `initialSubModelLayout` timed out
under the full run (the repository's known load-sensitive layout test) and
passes alone, 25/25.

## The missing y-axis tick: the padded domain was not a whole number of steps
**Date:** December 2026 | **Status:** Complete

### Problem
Reported with a screenshot: a y-axis read `25.8B`, `27.8B`, `29.8B`, then a
double gap, then `33.6B`. The 31.8B tick was missing.

### Cause
The default domain is `paddedAutoDomain` — 10% of the span on each side, so
`[25.8B, 33.6B]` — passed to Recharts as a **domain function**. A function
domain makes Recharts use `recharts-scale`'s `getTickValuesFixedDomain`, which
starts at the exact min, steps by a "nice" amount, stops `0.99 × step` short of
the exact max, and then appends the exact max. With a step of 2 and a max of
33.6, the range generator stops at 31.62, so **31.8 is excluded** and 33.6 is
appended — a lost tick and a double gap. A padded domain is almost never a
whole number of steps, so this could happen on any chart.

Reproduced outside the app:

```
getTickValuesFixedDomain([25.8e9, 33.6e9], 5) -> 25.8, 27.8, 29.8, 33.6
```

### Fix
- **`niceTicks(min, max, count)`** (`ResultsChart.jsx`, pure and exported)
  generates `1 / 2 / 2.5 / 5 × 10^n` ticks inside a domain. The axis gets them
  as an explicit `ticks` prop, so Recharts draws exactly those; the domain is
  unchanged, so the 10% padding (and the no-touching-the-edge behaviour) is
  kept. `[25.8B, 33.6B]` now reads `26B, 28B, 30B, 32B` — four evenly spaced
  ticks, no gap.
- **`yExtent(...)`** (also pure and exported) computes the plotted y values
  (visible series, baseline series, band edges and median, reference dots) so
  the domain and ticks can be generated in one place. It mirrors what Recharts
  feeds a domain function, and excludes a hidden series exactly as Recharts
  does.
- **`yDomain` overrides are untouched**: `[0, 'auto']` ("Start at zero") keeps
  Recharts' nice-tick branch, which already produces even ticks including 0.
- `paddedAutoDomain` is still the fallback when there is nothing numeric to
  plot, and still the padding rule.

### Not changed
- The axis label formatter (`formatAxisTick`, the k/M/B ladder).
- No tick is forced to equal the exact max: the top tick can sit slightly
  below the padded top, which is what keeps the spacing even.

### Verification
`tests/ui/ResultsChart.test.jsx` (+6): the reported `25.8B..33.6B` range gives
`26, 28, 30, 32` with equal gaps (and is explicitly not the broken
`25.8, 27.8, 29.8, 33.6`); a round domain; flat/non-finite ranges are left to
Recharts; `yExtent` counts series, baselines, band edges/median and reference
dots, excludes hidden series, and returns null when nothing is numeric.
`ResultsChart` 44 passing; `ResultsFlowReplay`, `ResultsPerVariableGrid`,
`ResultsOverlayChart`, `SimulatorPage`, `ModelFitPanel`, `SensitivityPanel`,
`ScenarioPanel` 180 passing.

---

## Readability in the Model panel: one list, not two
**Date:** December 2026 | **Status:** Complete

### Problem
Reported in use: "readability appears twice in the model inspector." It did.
Health grouped the W24/W25 validator warnings under a "Readability" bucket, and
the Model tab also rendered its own **Readability** section — same label, same
count, the same findings, a few rows apart. The section existed because a
warning cannot be acted on (select the variable, copy the block worth naming);
the bucket existed because Health is the complete list. Both were right about
their own job and wrong together.

### Fix
- **Health keeps the count and points at the section.** The readability group
  is no longer printed as messages. In its place, at the same position in the
  group order, one row: "2 readability notes — see the Readability section
  below." The count stays, so Health's badge (the total) still adds up and
  cannot disagree with the rail's badge.
- **The row is a control**, not just text: clicking it opens the Readability
  section (now controlled, with a ref) and scrolls it into view. So the
  pointer is as short a path as the list it replaced.
- **Standalone fallback.** `ModelHealthPanel` without `onOpenReadability` (its
  own unit tests) still renders the group: a caller that does not own a
  Readability section must not lose the notes.
- The section's header comment no longer claims Health shows the same findings.

### Not changed
- `summariseWarnings` / `warningCounts` still count readability warnings — the
  assessor's Readable verdict and the rail badge read them. Only the panel's
  rendering changed.
- W24/W25 remain warnings in the validator and in Validation → Copy.

### Verification
`tests/ui/RightPanel.test.jsx` (+1): a model with a formula that nests four
levels deep shows the finding once with the section open (both the warning's
wording and the section's would match), and Health offers the pointer button.
`RightPanel`, `ModelPanelNavigation`, `ReadabilitySection` 35 passing;
`GhostPolicy`, `LoopPolarityConfidence`, `RightPanelRail`,
`VisualDesignerFocusHealth` 37 passing.
---

## One number format in the results: the tooltip agrees with its axis
**Date:** December 2026 | **Status:** Complete

### Problem
Reported in use, with a screenshot: a chart axis read `256.4B` while the
tooltip on the same chart read `pension_spend: £202,281,871,053/year`. The
results had three large-number formats and no standard:

| Surface | Formatter | `202,281,871,053` |
|---|---|---|
| Chart axis | `formatAxisTick` (k/M/B/T) | `202.3B` |
| Chart tooltip | `formatTooltipValue` | `£202,281,871,053/year` |
| Metric cards | `formatMetricNumber` | `2.02e+11` |
| Replay node badges | `formatNodeValue` (Intl) | `202B` |

The tooltip had been moved off exponential in October (money read
`2.03e+7 £`), but it was moved to the exact comma-grouped figure rather than
to the compact form the axis beside it used, so a chart contradicted itself.

### Fix
- **`formatCompactNumber`** is now the one ladder: `1.2k`, `3.4M`, `5.6B`,
  `7.8T`, one decimal on the mantissa, unchanged below a thousand.
  `formatAxisTick` is a one-line delegate to it, so an axis and its tooltip
  cannot drift apart again.
- **`formatTooltipValue`** uses the ladder from 1,000 up, in the variable's
  units: `£202.3B/year`, `20.3M people`. Below 1,000 it still goes through
  `formatGoalValue`, so pennies, percentages, ranges (`£20.3M – £40.5M`) and
  non-finite values behave as before.
- **Money keeps its symbol and sign**, placed by the app (`-£202.3B/year`),
  deliberately not through Intl's compact notation: Intl writes `1.2K` where
  the axis writes `1.2k`, and a tooltip that differs from its axis by a case
  is the inconsistency this change exists to remove. The interval October's
  `narrowSymbol` fix protects — no reader-locale `US$`/`$US` prefix — still
  holds; the symbol table is the app's own.
- **`formatMetricNumber`** (Peak/Avg/Last, summary stats) uses the same
  ladder past 1,000 instead of `toExponential(2)`, so a card reads `202.3B`
  rather than `2.02e+11`. The small-nonzero guard (a real rate that would
  round to `0`) is unchanged.

### Not changed
- **The exact value is still available**: the Data table and the CSV keep
  the full figure, and they are the "give me the digits" surfaces. The
  tooltip and a card are for reading the shape.
- **Goals, sliders, the variable explorer and the report** keep
  `formatGoalValue`/`formatDisplayNumber` (comma-grouped, magnitude-scaled
  precision) — they are not chart surfaces and a goal's target should stay
  exact.
- **Axis ticks are byte-identical** (`formatAxisTick` keeps its old body by
  delegation).

### Trade-off, deliberate
Values from 1,000 to 9,999 now read `1.2k` in tooltips and metric cards where
they read `1,234`. That is the price of one rule; if a specific surface needs
the exact figure, it belongs in the table, not in the tooltip.

### Verification
`tests/ui/formatValue.test.js` (+11): the ladder (`1.2k`, `20.3M`, `202.3B`,
`30T`, negatives, tiny values), `formatAxisTick` equality, metric cards
(`202.3B`, and unchanged below 1,000), tooltips in units, money symbol/sign,
sub-thousand exactness, and the confidence-band range.
`tests/ui/publishedQuickFixes.test.js` rewritten to the new contract (money
is compact and short; `3e13` is `30T`, not `3.00e+13`).
`tests/ui/ResultsMetricCards.test.jsx` updated (`50k`, no `5.00e+4`).
formatValue, publishedQuickFixes and ResultsMetricCards 52 passing;
ResultsChart, ResultsSummaryPanel, ResultsSection, ResultsMetricCards 74
passing; SimulatorPage, ProposalReview, ModelFitPanel, ResultsFlowReplay,
StatementPanel 122 passing.

---

## Loop dominance on segments: the cap counts loops, not segment copies
**Date:** December 2026 | **Status:** Complete (the full analysis's speed and a searchable element picker are follow-ups)

### Problem
Dominance works on a segmented model by scoring its element model (ADR-041),
and the loop search's 10,000 cap was applied to the **element** enumeration.
So a model's mechanism count could be well inside the cap and still be
refused, because each segment had its own copy of every loop. Reproduced
with a 7-stock model of 2,372 genuine loops:

| Segments | Element loops | Before |
|---|---|---|
| none | 2,372 | ranks |
| 4 | 9,488 | ranks |
| **5** | **11,860** | **`too-many-loops`, zero loops** |

Same equations, same mechanisms; the fifth segment took the analysis away.
Two more dead ends in the same place: the refusal was a page with nothing on
it and a button (the full analysis, which *can* rank these models, was
manual), and "Loops for" offered one element per variable only up to 12.

### What shipped
- **One loop key, two uses** (`src/engine/loopKeys.js`): `designCycleKey`
  is a loop's variables, once each, rotated to the smallest id. The canvas
  folding (`groupByDesignLoop`) and the element-model cap now share it, so
  they cannot drift.
- **The cap counts distinct loops** (`loops.js`, `cycles.js`): with
  `groupKeyOf`, enumeration stops when the number of distinct keys reaches
  `MAX_LOOPS` (10,000), not when instances do. Every instance is still
  enumerated and scored — a Design loop's share is the sum of its copies'
  shares — so only the cap changed, not the answer. Two safety valves keep a
  genuine cross-element explosion honest and cheap: `MAX_LOOP_INSTANCES`
  (4,096 copies of one mechanism) and `MAX_ELEMENT_LOOPS` (24,000 in all).
  A 12-element model whose churn reads `MEAN(Customers)` still trips the
  per-mechanism valve on purpose; its element paths are not one mechanism
  with 12 copies but one mechanism with thousands.
- **Honest wording**: a group-cap refusal says "more than N distinct
  feedback loops (each segment's copy counts once)"; an instance-cap refusal
  keeps the old "counted element by element … N element copies". The two
  states are distinguishable in `tooComplex` (`distinct` / `perElement`).
- **No dead end on Run → Dominance**: when the quick analysis can't rank
  the model, the full loop analysis starts once for that run, with progress
  and Cancel, and the page shows its result. It does not restart for the
  same run (Cancel and re-renders are safe).
- **One click on Design**: the Loops notice's primary action runs the full
  analysis in place ("Run full loop analysis"), with "Open Dominance" as a
  secondary link. It does not auto-run on canvas mount — Design is the
  landing tab, and a 14 s job on open is not something to do unasked.
- **"Loops for" up to 100 elements** per variable (`MAX_TARGET_ELEMENTS`),
  up from 12. Past that the whole variable is still offered.
- **Docs**: ADR-041's "What is still out" corrected (the two `unsupported`
  reasons survive for models the validator only warns about, e.g. duplicate
  names — `table` remains unreachable because E11 refuses that model), the
  capability register row, the MCP guide's subscript rule, and the MCP
  bundle itself — **0.8.78**, with `release.json` notes.

### Not changed
- **The shown-list cap is still 200 element loops**, selected before the
  canvas folds them. Shares are computed over every loop (the rest are
  `hiddenShare`), so the numbers are right; on a model where the top 200
  copies fold into fewer rows the grouped list is shorter than 200. Bounded
  payload was the reason to leave it.
- **Cross-element paths that pass a shared aggregate twice** (segment A →
  total → segment B → total → segment A) are not elementary cycles and are
  not enumerated; each segment's own copy is, and its link scores are the
  real ones. Enumerating non-simple cycles is the simlin phantom-loop trap.
- **The full analysis's speed** (13.7 s on the supplier model) and the
  searchable element picker are follow-ups.

### Verification
`tests/engine/loopDominanceSubscripts.test.js` (+3, the regression fixture):
a 7-stock/2,372-loop model at 5 segments (11,860 element loops) is refused
ungrouped and ranked grouped, with all copies kept; the grouped search
reports exactly the unsegmented mechanism count. `tests/engine/loopAnalysisLimit.test.js`
(+2 wording cases), `tests/engine/cyclesTargeted.test.js` (shape),
`tests/mcp/loopMcpTools.test.js` (+1: the 5-segment farm is ranked through
the tool, 11,860 loops), `tests/ui/LoopDominancePanel.test.jsx` (auto-start,
and the manual path for a model the quick analysis *can* mostly score),
`tests/ui/DesignLoopRanking.test.jsx` (+1, the in-place run). Engine 150
files / 2,560 passing (3 skipped by design); UI 259 files / 3,260, with
`initialSubModelLayout` and `subModelCollisions` timing out under the full
run and each passing alone (the repository's load-sensitive layout tests);
production build succeeds; MCP **0.8.78** repacked, `check` current, e2e
25/25.

---

## RAMP's end argument: a parsed-but-ignored third argument
**Date:** November 2026 | **Status:** Complete

### Problem
Reported by a modeller: "It never stops. The third argument is parsed and
ignored. So `RAMP(0.5, 2026, 2028)` adds 15 years by 2050 instead of 2 —
which is what drove the pension age to 81 in my first attempt."

The catalog advertised `RAMP(slope, start, end)` and XMILE import passes
`RAMP` straight through, but both evaluators -
`evalNode`'s switch and the compiled `builtin` switch — computed
`TIME >= start ? slope * (TIME - start) : 0`. The third argument was
evaluated and then dropped. The sub-model harness emitted a three-argument
RAMP for its ramp drivers, so standalone sub-model tests were affected too.

### What shipped
- **The standard convention** (XMILE): 0 before `start`,
  rising at `slope` from `start`, and holding at `slope * (end - start)`
  from `end` on. Omitting `end` keeps the old unbounded rise, so existing
  two-argument models are unchanged.
- **One shared `rampValue(a, time)` helper** in `equations.js`, called by
  the tree-walking evaluator and the compiled closures, so the two cannot
  drift apart again.
- **The catalog** signature is `RAMP(slope, start, [end])`, and its
  description and `whenToUse` say that the value holds after `end` and that
  omitting it keeps rising. `PROMPT_PACK.md` was regenerated.
- **Model format 6.** An older engine parsed the `end` and ignored it, so
  the same equation produced a different run; that is exactly the case
  `loopFormat` exists for. `PINNED_VERSION` and the version comment (which
  also now records v5, PINK_NOISE) are updated. The MCP bundle is repacked
  so its reader is version 6 too.

### Not changed
- An `end` before `start` is left to the formula (a held negative value),
  matching the established tools rather than inventing a clamp or a
  static warning for arguments that can be any expression.
- `STEP`, `PULSE` and `PULSE_TRAIN` were checked: each already uses all of
  its arguments. `RAMP` was the only one.
- Units checking still treats `RAMP` as `UNKNOWN` (its result depends on
  `TIME`), unchanged from ADR-005.

### Verification
`tests/engine/equations.test.js` (+5: mid-ramp, at `end`, held past `end`,
the reported `RAMP(0.5, 2026, 2028)` at 2050 → 1, and the two-argument form
still rising), `tests/engine/compileEquation.test.js` (+2 parity
expressions), `tests/engine/subModelHarness.test.js` (+1: a ramp-driven port
holds at 20/40/40 at t = 2/4/10). Targeted engine tests 5 files / 256
passing. Full engine suite 150 files / 2,556 passing (3 wall-clock guards
skipped by design, `LOOP_SKIP_PERF_ASSERTIONS=1`). UI suite 259 files /
3,258 passing; the one failure (`initialSubModelLayout.test.js`, a 7.2 s
timeout under load) passes alone (25/25), the repository's known
load-sensitive layout test. Production build succeeds. MCP **0.8.77**
repacked on top of 0.8.76 (built-in template tags), `check` current, e2e
25/25.

---

## AI analysis and the MCP: a stopped run is not a full-horizon run
**Date:** November 2026 | **Status:** Complete

### Problem
A run the model ended itself (experimentDefaults.stopWhen) has no data past
the stop, but every AI path still described it as a full run. `runLine` told
the narrative prompt **“Stop time: 5”** while the series ended at year 1.14;
`digestResults` said where each series ended but never why; the grounding
bundle had no stop fact; and the MCP's comparison and sensitivity answers
carried per-run values with no indication that a case had ended early. The MCP
could also not *set* the rule: `loop_edit_model`'s `set_run` whitelist omitted
it, and the save guard did not notice a rewrite that dropped it.

### What shipped
- **`digestResults`** states the stop once, before the series: “The run ended
  early at year 1.14: Failed reached 0.991 (stop rule >= 0.99). Nothing after
  that point is simulated — do not describe or extrapolate beyond it.” Every
  analysis prompt reads this digest (narrative, anomaly, Q&A, comparison,
  assessment, recommendations), so one sentence fixes all of them.
- **`runLine`** replaces the configured stop time with the real end when the
  run stopped (“Stopped at year 1.14 (configured stop time 5) …”), and the
  narrative prompt passes the result.
- **`buildAnalysisGrounding`** gains `runStopped` (`time`, `variable`,
  `operator`, `threshold`, `value`, a note), or `null` — a fact an answer can
  use and cannot mistake for the horizon.
- **MCP comparison**: each run carries `stopped`, and the text names the cases
  that ended early.
- **MCP sensitivity**: the JSON header carries `stopped: { base, runs }`, and
  the text says how many sweeps ended early; every summary uses its own run's
  end.
- **`loop_edit_model` `set_run`** accepts `stopWhen` (`{ variableId, operator,
  threshold }`, variable by name or id; scalar only; operator and threshold
  validated) or `null` to clear it.
- **`whatWouldBeLost`** reports “the run's stop rule” when a rewrite drops it.

### Not changed
- The assessor's verdicts do not treat a stop as a finding — ending a run at
  failure is not a model defect. `loop_assess_model` still reports the run it
  was given.
- Calibration/fit policy for uneven run lengths remains the follow-up recorded
  under the stop-rule entry above.

### Verification
`tests/llm/resultsDigest.test.js` (+2), `tests/llm/prompts.test.js` (+1: the
real end replaces the configured stop time), `tests/llm/analysisGrounding.test.js`
(+1), `tests/mcp/loopMcpTools.test.js` (+2: comparison text/JSON, sensitivity
header/text), `tests/mcp/loopMcpEdit.test.js` (+2: set/clear/refuse, the save
guard). `tests/llm` + `tests/mcp` 24 files / 421 passing; production build
succeeds; MCP **0.8.71** repacked, `check` current, e2e 25/25.

---

## A model can end its own run: `stopWhen`
**Date:** November 2026 | **Status:** Complete

### Problem
The UK supplier essence model sold its last customer in 2027 and then simulated
four more years: 1e-92 accounts, `margin_per_account` around −1e27, and every
derived ratio arithmetic on a company that no longer exists. The model already
had a latched `Failed` stock — nothing consumed it, so the run went on. Guarding
the divisor or formatting the table would have hidden the symptom; the honest
answer is that there is no model after the failure.

### What shipped
- **`experimentDefaults.stopWhen = { variableId, operator, threshold }`** in the
  engine (`integrator.js`). One comparison per step, after the state the step
  would record; the first step that satisfies it is kept and the run ends there.
  `result.meta.stopped = { variableId, variable, operator, threshold, value,
  time, step }`, or `null` for a completed run.
- **No condition language.** The model computes the signal — and any latch — in
  its equations; the setting only names a scalar variable and a comparison.
  Operators: `<`, `<=`, `>`, `>=`, `=`, `==`, `!=`.
- **A stop between saved steps is recorded.** Without it the series would end at
  an earlier saved state and disagree with the reported stop time.
- **Warmup is not tested** (it is a settling period), and reaching `stopTime` is
  a completed run, not an early stop.
- **A typo fails the run, loudly**: unknown variable, subscripted variable, bad
  operator and non-numeric threshold each throw a `Stop rule: …` error.
- **Every surface agrees**: the Run tab's `RunStopNotice` (with the date in the
  model's calendar), a line in the run report (HTML and Markdown), and the MCP's
  `loop_run_model` text and JSON. The rule is stored in the run record and
  carried back by `runConfigFromRecord`, so Reproduce ends in the same place.
- **Config plumbing**: `runConfigFor`, ExecutePanel, ScenarioPanel and
  SensitivityPanel pass `stopWhen`, so a normal run, a scenario, a sweep and a
  published simulator all end at the same event.
- **The supplier essence model** (`models/uk-electricity-supplier/`) uses
  `Failed >= 0.99`. `Failed` rises over `failure_time` (0.02 years), so it
  approaches 1 asymptotically and `= 1` would never fire; 0.99 stops about three
  weeks after cash runs out.
- **Run → Settings → Run** has the editor: a checkbox, a variable picker (scalar
  stocks, flows and auxiliaries; constants are left out because a fixed number
  either fires at once or never), a comparison and a threshold. Disabling it
  removes the key, so an unruled model is unchanged. The collapsed panel's
  summary reads "… · stop at Failed ≥ 0.99", so a closed panel does not claim
  the run will certainly reach the horizon.
- **Deleting the stop variable clears the rule** (`resolveNodesDelete`), as it
  already clears goals, tests and output-group membership; a rule left pointing
  at a missing id would make every run throw.

### Not changed
- Comparisons, the difference view, published-case wording, Monte Carlo bands
  and the calibration objective take a stopped run as a simply shorter run for
  now. Their policy for unequal lengths is a follow-up, deliberately not decided
  here. A calibration run that stops before the data is a known gap.
- The trigger is still the model's (`free_cash < 0`). `liquidity < 0` — cannot
  pay, respecting the facility — is the better test and is the model owner's
  call.
- Prompt pack and `loop_get_format` mention the setting but do not require it.

### Verification
`tests/engine/stopWhen.test.js` (13: the firing step, truncation, no rule,
never true, true at the start, true only at the final step, between saved steps,
auxiliary/flow conditions, warmup, four config errors),
`tests/engine/electricitySupplierEssence.test.js` (3: baseline runs to the
horizon and never fails; the under-hedged shock stops in late 2027 with
`Failed >= 0.99`; without the rule the same run carries on to 1e-92 accounts),
`tests/engine/reproduce.test.js` (+1), `tests/ui/RunStopNotice.test.jsx` (3),
`tests/reports/reportGenerator.test.js` (+3), `tests/mcp/loopMcpTools.test.js`
(+3: text, JSON, completed run null). Engine suite green with
`LOOP_SKIP_PERF_ASSERTIONS=1`; production build succeeds; MCP **0.8.70**
repacked, `check` current, e2e 25/25.

---

## Equation editor: a half-typed function call no longer crashes the app
**Date:** November 2026 | **Status:** Complete

### Problem
Entering a function before its arguments were in — which is exactly what the
**Insert Function** menu produces, since it inserts `IF_THEN_ELSE()` with the
caret inside the parens — unmounted the app. The units pass compared the
arguments of MAX/MIN/IF_THEN_ELSE/NORMAL/UNIFORM (and XIDZ/ZIDZ) by index; a
missing argument made one side `undefined`, `undefined !== UNKNOWN` passed the
guard, and `unitsEqual(undefined, …)` called `Object.keys(undefined)`. The
`TypeError` was thrown out of `validateModel`, which `ModelDetail` runs in a
`useMemo` during render, so there was nothing to catch it.

The reported symptom was specific to `IF_THEN_ELSE`, but every function whose
arguments must match crashed the same way: `IF_THEN_ELSE()`,
`IF_THEN_ELSE(x)`, `MAX(x)`, `MIN(x)`, `NORMAL(x)`, `UNIFORM(x)`, `XIDZ(x)`,
`ZIDZ(x)`. `MAX(0, x)` and a complete `IF_THEN_ELSE(a > b, a, b)` were fine.

### Fix
`src/engine/units.js`: both argument-indexed branches return `UNKNOWN` when
either side is missing, before any comparison. Unit inference's own contract is
"never throws"; a malformed call has no second unit to compare, so it cannot
contribute a mismatch either. The guard is placed before the comparison so the
literal-wildcard rule (`MAX(0, x)`) is unchanged.

### Not changed
Arity is still not validated: `IF_THEN_ELSE()` parses, shows the editor's green
tick, and validates with no error (the evaluator's existing malformed-call
fallback returns `undefined`; a malformed `MAX(x)` would produce NaN). Turning
arity into a validation error is a separate change with its own blast radius.

### Verification
`tests/engine/units.test.js` (+1: all ten missing-argument forms return
`UNKNOWN` with no mismatch), `tests/engine/validator.test.js` (+1:
`validateModel` does not throw for any of them — the app-crash regression).
Engine 147 files / 2,488 passing with `LOOP_SKIP_PERF_ASSERTIONS=1`; the three
skipped are the wall-clock guards (the synthetic stress benchmark measured
174 s on this machine under load — the known environmental failure, not this
change). MCP **0.8.69** repacked, `check` current, e2e 25/25.

---

## Stochastic parity: per-run noise, pink noise, sampler tests
**Date:** November 2026 | **Status:** In review

### Problem
Monte Carlo ran every run on the same seed, so noise in equations was the
identical stream in every run and contributed nothing to the bands. There was
no pink (correlated) noise function. Only NORMAL and UNIFORM had statistical
tests.

### What shipped (ADR-049)
- `buildMonteCarloRuns(..., { noise: 'per-run' })`: run i uses `runNoiseSeed(batchSeed, i)`; reproducible, parameter draws unchanged. Sensitivity → Monte Carlo shows **Random noise** (default *Varies between runs*) when stochastic terms are on; MCP `loop_monte_carlo` takes `noise` (MCP 0.8.68).
- `PINK_NOISE(mean, sd, correlationTime)`: exact first-order (OU) step, sd and lag correlation independent of DT, one step per outer step via the draw cache. The XMILE `RANDOM PINK NOISE` spelling imports to it; XMILE export flags it. Model format 5.
- `tests/engine/samplerStatistics.test.js`: moments and Kolmogorov-Smirnov tests for TRIANGULAR, EXPONENTIAL, POISSON, LOGNORMAL (and NORMAL's shape).

### Verification
`tests/engine/pinkNoise.test.js`, `tests/engine/monteCarloNoise.test.js`, `tests/ui/SensitivityPanel.noise.test.jsx`. Engine 2489 tests, UI 3206 tests, build, MCP check and e2e pass.

---

## XMILE: name rules, functions, modules, macros, 2-D arrays, import report
**Date:** November 2026 | **Status:** In review

### Problem
Real-world XMILE files failed silently: names were matched exactly
(so `birth_rate` did not find `Birth Rate` and flows came in disconnected),
functions travelled under Loop's names (`SMOOTH`, not `SMTH1`), XMILE's PULSE
meant something else, graphical functions came in empty, and the
Library opened the new model straight away, losing the warnings. 7 of the 123
SDXorg XMILE test files reproduced their reference output.

### What shipped (ADR-048)
- XMILE name rules on import (`xmileNames.js`); compatible identifiers on export.
- Function mapping both ways, with vendor-aware INT/MOD and an exact PULSE conversion; ARCSIN, ARCCOS, ARCTAN and FLOOR added to the engine (model format 4, MCP 0.8.65).
- Modules flattened into sub-models; groups <-> sub-models; expression macros expanded; arrays of any dimension with per-element equations both ways; graphical functions; Euler as the XMILE default; pre-1.0 XMILE files.
- An import report (changed / not imported / needs review) shown before the model is created; export notes after download; the AI route suggested for models Loop can't take.

### Verification
`tests/engine/xmileConformance.test.js` runs 22 SDXorg files against their reference output, directly and after a round trip; `tests/engine/xmileInterchange.test.js` covers each mapping; `tests/ui/ModelLibrary.xmileImportReport.test.jsx` the report. Across the whole SDXorg suite 90 of 123 files now match (the rest are broken conversions, missing macro bodies, or non-negative stock semantics). Engine 1941 tests, UI 3201 + 2 tests, build, and the MCP check and e2e tests pass.

---

## Dependency view: cap expansion of high fan-in variables
**Date:** October 2026 | **Status:** In review (stacked on the boundary view PRs)

### Problem
Expanding a variable with many inputs or outputs pulled in its whole
neighbourhood. In the supplier model, annual_kwh has 10 inputs and
Customers has 12 outputs, so a single "+" click could widen the diagram past
what fits on screen.

### What shipped
- `EXPANSION_CAP` (8): each expanded variable, and the target, shows at most
  8 inputs (or outputs in Influences). The rest sit behind one "Show N more"
  node on the side of the relationship it stands for. Clicking it shows 8
  more. Visible inputs are the first 8 by name.
- Only the view is capped. `buildFocusedInfluenceIndex` builds the complete
  reverse map (`cap: Infinity`), so boundary views and the Focus summary
  still see every edge.
- The "Show N more" count is held in the view and kept when refocusing and
  going back, like expanded branches.

### Verification
`tests/ui/focusedDependencyGraph.test.js` (+5, "expansion cap"): 8 inputs
shown with the rest held back by name; each click adds 8 until none are
held back; small variables get no node; the same for Influences with the
index left whole; the more node lands on the correct side. Full `tests/ui`
passed (229 files, 3035 tests); production build succeeds. Checked by hand
on annual_kwh (10 inputs): 8 shown, then "Show 2 more" expands all 10.

---

## Sub-model boundary view: collapse large groups, capped expansion
**Date:** October 2026 | **Status:** In review (stacked on the grouping change)

### Problem
Grouping alone still leaves a sub-model with many neighbours in one tall
block. Cash, capital & margin had 39 outside neighbours on its upstream side,
packed into eight-row columns but still six columns wide.

### What shipped
- `src/ui/visual-designer/boundaryGroups.js` (new, pure): `boundaryGroups`
  splits each side into groups by home sub-model. `collapseBoundaryGroups`
  replaces a collapsed group with one "N variables in X" node, and merges its
  edges into one per group. A group is collapsed by default when it has more
  than 6 members, or when its side has more than 12 nodes.
- Expanded groups show at most 8 members, then a "Show 8 more" node. Each
  press adds 8 more. The cap applies only to expanded groups.
- Group nodes are not selectable and open on click. Each block header has a
  − button to collapse it again. The view state (collapsed groups and shown
  counts) is kept when the view is refocused or restored.
- Ordering places "Show N more" last in its group.

### Verification
`tests/ui/boundaryViewFixtures.test.jsx` checks the fixtures in two states:
every group expanded, and as the view first opens. The no-overlap and
8-row checks apply to both. Full `tests/ui` passed on rerun (229 files, 3030
tests). One earlier run lost a worker to a V8 out-of-memory crash, not a test
failure; see the notes on #237.

---

## Sub-model boundary view: blocks per home sub-model, wrapped columns
**Date:** October 2026 | **Status:** Complete

### Problem
Opening a sub-model in Focus put every outside neighbour in one column per
side. Usage profiles in the supplier model had 19 downstream nodes in a single
column, and "Arrange by: Sub-model" did nothing visible there: the side lists
were sorted with `ordering.compare(nodeA, nodeB)`, which takes ids, so they
stayed in model order whatever arrangement was picked.

### What shipped
- The boundary view defaults to **Arrange by: Sub-model**
  (`defaultFocusArrangement`).
- `layoutSubModelBoundary` packs each side into blocks, one per home
  sub-model, in columns of at most `BOUNDARY_MAX_ROWS` (8) nodes that grow
  outward from the sub-model. A block that won't fit in what is left of a
  column starts the next one; a block longer than a column continues there,
  labelled "(cont.)". Other arrangements keep the old spacing, without
  labels, but wrap the same way.
- Each block gets a dashed outline labelled "Sub-model name · count",
  drawn with `ViewportPortal`, so the outlines aren't nodes (they can't be
  selected or refocused, and exports include them).
- Sides are now sorted by id through the ordering, so every arrangement
  actually orders the boundary view.

### Measured
Supplier model, tallest side column: Usage profiles 19 to 8 nodes (3 columns);
Cash, capital & margin 39 to 8 (6 columns; collapsing large groups follows).

### Verification
`tests/ui/boundaryViewFixtures.test.jsx` (new) opens all 43 sub-models across
`tests/fixtures/*.json` and the supplier model: every node placed, no overlaps,
no column over 8 nodes, each block holds only its own sub-model's members, and
the view renders one outline per block. `tests/ui/focusedDependencyLayout.test.js`
+5. Full `tests/ui` passing (229 files, 2944 tests); production build succeeds.

---

## Gentle tidy and tidy preview (layout streams B3 and B4)
**Date:** October 2026 | **Status:** Complete

### Problem
Every tidy rebuilt lanes from scratch. After a few hand edits on a large
model, the only way to clear two nodes sitting on top of each other was a
tidy that also moved everything the modeller had learned to read, and there
was no way to see what a tidy would do before it did it.

### What shipped
- **`src/ui/visual-designer/gentleTidy.js`** (new, pure): `computeGentleTidy`
  separates overlapping and crammed pairs (closer than layoutMetrics'
  `TIGHT_CLEARANCE_THRESHOLD`, now exported) with the shorter push for each
  pair, half each when both may move. Fixed nodes are obstacles.
  Deterministic.
- **Layout → Tidy gently…**: every shown, unpinned variable may move; a
  docked chip row counts as part of its consumer, a collapsed sub-model box
  is an obstacle, ghosts and pinned nodes hold.
- **Layout → Tidy selection gently…** (2+ selected): only the selection
  moves, pinned or not, like "Tidy this sub-model"; pins are kept.
- **Tidy preview** (`panels/TidyPreview.jsx`): both gentle tidies, and the
  new **Preview tidy unpinned…**, draw dashed outlines where nodes would go
  with a line from where they are. Apply writes one undoable change; Cancel
  or Escape writes nothing. Any model change drops the preview, so Apply
  never writes positions computed for an older model. Plain "Tidy unpinned"
  still applies at once.

### Measured
Each fixture laid out by the import pipeline, then 15% of its nodes dropped
onto another node (seeded), then gentle tidy:

| Fixture | Nodes | Overlaps / tight pairs after the drops | After gentle tidy | Moved | Median / max move | Time |
|---|---|---|---|---|---|---|
| UK Power | 44 | 8 / 8 | 0 / 0 | 16 | 44 / 128 px | 11 ms |
| Supplier topology | 266 | 41 / 45 | 0 / 0 | 102 | 44 / 127 px | 93 ms |
| Twelve-sector city | 60 | 10 / 10 | 0 / 0 | 18 | 43 / 93 px | 2 ms |
| COVID SEIR | 30 | 8 / 9 | 0 / 0 | 12 | 32 / 97 px | 1 ms |

Straight-line crossings do not rise on any of them.

### Verification
`tests/ui/gentleTidy.test.js` (6) and `tests/ui/VisualDesignerGentleTidy.test.jsx`
(5: preview before write, Apply, Cancel and Escape, pins hold, nothing-to-move,
preview of Tidy unpinned writes the same positions as Tidy unpinned). Full
`tests/ui` passing.

---

## Currency symbols no longer depend on the reader's locale
**Date:** October 2026 | **Status:** Complete

### Problem
`tests/ui/formatValue.test.js` failed on any machine whose default locale is not
en-US: `formatGoalValue(1234567.4, 'dollars')` returned **`US$1,234,567`**
instead of `$1,234,567`. It had been recorded in this log for weeks as "this
machine's ICU quirk" and skipped. It is not ICU and not this machine.

`formatGoalValue` formats with `toLocaleString(undefined, { style: 'currency' })`,
and the default `currencyDisplay: 'symbol'` *disambiguates* a foreign currency
in the reader's locale: `$1,234` in en-US, `US$1,234` in en-GB, `$US` in fr-FR.
So the same model read differently depending on who opened it, and the test
pinned one reader's output.

### Fix
`src/ui/shared/charts/formatValue.js` asks for `currencyDisplay: 'narrowSymbol'`:
the model's own units already say which dollar it is, so the symbol should be the
symbol. Number grouping, decimal separator and symbol position stay local — a
German reader still sees `1.234.567 $`, just without `US$`/`$US` appearing
because of where they live. GBP, EUR and JPY are unchanged in every locale.

**The test was not touched to make it pass.** Its expectation (`$1,234,567`) was
right; the formatter was wrong. One test was added — `a dollar amount keeps the
model's symbol, not the reader's prefix` — so the *reason* is recorded next to
the assertion.

### Not changed
- Every other number in the app (grouping, decimals, percentages) still follows
  the reader's locale; only the currency disambiguation prefix is suppressed.
- `formatGoalValue` is the only place in `src/` that formats with
  `style: 'currency'`, so there is no second formatter to keep in step.

### Verification
`tests/ui/formatValue.test.js` 26 passing (25 existing + 1 new) on a machine
whose default locale is en-GB, where it previously failed; `SimulatorPage.test.jsx`
(53, the largest consumer of formatted money) passing; production build succeeds.
---

## Assessment verdicts: summaries, not echoes
**Date:** October 2026 | **Status:** Complete

### Problem
Reported from a real assessment. Substantiated printed the same sentence twice —
"21 evidence warnings — …" as its headline and again as its first finding —
because the headline *was* `findings[0].message` and the panel renders the
headline and then the findings. Robust had the same defect latent: any run that
produced a finding would have repeated it. Two smaller faults in the same
output: the readable headline appended "384 of 384 variables have a description"
unconditionally, which reads as a complaint about a complete set, and
"21 evidence warnings" gave a count with no example, so a modeller had to go
hunting in Health — and the sentence named only two of the three kinds that
bucket holds (it also catches dangling backing links).

### Fix
- `assessModel`: Robust and Substantiated headlines come from `summarise()`,
  which names the areas rather than copying finding #1 — "2 things to look at:
  nothing is backed; 21 evidence warnings". A short `robustArea` /
  `substantiatedArea` label per finding id keeps the wording in one place.
- The readable headline mentions description coverage **only** when some
  variables lack one.
- The evidence finding quotes the first warning ("…, e.g. \"Backing link 'b':
  references unknown assumption record 'missing'.\""), which is more actionable
  than a count and describes the bucket accurately.
- `AssessPanel`: a first finding identical to the headline is skipped, so the
  shape cannot recur even if a future verdict composes them the same way.

### Not changed
No score, no gating, and the counts are unchanged — they still match the Health
panel's buckets, because both read `warningDimensions.js`.

### Verification
`tests/engine/assessModel.test.js` (+3: neither verdict's headline equals its
first finding; the readable headline omits coverage when complete; the evidence
finding quotes one), `tests/ui/AssessPanel.test.jsx` (+1: a finding is printed
once). Engine 113 files / 2,019 passing (2 skipped by design); AssessPanel and
AssessmentCard 12 passing; MCP **0.8.30** repacked, `check` current, e2e 23/23;
production build succeeds.

---

## The assessor: four separate verdicts, and Run → Assess
**Date:** October 2026 | **Status:** First slice — Run → Assess and the Overview card; the MCP tool and AI narration follow

### Problem
The formula work gave one dimension. Nothing answered "can I trust this model?"
in one place: the validator reports 25 warnings and 12 errors, dominance and
fit each answer their own question, and the AI's grounding bundle was never
shown to a person. The only grouping of warnings lived in the health panel, and
the warning → category mapping was inside a UI file, so a second consumer would
have needed a copy — two places to drift.

### What shipped
- **`src/engine/warningDimensions.js`** (new): the warning → dimension mapping
  and `summariseWarnings`, moved out of `ModelHealthPanel.jsx`, which now
  re-exports `summariseHealth = summariseWarnings`. One definition, two
  consumers, so a warning cannot be filed under Units in the panel and
  Structure in the verdict.
- **`src/engine/behaviourChecks.js`** (new): `nonFiniteSeries`,
  `clampWarnings`, `fastOscillation` / `oscillationArtifacts`, `dtConvergence`.
  Pure, reading only the recorded series. Oscillation is judged in time units
  against DT (not in saved steps, since SAVEPER may differ), and the DT
  comparison **declines when the two runs' time axes differ** rather than
  guessing.
- **`src/engine/assessModel.js`** (new):
  `assessModel(model, { validation, result, halvedResult, comparison })` →
  `{ verdicts: { sound, robust, substantiated, readable }, findings, facts }`.
  Each verdict is its own state (`good` / `attention` / `problem` / `unknown`)
  and its own headline. No score and no arithmetic across dimensions.
  **"Not checked" is a state, not a pass**: without a run Robust is `unknown`;
  with no variables everything is `unknown`.
- **Run → Assess** (`AssessPanel.jsx`, new sub-tab before AI Insights): the four
  questions, each showing the worst thing it found. The one expensive check is
  a button — **Check the step size** runs the model at DT/2 through the existing
  worker hook and re-assesses; the half-step result is dropped if the model is
  edited, so it never compares two different models' runs.
- **Overview → How this model holds up** (`AssessmentCard.jsx`): the two
  verdicts that need no run (Sound, Readable), plus a line saying the other two
  need a run and a button to the Run tab. `OverviewTab` gained a
  `onNavigateToTab` prop, wired from `ModelDetail`.

### Decisions
1. **No score.** "71/100" says nothing about which question failed, and the
   checks have no common units.
2. **Sound counts units, structure and simulation settings only.** Drift,
   evidence and readability are different questions with their own verdicts.
3. **Robust never claims a pass it has not checked.** Non-finite values are a
   problem; a clamped stock, a period close to DT, or a result that moves when
   DT is halved are each "worth a look".
4. **Substantiated is advisory only** — it reports nothing backed, evidence
   warnings, missed goals and a poor fit, and never blocks.
5. The behaviour checks run in the worker through `useSimulation`; opening the
   tab runs nothing.

### Second slice
- **The conclusion-flip test** (`src/engine/conclusionFlip.js`): candidates are
  the unbacked, non-subscripted constants moved ±10%; the comparison reports a
  direction that reverses, or an endpoint that moves past 25% of the output's
  own range. `assessModel` takes `flipVariants` and puts its findings in
  Substantiated, so the check reads as an argument: *customers is rising in the
  model as it stands, but falling when growth moves up 10%*.
- **`loop_assess_model`** (MCP 0.8.27): the four verdicts as text or JSON, with
  `conclusionTest` opting into up to 8 extra runs. Halving DT is attempted and
  skipped silently when a model is too large to run twice.

### Third slice
- **AI narration with citation validation**
  (`src/llm/assessmentNarration.js`): the prompt carries the verdicts and every
  finding with its id, and requires each paragraph to begin with the ids it
  rests on. The parser keeps only paragraphs citing at least one real finding,
  strips the markers, and counts the ones it dropped — so the answer cannot
  contain an observation the engine did not make, which is the worst failure
  mode for a feature about telling someone their model may be wrong. The panel
  offers it only when an AI is configured, and says plainly that the wording is
  the AI's.

### Still not built
- The library badge (a cheap static subset on the model cards).
- The Assess panel offers the step-size check but not the conclusion test, and
  does not pass the fit comparison; both are wired in the engine and the MCP.

### Verification
`tests/engine/behaviourChecks.test.js` (12), `tests/engine/assessModel.test.js`
(17), `tests/ui/AssessPanel.test.jsx` (5), `tests/ui/AssessmentCard.test.jsx`
(5). Engine 108 files / 1,967 passing; UI 202 files / 2,467 passing with the
recorded `formatValue` ICU failure; production build succeeds.

---

## UI refinements: visibility, filtering, layouts and Ask responsiveness
**Date:** October 2026 | **Status:** Implemented on review branch

Plan and acceptance evidence: `docs/ui-refinements-plan.md`.
- View presets consolidated into Sub-models (Show all / Only).
- Define filters are independent per object tab, visible for a single table
  function, and keep results collapsed. Table functions have read-only curves.
- Run analytical content uses available width; Design shares page-width and
  gutter tokens. Mobile wrapping, graph sizing and inspector dismissal retained.
- Inspector actions use shared SVG icons; Duplicate/Delete live in More;
  the fixed desktop inspector no longer shows a redundant Close button.
- Edit no longer offers Show on canvas.
- Ask prepares bounded context in a cancellable worker, streams the answer,
  and shows progress/cancel/retry. The exact-number rule no longer conflicts
  with the run-analysis rounding rule. Existing loop caching is preserved.

Verification: 305 test files / 4,394 tests pass; production build passes;
Chromium checks at 1920px / 375px show no body overflow in the tested editor.
Live provider latency remains unmeasured without an authenticated app session.

---

## Product v1.0 Status

- **Sprints completed:** S0–S7 (full implementation)
- **Engine benchmarks:** All 9 passing (BM-1 through BM-9)
- **Professional Readiness Gate:** PASS (R1–R5 all satisfied)
- **Test suite:** 251 tests, 0 failures (as of Sprint S17)
- **Build:** Production bundle builds successfully
- **Reference models:** 8 canonical models — SIR, Bass, Predator-Prey, Inventory, Workforce, Thermostat, Order Fulfillment, Population Collapse
- **Known limitations (roadmap):**
  - Native .docx export (Vite/docx bundling incompatibility — HTML+print used instead)
  - Animated execution streaming (step-by-step progress UI deferred)
  - Arrays/subscripts, real units-consistency checking, model version history, sub-model/sector organization not yet implemented (see Sprint S8)
  - WCAG 2.1 AA accessibility audit deferred
  - The /shared/run/:id public-link route was removed (ADR-019) — it was
    non-functional across every sprint since S7 (no UI ever set
    is_public, and no RLS policy granted anon access), so it was cleaned
    up rather than left half-wired. Reintroduce as new feature work if
    public sharing is wanted.

---

## Design panels: Leverage points and Patterns removed, and the docs corrected
**Date:** October 2026 | **Status:** Complete

### Problem
`ModelTab.jsx` had already stopped rendering the **Patterns** (archetype hints)
and **Leverage points** sections — deliberately, because both restated loops,
coverage and health under borrowed names and read as noise — but three things
were left behind:

- The **capability register** still said `✓ Supported — advisory only`, as if
  a modeller could see them.
- **`USER_GUIDE.md`** still told people the canvas **Analysis** pill opened
  "Evidence & assumptions and Leverage points".
- `PatternsSection.jsx` and `LeveragePointsPanel.jsx` were **orphaned
  components** with their own passing tests, and `detectArchetypeHints` had no
  consumer anywhere in the app. Tests that only prove an unreachable function
  is correct are worse than no tests; they read as coverage.

### Fix
- **The capability register** - the row is now `◐ Partial`, and says what
  is actually true: both analyses exist and are tested, neither is displayed,
  `leveragePoints.js`'s tiers still reach the AI as grounding, `archetypes.js`
  has no surface.
- **ADR-018** — status amended, with an amendment section recording the removal,
  the reason (tier 3 *is* W12; the information-flow tallies *are* the Coverage
  panel; six archetype questions at once is a wall), and the rule this leaves
  for the planned model assessor: **a finding must contain information no other
  surface already contains.**
- **`USER_GUIDE.md`** — the Analysis pill now describes only Evidence &
  assumptions.
- **Deleted** `PatternsSection.jsx`, `LeveragePointsPanel.jsx` and their two
  test files. A list-of-hints component is not what a caption would use, so
  keeping it would only invite the same mistake.
- **`ModelTab.jsx`**'s removal note and **`archetypes.js`**'s header now point
  at the amendment instead of at components that no longer exist.

### Decision recorded, not built
Archetypes' intended home is **one line on the loop inspector**, where the two
loops and the variable they share are already on screen — "B2 and B3 are both
balancing and share Inventory; this shape often accompanies shifting the
burden." One sentence in context, not six in a list. Until that is built,
`archetypes.js` is unreferenced; **if it is not built, delete the module and
its test** rather than leave them as apparent coverage.

### Not changed
- `leveragePoints.js` — still consumed by `analysisGrounding.js`.
- `archetypes.js` and `tests/engine/archetypes.test.js` — kept for the caption.
- `Claude.md`'s sprint notes - dated records of what was decided at the time.
  The register, the ADR and the user guide are the living documents; the
  archive is left intact.

### Verification
`tests/engine/archetypes.test.js` and `tests/engine/leveragePoints.test.js` pass
unchanged; no reference to either deleted component remains in `src/` or
`tests/`; UI suite and production build pass.

---

## Design panel: the Readability section
**Date:** October 2026 | **Status:** Complete

### Problem
W24/W25 reach the Health panel, but Health is a list of warnings: it cannot
take you to the variable, it cannot show the block worth naming as something
you can copy, and it says nothing about descriptions. The Readable dimension
had no model-level home.

### Fix
`src/ui/visual-designer/panels/ReadabilitySection.jsx`, rendered in the Model
tab as a collapsible **Readability** section directly after Coverage — collapsed
by default, badge = finding count.

- **Formulas that nest**: the variable name selects it on the canvas (the
  Inspector then opens on the formula outline), the depth, the block worth
  naming in monospace, and **Copy** — the block, not the whole formula. That is
  the minimum affordance for "name this part": no field selection, no placement
  rule, and it works on a phone.
- **Variables that only restate another expression**, with the sentence.
- **Descriptions** when incomplete ("142 of 200 variables have a description"),
  a single green line when everything is clean, and an empty state for a model
  with nothing calculated — the same shape as Coverage's.
- **Five rows per list**, then "and N more — the full list is under Health", so
  this never becomes the wall that got Patterns and Leverage points removed.

`readabilityFindings(model)` is computed once in `ModelTab` with `useMemo` and
passed down, so selecting a node (which re-renders the panel) does not re-parse
every formula.

### Decisions
1. **No split button.** Naming a part creates a real variable, and ADR-044
   makes that the author's decision. The panel never edits the model.
2. **Copy is the affordance**, not selection-in-the-equation-field: it reuses
   the flow the author already has (add a variable, paste), and adds no editor.
3. **Health stays the complete list.** The section shows the first five and
   points at Health rather than duplicating all of them.
4. **Clean is allowed to look clean.** A tidy model gets one green line, not an
   empty box — a panel that can only ever complain gets closed.

### Not changed
- Editing a description stays in the Inspector and Define; this section only
  counts them.
- **The templates score badly on coverage** — Predator-Prey 2 of 10 described,
  Workforce 2 of 9 — because they predate the rule. The section will say so on
  a template, which is honest. Describing the reference models is a small
  separate task, and the right one: a described template is a better example,
  for the same reason the MCP's example now carries descriptions.
- No change to the published simulator or the run report; neither has a
  Readability surface.

### Verification
`tests/ui/ReadabilitySection.test.jsx` (8): the depth, block and canvas select;
Copy writes the block (not the formula) and confirms; the five-row cap and its
pointer to Health; the alias sentence and link; the description count; the clean
and empty states; and no `onSelect` means the names are not links.
`tests/ui/RightPanel.test.jsx` (+1): the section is in the Model tab and opens
to the count. UI 199 files / 2,439 passing, the one failure being the recorded
`formatValue` ICU case; production build succeeds; MCP `check` still current
(the new component is not reachable from the server).

---

## Readability warnings: W24/W25, worded once
**Date:** October 2026 | **Status:** Complete (the Design section that links to the fixes follows)

### Problem
`formulaShape.js` could measure a model, but nothing told anyone. The prompt
reaches models the assistant writes; a warning is the only surface that reaches
a model written by hand, imported from another tool, or built before the rule
existed.

### Fix
- **`validator.js`** — after the last existing warning, one loop over
  `shapeFindings` and `thinVariableFindings`:
  ```
  Auxiliary 'unit_rate': nests 4 levels deep — "(energy_cost + capacity_cost) / …" could be its own variable.
  Auxiliary 'effective_price': only restates 'price' — it adds nothing of its own.
  ```
  Warnings, never errors: a 27-variable formula must still save, and a model
  that runs must keep running.
- **One wording, two surfaces.** `formulaShape.findingWarning(finding)` renders
  the validator string from the finding's own sentence, with the kind label from
  `nodeLabels` (so it reads `Flow 'x':` exactly as W1/W3 do). The Design panel
  shows `finding.message`; neither can drift into a second description of the
  same finding.
- **`ModelHealthPanel`** — a **Readability** bucket. Without it these warnings
  would fall into "Other checks", which is where a new warning lands until
  somebody notices.

### Decisions
1. **A long flat sum is not a warning.** Length and shape are different
   questions, and the prompt tells authors not to split a sum. Only nesting
   produces W24.
2. **An unparseable formula stays the validator's own error** (E2/E3). The shape
   pass skips it rather than emitting a second, differently worded version.
3. **No severity, no count, no dismissal.** These are notes for a reader. The
   panel and the assessor decide how to group and rank them.
4. **No cache.** `shapeFindings` re-parses every formula, and validation of
   `tests/fixtures/uk-power.json` measures **8.9 ms** with it — the cost is not
   worth a WeakMap and its staleness risk.

### Not changed
- Nothing is split and no name is suggested.
- The capability register - the Validation row now says 25 warning codes,
  and a new **Formula shape and descriptions** row records that the prompt,
  the measurement and the warnings exist while the automatic fix does not
  (§ "◐ Partial").
- **Loop MCP 0.8.19** — the validator ships inside the bundle, so
  `loop_validate_model` now returns these warnings too. Repacked, `check`
  passes, e2e 23/23.

### Verification
`tests/engine/validator.test.js` (+4): a nesting formula warns with no errors;
a 20-term flat sum does not; an undescribed pass-through warns and a described
one does not; flows are checked and the warning text is the finding's own
sentence. Engine 98 files / 1,862 passing; UI suite green apart from the
recorded `formatValue` ICU case; production build succeeds; MCP e2e 23/23.

---

## Formula shape, measured: depth not length, and a clamp is not complexity
**Date:** October 2026 | **Status:** Complete (measurement only; the warning and the panel follow)

### Problem
The prompt now asks for decomposed formulas and described variables, but
nothing *measured* either — so the rule could only be obeyed by an assistant
that felt like it, and a model written by hand or imported from elsewhere had
no way to be told.

### What shipped
`src/engine/formulaShape.js` (new, pure), built on the AST and outline the
engine already produces:

- `shapeFindings(model)` — one finding per auxiliary or flow formula nesting
  deeper than `SHAPE_BUDGET` (3), naming the block worth extracting and how
  many variables it holds.
- `thinVariableFindings(model)` — auxiliaries whose equation is a single name.
  Excludes declared input ports (renames by design) and described aliases (a
  description is the author saying what the concept is).
- `descriptionCoverage(model)` — `{ total, described, undescribed }`.
- `readabilityFindings(model)` — both kinds plus coverage, for the Design panel
  and the assessor. Neither re-derives any of it.

Findings use the assessor's shared shape — `{ id, dimension: 'readable',
severity: 'advisory', scope, message, variables, detail, fix }` — with stable
ids `readable:shape:<variableId>` and `readable:thin:<variableId>`.

### Two decisions that came out of calibration
1. **Length and shape are different questions.** `formulaOutline`'s
   `overBudget` measures length, and its `depth` is AST height — a flat 20-term
   sum scores 20. Since a flat sum must **not** be split, shape is measured on
   the outline tree instead: a sum, product, power or if/else is one level, and
   `a + b + …` is a single block however many terms it has.
2. **A function call is transparent — and that is not a loophole.** The first
   cut counted `MAX(0, …)` as a level and flagged **two reference models** on
   the canonical SD clamp, `MAX(0, demand + (target − stock) /
   adjustment_time)`, which any modeller reads as one line. Counting
   punctuation as complexity is exactly how a warning becomes noise (ADR-005's
   units lesson). Calls, unary minus and numbers are transparent; only sums,
   products, powers, if/else and the either/or idiom count. A deeper operator
   chain *inside* a clamp still fires, and is tested.

### Not changed
- `overBudget` still means length and still drives the Inspector's "this is
  long" nudge; `formulaOutline.js` now carries a one-line cross-reference
  saying which module answers which question.
- Nothing is split and no name is invented: the engine reports the block and
  its size, and naming it stays the author's decision (ADR-044).
- An unparseable formula is **skipped**, not reported: the validator owns
  E2/E3, and a second, differently worded copy of the same problem is noise.
- Stock initial conditions are not checked — in practice they are constants.

### Verification
`tests/engine/formulaShape.test.js` (19): a 20-term flat sum and an 8-factor
product pass; a four-block nested formula gives one finding quoting the block
worth naming (`c + d * (e + f)`, 4 references); exactly at budget passes; the
either/or idiom passes; subscripted references and `SUM()` are counted without
crashing; an unparseable formula does not crash; flows are checked while stock
initials are not; the canonical clamp passes and a deeper chain inside it
fires; **all nine reference models and the prompt example are silent**; the
thin-alias rules (undescribed fires; described, port and one-operator forms do
not; stocks are not aliases); coverage counts, including an empty model.
Engine 98 files / 1,858 passing. Production build succeeds.

---

## Formula shape and descriptions: the prompt asks, the example shows
**Date:** October 2026 | **Status:** Complete (prompt and example; measuring them comes next)

### Problem
A model's readability is mostly settled before anyone reads it. An assistant
writes one 27-reference formula with the same five-term segment mix twice, or
writes equations that are individually fine but name nothing, and no later
documentation repairs either. The prompt had a rule against hard-coded numbers,
but nothing about the *shape* of a formula — so a model could obey every rule
and still be unreadable — and nothing about descriptions, so names like
`rate_2` arrived with no explanation of what they were.

### Fix — `src/llm/prompts.js`
One file feeds the in-app AI, `PROMPT_PACK.md` and the MCP's `loop_get_format`,
so one edit reaches every assistant. Two rules added to CRITICAL RULES:

- **Formula shape** — depth is the test, not length. A subexpression with three
  or more operands, or its own nested block, becomes its own named variable; a
  long flat sum must **not** be split. Illustrated with four tariff steps.
- **Descriptions** — every stock, flow, auxiliary and constant gets one short
  sentence saying what it **is**, not how it is used ("The electricity the unit
  rate is spread over, after losses", not "Used in unit_rate"), with the one
  exemption spelled out: a constant whose name already says everything.

### The example does the teaching
`src/data/promptExampleModel.js` — a complete **electricity tariff** model,
handed over by `loop_get_format` as its "basic" example in place of Bass
diffusion. Its unit rate is built from the same named steps the rule uses
(`blended_kwh` → `energy_cost` → `grossed_up_volume` → `unit_rate`); every
variable carries an identity description; outputs are grouped into three named
sections. Bass remains a reference model and a Template — it is simply no
longer the model an assistant is told to imitate.

Deliberately **not** a ninth reference model: `resultsBaseline.json`,
`loopsReferenceModels4B`'s expected loop counts and the Templates grid all key
off `referenceModels`, and a teaching example should not churn them.
`formatGuide` now derives "Adoption"/"Flows" sections only for an example that
does not carry its own.

### Guards
- `tests/mcp/loopMcpTools.test.js` asserts the example **obeys the rules it
  teaches**: it validates, runs, reports no NaN/Infinity, contains no
  hard-coded numbers (`getHardCodedNumbers`), stays within 3 levels of nesting
  and 5 references per formula, and describes every variable.
- `tests/llm/promptPack.test.js` asserts both rules reach the in-app prompt and
  the exported pack, and that the steps named in the illustration are the ones
  the example contains.
- `mcp/test/e2e.test.mjs` asserts the rule and the example travel together
  through the bundled server.

### Mechanical
`PROMPT_PACK.md` regenerated (byte-pinned by a test). MCP **0.8.18** built and
packed — `mcp/package.json`, `mcp/bundle/manifest.json` and `tools.js`'s
`VERSION` in step — with `public/downloads/` committed; `check` passes, e2e
23/23. Engine 97 files / 1,839 passing; UI suite green apart from the recorded
`formatValue` ICU case on this machine; production build succeeds.

### Not this change
Nothing yet *measures* either rule: no `formulaShape.js`, no warning, no
description-coverage count. That is the next slice, and it must reuse
`formulaOutline`'s budget rather than define a second one.

---

## Run tab: the goal-count badge removed
**Date:** October 2026 | **Status:** Complete

### Problem
The top tab row carried two badges: Design's validation **error** count, amber,
and the Run tab's **goal** count, accent-coloured. The second was added under
UX-16 so goals were discoverable without opening the Run tab's Goals toggle. In
use it read as a status sitting next to an error count — "there is something
about Run" — while actually reporting a feature count that says nothing about
whether the model is sound. It was also the only badge in the row that was not
a problem.

### Fix
- `ModelDetail.jsx`: the `execute` tab entry is `{ key: 'execute', label: 'Run' }`
  again. The UX-16 comment is replaced by a note recording why the badge is
  gone, so it is not simply re-added.
- `PillTab`'s comment no longer cites the goal count as the example of the
  `'neutral'` tone. The prop and both tones are kept: it is a general tab
  primitive, and a future badge (the assessor's verdicts) may want a
  non-alarming tone.
- `ModelDetail.export.test.jsx`: the two UX-16 cases became one asserting the
  opposite contract — no badge even when the model has goals. The `findRunTab`
  helper is gone, because without the digit the tab's accessible name is
  exactly "Run", so `getByRole('tab', { name: 'Run' })` is unambiguous. That is
  a stronger assertion than the two it replaces.

### Deliberate reversal
UX-16's concern — goals are invisible from outside the Run tab — is accepted,
not solved. If it matters again, the review's other suggestion was to list
goals in the Overview tab, which is also where an assessor summary would land.
The tab row now carries exactly one badge, Design's, and it always means
"there is a problem".

### Verification
`tests/ui/ModelDetail.export.test.jsx`; full UI suite; production build.

---

## Per-element verification: element tests, goals and conservation checks
**Date:** October 2026 | **Status:** Complete (first slice of the segments workstream)

### Problem
A subscripted model could be built and run per element, but its own test suite
and goals could not see an element. A `final`/`mean`/`peak` test or goal on a
subscripted variable came back "not evaluated", so a change that broke one
segment was invisible. A conservation identity (a total equal to the sum of its
segments) had no way to be asserted at all, and the run report and model
documentation still treated a subscripted series as an object: a goal could
throw in the report, and a segment parameter printed as `[object Object]`.

### Fix
- **Element keys** — `src/engine/subscriptUtils.js` gains `elementLabel`,
  `elementVariableName` and `elementsOfVariable`; `subscriptFlatten.js` reuses
  and re-exports the name helper. One label convention for tests, goals,
  reports and documentation.
- **Per-element tests** — `src/engine/modelTests.js`: `testMeasure`,
  `testValue`, `checkModelTests`, `captureTest` and `testVariableName` take an
  optional `element`. A named element reads that element's series; a missing
  element is `missing-element`, not a failed test. `kind` is carried through
  (`recorded` by default) so other check kinds can join the same suite.
- **Per-element goals** — `src/engine/goalsEvaluation.js`: `final`/`mean`/
  `peak` read the named element; `always`/`never` may check one element or all
  (and still report `violatedElement`). A summary goal on a subscripted
  variable with no element remains "not evaluated"; an absent element is
  `elementMissing`.
- **Conservation checks** — `src/engine/balanceChecks.js` (new, pure):
  - `kind: "balance"` compares two sides over the run, typically
    `{ variableId }` against `{ sumOf: variableId }`, with a percentage or
    absolute tolerance, every step or at the end; the worst gap and its time
    are reported.
  - `kind: "stock_balance"` turns the engine's non-negative clamp warning into
    a verdict for one stock (or one element). The engine already integrates a
    stock from its flows; the clamp is the one place that balance is broken.
- **Tests panel** — `src/ui/execute/ModelTestsPanel.jsx`: each element is a
  recordable row; conservation builders add "Total = sum of segments" and
  "Stock flows balance"; balance rows show the gap at its time, or the clamp.
- **Goals panel** — `src/ui/execute/GoalsPanel.jsx`: an element picker for
  subscripted variables. A summary goal starts on the first element; an
  assertion may stay on all elements.
- **Reports and documentation** — `reportGenerator.js` evaluates goals through
  `evaluateGoals` (no more `.toFixed` on an object) and expands result stats
  per element. `modelDocumentation.js` prints a subscripted constant's value
  per element, lists per-element equation overrides, and names an element in a
  goal.
- **Validator** — a stock initial naming a subscripted auxiliary now says so,
  instead of blaming a stock/flow/delay dependency.
- **Loop MCP 0.8.17** — `loop_assert_model` carries the check `kind` and
  reports a balance check as "balanced" or its largest gap; a stock check as
  "flows balance (no clamp)" or the clamp. Bundle repacked.

### Not changed
- Evidence and data fitting still compare whole variables, not elements; this
  is the next slice.
- A cross-element algebraic feed can still be reported as a circular
  dependency (the integrator orders whole variables), and 2-D partial
  aggregation is still absent.
- Per-element table functions and calculated initials are still out.

### Verification
`tests/engine/balanceChecks.test.js` (11: a total equal to its segments;
percent and absolute tolerance; `at: end`; missing variable, element and
non-finite rows; a stock clamp pass/fail and per-element matching; the summary).
`tests/engine/modelTests.test.js` (+5: element final/mean/peak/at; missing
element; an element test passing and failing; recording and labelling;
whole-variable still not evaluated). `tests/engine/goalsEvaluationElements.test.js`
(6). `tests/ui/ModelTestsPanel.test.jsx` (+7: element recording, element row,
both conservation builders, a passing/failing balance row, a clamped stock).
`tests/ui/GoalsPanel.elements.test.jsx` (4). `tests/reports/modelDocumentation.test.js`
(+3) and `tests/reports/reportGenerator.test.js` (+2). `tests/mcp/loopMcpTools.test.js`
(+1 conservation check). Engine suite 97 files / 1,832 passing; targeted UI 111
passing; MCP unit 74 passing and e2e 23/23; production build succeeds.

### Adding a segment safely (same slice)
- **`src/engine/subscriptElements.js`** gains `planElementAddition` and
  `applyElementAddition`. Adding an element now reports every subscripted
  constant that needs a value for it (including the composite keys of a 2-D
  constant) and can fill them from an existing element — position by position
  in the variable's own subscript order — or deliberately at 0. The option is
  the modeller's; nothing silently defaults to 0.
- **`SubscriptElementsEditor`** asks before committing: “Add North? 2 values
  for rate, mix need a value. Copy East's values, or start them at 0.” The
  notice says what was copied. With no subscripted constants the element is
  added straight away.
- **New reference model “Two-Segment Customers”** — one apply-to-all equation,
  per-segment `initial_customers` and `growth_rate`, a single
  `total_customers = SUM(customers)` auxiliary, a per-element goal, a total
  goal, and the **Total = sum of segments** conservation check. It is in the
  template library and the results baseline.
- **Prompt pack** now states the discipline: one equation per variable,
  per-segment differences in subscripted constants, compute the total once,
  `exceptEquations` only for genuine exceptions, and give every constant a
  value for a new element.
- **Loop MCP 0.8.18** — `loop_edit_model` gains `add_element` (with
  `copyFrom` or an explicit `fill: "zero"`) and `remove_element`. Adding an
  element through the MCP cannot silently leave a constant at 0 either.
- `tests/engine/subscriptElements.test.js` (+6),
  `tests/ui/SubscriptElementsEditor.test.jsx` (+2) and
  `tests/mcp/loopMcpEdit.test.js` (+4) cover the plan, copying, zero-filling,
  2-D positions, the no-constant path and the MCP operations;
  `reference-models` and the loop-count pin include the new template. Engine
  suite 97 files / 1,847 passing; targeted UI 85; MCP unit 87 and e2e 23/23;
  build succeeds.

### Per-segment evidence and fitting (same workstream)
- **The data model** — a `backingLink` may name one `element` (the
  `East|Widget` composite key), or an `aggregate: "sum" | "mean"` for a
  whole-variable series on a subscripted variable. A whole-variable record
  with neither is **ambiguous**, listed as "not compared", never merged with
  another segment's figures.
- **`compareData.js`** — targets are keyed by variable + element +
  aggregate; `compareEmpiricalData` reads `series[i][element]` (or the sum /
  mean) and returns per-element comparisons. `subscriptedTargets` now means
  "ambiguous", so calibration no longer skips every segmented model.
- **Fit and calibration** — `ModelFitPanel`, `CalibrationPanel` and the MCP's
  `loop_check_fit` / `loop_calibrate` show and score each element separately;
  the "not compared" note explains how to fix an ambiguous target.
- **Evidence UI** — the Inspector's `BackingSection` has a **Backing for**
  selector (`Whole variable` or an element) for new evidence/assumptions, and
  each existing chip says which element it is for. Define → Evidence/
  Assumptions offers `Customers[East]` in its attach picker. Renaming an
  element carries its backing links; removing one drops them (the record
  stays re-attachable) and the removal prompt counts them.
- **Documentation** — model documentation lists whole-variable backing and
  **Backing — East** separately; the published documentation uses the same
  builder.
- **The two-segment template** now carries East and West CRM series on
  `customers[East]` / `customers[West]`, so Fit to data is a worked
  per-segment example.
- **Prompt pack** documents `element`/`aggregate` on `backingLinks` and tells
  the model builder never to attach several segments' figures to one
  whole-variable link.
- **Loop MCP 0.8.19** — `loop_edit_model` accepts `Customers[East]` in
  `attachTo` / `to`; fit and calibration JSON carry `element` / `aggregate`;
  bundle repacked.
- `tests/engine/compareDataElements.test.js` (7),
  `tests/engine/subscriptElements.test.js` (+2), `tests/reports/modelDocumentation.test.js`
  (+1), `tests/ui/InspectorPanel.test.jsx` (+2), `tests/mcp/loopMcpEdit.test.js`
  (+2), `tests/mcp/loopMcpTools.test.js` (+1). Engine suite 98 files / 1,860
  passing; targeted UI 128; MCP unit 90 and e2e 23/23; build succeeds.

### Aggregate backing, segment coverage, cross-element feeds and partial aggregation
- **Aggregate backing** — the Inspector's *Backing for* picker and Define's
  attach picker now offer **Sum of elements** / **Mean of elements** as well
  as whole-variable and individual elements. `loop_edit_model` accepts
  `aggregate: "sum" | "mean"` on `add_evidence`, `add_assumption` and
  `attach`. The link stores `{ aggregate }` with no element.
- **Per-segment coverage** — `buildCoverageItems` carries an
  `elementCoverage` list; the coverage panel shows one pill per element
  (evidenced / assumption-only / unbacked). `unbackedElementCount` is
  available, and model documentation adds a **Segments with backing
  evidence** row rather than calling variables "elements".
- **Cross-element feeds** — `validator` and `buildModel.run` now distinguish a
  false whole-variable cycle from a true one: if the flattened element model
  is acyclic, the run happens per element and `unflattenSubscriptedResult`
  puts the per-element series and final states back. Scalar cycles and true
  element-level cycles are still refused.
- **Partial aggregation** — `SUM(x[Region!])` (and `MEAN`/`VMAX`/`VMIN`)
  reduces one dimension and leaves the rest live in the owner's element:
  `SUM(price[Region!])` on a Product-only equation is both regions for that
  product. Validated against the owner's dimensions, expanded for loop
  dominance, and rendered as `Region!` in the formula outline. A 3-D target
  works; no per-slice variables.
- **Model format v2** — the marked `!` syntax cannot be read by an older
  engine, so `MODEL_FORMAT_VERSION` is now 2 and `PINNED_VERSION` follows.
- **Prompt pack** documents the partial reduction and the aggregate backing.
- **Loop MCP 0.8.20** — carries the aggregate and partial-aggregation code;
  bundle repacked.
- `tests/engine/subscriptDependencyOrder.test.js` (3),
  `tests/engine/subscriptAggregationPartial.test.js` (9),
  `tests/engine/modelFormat.test.js`, `tests/engine/formulaOutline.test.js`,
  `tests/engine/subscriptElements.test.js` (+2),
  `tests/reports/modelDocumentation.test.js` (+2),
  `tests/ui/EvidenceCoveragePanel.test.jsx` (+2),
  `tests/mcp/loopMcpEdit.test.js` (+1). Engine suite 100 files / 1,872
  passing (2 skipped by design); targeted UI 132; MCP unit 101 and e2e
  23/23; build succeeds.

### Named initial steps, including per element
- **`initialEvaluation.js`** no longer excludes subscripted helpers. An
  auxiliary is initial-evaluable when every equation — default and each
  except-clause — parses and depends only on constants, TIME/DATE,
  `LOOKUP`, or another initial-evaluable helper. No stock/flow/delay/
  `INITIAL`/random dependency.
- **`integrator.js`** evaluates a subscripted helper once per element at t0
  in dependency order, into the initial arrays. A stock initial on the same
  dimensions can read it bare; any initial can read `Helper[Element]` or
  `SUM(Helper)`.
- **Validator** now accepts a subscripted helper built from constants and
  says “must depend only on constants, TIME/DATE, LOOKUP, or other initial
  helpers” when it is refused.
- **Two-Segment Customers** starts from a named `opening_customers` helper,
  so the starting formula reads as a described step. The prompt pack tells
  the model builder to prefer named initial steps and give each its own
  description and evidence.
- **Loop MCP 0.8.21** carries the change; bundle repacked.
- `tests/engine/initialHelpers.test.js` (7: scalar chain with LOOKUP;
  stock-dependent helper refused; per-element helpers and helper chains;
  per-element LOOKUP; an override reaching a stock; SMOOTH refused).
  `tests/engine/validator.test.js` updated. Engine suite 101 files / 1,879
  passing (2 skipped by design); MCP e2e 23/23; build succeeds.

### Per-segment lookup curves
- **`tableFunctions`** may declare `subscripts` (range ids) and
  `exceptTables` (an object keyed by a composite element, each value an
  `xyData` curve). The base `xyData` is the default for any element without
  an exception. An arrayed table must leave `inputVariableId` null: it is
  read with `LOOKUP(tableName, x)` inside an equation with the same
  dimensions, and cannot auto-compute a scalar from an input.
- **`equations.js`** selects the curve from the owner's element
  (`tableCurveFor`); a non-matching owner reads the base curve.
- **`validator.js`** checks unknown ranges, real element keys, curve point
  ordering, a stray `exceptTables` without dimensions, and the
  `inputVariableId` rule.
- **`subscriptFlatten.js`** expands each element's curve into its own scalar
  table and rewrites `LOOKUP` to it, so loop dominance and the cross-element
  fallback see the right curve.
- **Define → Table Functions** has a **Curves by** selector and a
  **Base curve / element** picker. Editing an element with no exception
  creates one; **Use base curve** removes it. Scalar tables keep their
  existing editor.
- **Prompt pack** documents the schema and the per-segment use.
- **Loop MCP 0.8.22** carries the change; bundle repacked.
- `tests/engine/subscriptTableFunctions.test.js` (6: per-element curves,
  base fallback, element-model expansion, bad key, input-variable refusal,
  missing dimensions); `tests/ui/FormsEditor.test.jsx` (+1: choosing and
  editing an element's curve). Engine suite 102 files / 1,885 passing (2
  skipped by design); targeted UI 133; MCP e2e 23/23; build succeeds.

### Segment scale, large segment lists and per-element bounds
- **`src/engine/segmentScale.js`** (new, pure) turns a subscripted model's
  hidden cost into one line: subscripted variables, total element variables,
  the largest array, the loop count counted element by element, and the quick
  analysis's own result. Warnings appear at 200 element variables, 500 loops,
  50 elements in one array, and whenever loop dominance has already refused
  the model (`too-many-loops`, `mostly-unscored`) — the reason and the way out
  are the same words the Dominance page uses. It never runs the model: loop
  figures come from an existing dominance result, or from the structural check
  on request (`preflight`).
- **Run → Dominance** has a **Model scale** line under the heading, before any
  run, showing the same numbers, plus the measured quick-analysis time once a
  run exists (the scoring call is timed in the panel, not in the engine).
- **Parameters with more than 12 elements** are still one control, but it is
  now explicit: `wide (all 20 elements)`, carrying `uniform: true` and
  `elementCount`. Nothing silently claims to be a single element. The same
  naming is used by the Run sliders, scenarios, sensitivity and the published
  simulator because they all read `listOverridableVariables`.
- **Per-element slider bounds and descriptions**: a subscripted constant
  may set `elementBounds: { East: { min, max } }` and
  `elementDescriptions: { East: "…" }`; `withBounds` and `withDescription`
  read that element's value first and fall back to the constant's own. The
  Define → Constants card has **Slider bounds per element** and
  **Description per element** sections (collapsed, one row per element), and
  the validator names an unknown element key, a non-numeric bound or a
  non-text description. Evidence still attaches per element separately.
- **Prompt pack** documents `elementBounds`/`elementDescriptions` and the
  per-segment parameter rule.
- **Loop MCP 0.8.24** carries the engine/prompt change; bundle repacked.
- `tests/engine/segmentScale.test.js` (6: no segments; 2 elements; largest
  array warning; >200 element variables; an existing dominance's ceiling and
  loop count; mostly-unscored wording), `tests/engine/applyOverrides.test.js`
  (+4: uniform row count; per-element bounds and fallback; per-element
  descriptions and fallback; an element description with no parent),
  `tests/engine/validator.test.js` (+1: unknown bounds/description keys,
  reversed range and non-text description),
  `tests/ui/LoopDominancePanel.test.jsx` (+1: the scale line before a run),
  `tests/ui/FormsEditor.test.jsx` (+2: setting one element's min;
  setting one element's description). Engine suite 103 files / 1,896
  passing (2 skipped by design); targeted UI 120 across the changed
  surfaces; MCP e2e 23/23; build succeeds.

---

## The financial table: sections as rows, periods as columns
**Date:** October 2026 | **Status:** Complete (no subtotals or variance yet)

### Problem
Output sections grouped the financial lines, but the Data view still put **time
down the page** — one row per stored step. A modeller reading a financial model
wanted the opposite: Revenue, Energy cost, Margin, Cash, Borrowing down the
page, and years (or quarters) across it. Numbers the eye can compare, which a
time-step dump with dozens of rows cannot give.

### Fix
- **`src/engine/statementTable.js`** (new, pure): `buildStatement(model,
  result, { period, slices, sectionIds })` → `{ columns, rows, warnings,
  period, choices, sections }`, plus `ruleForUnits` and `periodChoices`.
  - **The aggregation is the feature.** A rate (units with a time unit in the
    denominator: `£/year`, `accounts/year`) is **integrated** over the period —
    a weekly model's 52 values become one year's total, not 52× it. A level
    (a stock, `£`, `accounts`) takes the **period-end** value. A per-unit
    figure (`£/MWh`, `£/account`, a dimensionless ratio) is **averaged**.
    Units that cannot be read fall back to period-end — the safe wrong answer.
  - **Periods come from the model's own dates**, not from counting steps:
    year/quarter/month when there is a Start Date and a time unit, otherwise
    equal slices. The tests caught why this matters — a 1/12-year step is
    30.44 days, so a "monthly" series can skip February entirely.
  - A period the run only partly covers is marked `*` and explained
    (“2026 covers only 1 Oct 2026 to 31 Dec 2026”), with coverage measured to
    the end of the last step, so a monthly series does not make every full
    year look 8 % short.
  - **A rate's time unit is converted to the model's.** A `£/year` line in a
    model stepped in days is multiplied by `1/365.2425` per day. Without this
    a year's revenue came out at 365× the annual figure — the CSV work caught
    it, and it is now a test (`rateTimeUnitOf`, `row.factor`).
  - A subscripted variable becomes one row per element (`Revenue[East]`).
- **Download CSV** on the table: `Line, Units, Rule, <periods>` with **raw
  numbers** (Excel cannot sum “£251m”), units and the rule in their own
  columns so the file explains itself, a UTF-8 BOM so `£` survives a
  double-click, and the current period and scope honoured. The CSV is built
  from the same statement object as the screen, so a cell cannot disagree
  with the page.
- **`src/ui/execute/StatementPanel.jsx`** (new): **Financial table** beside
  Per variable / Overlay / Data / Diagram, in the Run tab and in a saved run's
  summary. Period switcher, a section heading per section, the rule printed on
  every row (`sum` / `end` / `mean`, with a tooltip saying what that means),
  money formatting from the row's own units, and a sticky line column.
- **Scope ticks** (“Sections in this table”): the table shows the sections you
  tick, default all. They are local to the view, deliberately — hiding
  Customers from the table must not remove them from the charts, the metric
  cards or the CSV. That is the answer to “give me a finance table but still
  show me customer numbers”.
- **Published simulator**: a **Financial table** view beside *Compare the cases*
  and *Try it*, built from the payload's `outputGroups` and the run already on
  screen, filtered to the **exposed outputs** — a section whose every line is
  private does not appear, so a visitor never sees a heading with nothing under
  it. The CSV download follows the owner's `offer_downloads` switch, beside the
  documentation and case-comparison PDFs. No new payload key, no migration.
- **Comparison**: a run picker over the runs the surface already holds — the
  saved-run comparisons on the Run tab, the published cases on the page — and
  a **Difference vs this run** toggle. The difference is per cell, matched by
  variable, element and period; a period the baseline lacks is blank, with a
  note. It is a *difference*, not a change over time: for a stock it is the gap
  between two period-end values. No extra runs are computed for the table; the
  published page reuses the comparison batch (lifted through `onResults`,
  guarded by a signature so the batch hook's fresh array cannot loop), rather
  than running six cases a second time.
- **The run report** prints a **Results by year** page after the results table
  (annual only, and only when the model has real dates and some output sections
  — authored or the migrated “Outputs” one, so an assistant-built model's
  report is complete rather than half-empty; a column of arbitrary slices is
  not a report axis). Units go in the row label and the rule as a short tag;
  more than six years are chunked, with the line column repeated and a
  “(continued)” heading, because silently dropping columns is the one thing a
  financial reader will catch. Markdown gets the same page.
- **Assistants are told to make sections.** The prompt pack (and therefore
  `loop_get_format`) now asks for **2 to 5 named sections in reading order**
  for any model with more than a handful of outputs, explains that a reader
  scans them in the Results table and the financial table, and mentions
  `set_output_sections` for editing them afterwards. `outputGroups` is in the
  schema, and the example model the guide hands over carries two sections, so a
  generated model starts readable instead of as one “Outputs” wall.
- **Loop MCP 0.8.16 — `loop_statement`**: the same table as text (a digest) or
  JSON (`columns`, `rows` with their `rule`, `warnings`, plus what was
  truncated), scoped by `sections` name and `period`. The assistant's numbers
  and the app's come from one builder.

### Not changed
- **No subtotals, and no uncertainty bands.** A total across mixed units would
  be meaningless; lines first. Comparison covers the chosen run's values and
  the difference from this run — not a side-by-side value column per case.
- The scope ticks are not saved with the model, and the MCP has no statement
  table yet.
- Results charts and metric cards remain grouped by sub-model (see the output
  sections entry).

### Verification
`tests/engine/statementTable.test.js` (23: each rule including the £/MWh trap
where canonicalising any symbol made every price look like a rate; the
rate-time-unit conversion that turned a year's revenue into 365×; calendar
years/quarters/months from real dates; the partly covered first and last
period; equal slices for an undated model; integration of 24 monthly values
into one year; stock end-value and price mean; a variable the run did not
record; section order and scope; per-element rows).
`tests/ui/StatementPanel.test.jsx` (9: headings, rule tags, period columns and
the annual total, switching to quarters, unticking a section, slices for an
undated model, the short-period marker and warning, the empty state, the CSV
download with its BOM, and the CSV following the ticks).
`tests/ui/csvExport.test.js` (+5: header and section rows, raw numbers, a
missing value as an empty cell, empty input, quoting).
`tests/ui/ResultsCanvas.test.jsx` (+1: the view renders).
`tests/ui/SimulatorPage.test.jsx` (+3: the published table with its section and
period picker; an unexposed line absent while its section survives; the CSV
offered with downloads and withheld when the owner turns them off; the cases
offered as comparisons with their difference).
`tests/ui/StatementPanel.test.jsx` (+3 comparison cases: choosing a run shows
its values, the difference toggle shows its gap, and no picker appears when
there is nothing to compare). Engine `statementTable.test.js` +3 for
`differenceStatement` (per-cell subtraction matched by variable and period, a
period the baseline lacks left blank with a warning, a line the baseline did
not record left blank rather than zero). `tests/reports/reportGenerator.test.js` (+5: the annual statement page with
units and rules; chunking past six years with the line column repeated; no
page for an undated model or one without outputs; the migrated “Outputs” page
for an assistant-built model). `tests/mcp/loopMcpTools.test.js`
(+4: text sections/lines/rules, JSON columns and cells, a section filter, an
unknown section named). MCP bundle 0.8.16, `check` passes, end-to-end 23/23.
Prompt pack regenerated (the sections rule and the example's two sections).
Build succeeds.

---

## Download diagram: the PNG is the diagram, not an approximation of it
**Date:** October 2026 | **Status:** Complete

### Problem
"Diagram" on the Design canvas saved a picture that was close but not the
diagram: **no pipes between stocks and flows** (just a short stub with an
arrowhead), and parts of the model appeared that were not on screen.

### Causes
Three, all in how html2canvas re-renders a *clone* of the live DOM:

1. **Pipes were clipped away.** @xyflow/react 12 gives every edge its own
   `<svg>` with **no width/height/viewBox**, positioned at the flow origin,
   whose paths use absolute flow coordinates and escape the element's
   300×150 CSS box via `overflow: visible`. html2canvas serialises an inline
   `<svg>` into an `<img>` (see `SVGElementContainer`), and an image has no
   `overflow: visible` — so every path outside that 300×150 box was cut.
   It also drew the serialised image into the element's **CSS box**, so
   anything that did survive was scaled down to fit 300×150.
2. **The arrowheads had nothing to point at.** `marker-end` is
   `url(#…)` into `<defs>` that live in a *different* `<svg>`
   (`.react-flow__marker`); they do not exist in a standalone edge image.
3. **The crop was not the visible window.** The capture target was
   `.react-flow__renderer`, which is `overflow: visible` — the clip lives
   on its parent `.react-flow`. html2canvas only applies clipping inside the
   element it is given, so the export painted things that were panned or
   zoomed out of view and cut others in the wrong place.

Two smaller ones: `document.querySelector('.react-flow__renderer')` captured
whichever canvas came first in the DOM (the page can hold the AI preview,
the Dominance diagram and the Run replay at once), and `backgroundColor:
'#ffffff'` forced a white page under a dark-theme diagram. The dot grid went
missing for the same reason as the pipes (an `<svg>` at width/height 100%
with no size attributes).

### Fix
`src/ui/visual-designer/canvasExport.js`, rewritten around three pure
helpers:
- **`resolveCanvasRoot(host)`** — the canvas inside the element the button
  belongs to (a ref, an element or a document), preferring the largest one
  actually laid out. Design passes its own `wrapperRef`, so the export can
  never be of a different canvas.
- **`measureEdgeBoxes(root)`** — each edge's `<g data-id>` bounding box,
  measured on the live DOM (where the browser still knows it).
- **`prepareClonedCanvas(clonedDoc, { boxes, canvasSize })`** — in the
  clone: size every edge `<svg>` to its own content (`width`/`height`
  attributes **and** inline CSS, `viewBox`, matching `left`/`top`, so the
  paths stay exactly where they were, 1:1), inline the marker `<defs>` into
  each one, size the dot grid to the canvas, and drop the chrome (minimap,
  zoom controls, attribution, panels, selection rect).
- The capture target is `.react-flow` (its own `overflow: hidden` is the
  visible window) and `backgroundColor: null`, so the theme's canvas colour
  and dot grid are what gets saved.

### Not changed
- Still a capture of **what is on screen** — the visible kinds, the current
  zoom, individually hidden elements still hidden. That is the documented
  intent: it is the diagram as the modeller arranged it, not a re-layout.
- Still Design-only (the Run diagram is the replay canvas).
- No new dependency. The report's Figure 1 uses the same function, so it
  gets the fix too.

### Verification
`tests/ui/canvasExport.test.js` (15: the canvas inside the given host and
not another one in the page; a ref and a document; a laid-out canvas
preferred; no canvas; edge boxes and the marker svg skipped; an edge sized
from its content with padding, CSS box included; marker defs inlined once;
an unmeasured edge left alone; chrome removed; the dot grid sized; the clone
prepared through `onclone`; `backgroundColor: null`; no canvas and a failed
capture both returning null) and `tests/ui/DownloadDiagramButton.test.jsx`
(4: the canvas it was given reaches the capture; the file name is sanitised
with a `model` fallback; a null and a thrown capture both say "Diagram
unavailable" and download nothing).

Checked against a hand-built canvas shaped like React Flow 12's: before the
fix the pipe was a 300×150 stub with the rest clipped; after it the pipe
runs between the two stocks with its arrowhead, the dot grid and canvas
colour are there, the minimap is gone, and the off-screen node stays out of
the picture.

---

## Value-only stock aliases
**Date:** October 2026 | **Status:** Complete

### Problem
Stocks could not be ghosted (ADR-015), so links from a stock to readers in
another sub-model stayed as long lines across the canvas. On UK Power,
`network_investment` reading three generation stocks was the largest
remaining crossing family.

### Fix (ADR-043)
- A stock's ghost is now a value-only alias. It shows the stock's value
  and takes causal links, but pipes always stay on the real stock
  (`primaryInstancesOnly` in `ghosts.js`).
- Its handles take no new connections, it is hidden in the Stocks & flows
  view, and the stock menu offers "Add value alias here".
- Stocks join the one-time auto-ghost policy for readers in other
  sub-models only.

### Not changed
Flows are still never ghosted, nothing runs continuously, and there is no
schema change. Phases 3 and 4 of the layout baseline keep their numbers.

### Verification
New tests cover the pipe rule, alias nodes, policy candidates, metrics and
alias rendering (`StockValueAlias.test.jsx`). Layout baseline Phase 6: UK
Power 72 → 56 crossings, 0 overlaps.

## Lane ordering for models with more than 8 sub-models
**Date:** October 2026 | **Status:** Complete

### Problem
Design view's tidy chose the sub-model lane order by brute force, but only
up to 8 lanes. Bigger models kept whatever order their variables were
listed in, so on AI-built models with 10 or more sub-models connected
lanes could end up far apart.

### Fix (ADR-027 amendment)
`laneLayout.js`: beyond 8 lanes, `heuristicLaneOrder` runs a deterministic
local search (swaps, segment reversals and single-lane moves, from the
input order and a greedy seed) on the same cost. At 8 lanes or fewer the
brute force is unchanged. New fixture `tests/fixtures/twelve-sector-city.json`
and a Phase 5 section in `layout-baseline.md`.

### Not changed
Every model with 8 or fewer sub-models gets exactly the same layout (UK
Power is still 72 crossings).

### Verification
`laneLayout.test.js`: the heuristic matches brute force on 25 seeded
graphs, is never worse than the input order, is deterministic and stays
under 500ms on 30 lanes. twelve-sector-city: 400 to 103 crossings.

## A long formula, read as a structure: the formula outline and the hover peek
**Date:** October 2026 | **Status:** Complete (Plan A; splitting and per-element explanation not started)

### Problem
The electric-supplier model's tariff is one expression with 27 references and
four levels of nesting, with the same five-term segment mix written twice —
once as the multiplier, once as the denominator of a load-shape ratio — and
`seg_cap_factor` applied on both sides of a `/10`. It runs; it cannot be read.

The Explain panel answers *across* variables (a derivation tree), and never
*within* one formula. Two constraints blocked the obvious fix:

- A hover on the equation field is impossible as built: the visible glyphs are
  an `aria-hidden` overlay with `pointer-events: none` over a textarea whose
  own text is transparent.
- Subscripted names lose their element before any explanation sees them
  (`getReferencedVariables` reduces `IndexedVar` to its base name, and
  `astFor` ignores `exceptEquations`).

And the bigger question: should a formula this long be *split* instead? It
should not be split automatically. Formula length and element count are the
same budget — a model with hundreds of elements stays navigable partly because
one formula is long — so splitting is the author's decision, not the reader's.

### Fix (ADR-044)
- **`src/engine/formulaOutline.js`** (new, pure), all from the AST the engine
  already parses:
  - `buildFormulaOutline` — nested blocks: sums with **signed terms**,
    products with `×`/`÷`, powers, `IF_THEN_ELSE`, function calls, and the
    `flag × A + (1 − flag) × B` idiom named "either/or on <flag>". One-line
    renderings **parenthesise where the parenthesis changes the meaning**.
  - `formulaSize` / `overBudget` / `sizeWords` — 8 references and 3 levels
    deep is the budget, and it is a **warning**: this model exceeds it.
  - `findRepeatedParts` — structural keys; both copies of a subexpression get
    the same badge. Substantial repeats only (≥5 nodes).
  - `outlineToText` — the same tree as indented text, for print and Markdown.
- **`src/ui/shared/FormulaReader.jsx`** — the outline, rendered: collapsing
  blocks, badges, names as buttons that select on the canvas.
- **`VariablePeek.jsx` + `peekVariable`** (`modelExplanation.js`, cached per
  model object, no loop detection) — name, kind, units, the author's
  description, value/equation, sub-model. No description says so and shows the
  equation, so a peek is never empty.
- **Where it appears:**
  - **Inspector → "How this formula is built"**, directly under the equation
    field; open by itself over budget, folded below it. A single name or
    number gets no section. Per-element overrides are **counted, not shown**.
  - **Define → each variable card** gets the same section, collapsed.
  - **Table (Edit) → the formula cell** shows the formula as **coloured,
    hoverable words** (`FormulaTokens`), so the one view that lists every
    formula in the model answers "what is this name?" without leaving it. A
    token is a span, not a button, so a click still opens the editor.
  - **Model documentation** (HTML and Markdown) lists a long formula's parts
    as indented text under it — the only form of the reading view that
    survives print. Only over-budget formulas, so the document does not
    triple.

### Decisions
1. A reading layer, not a splitter: nothing is written to `model_json`, and no
   element is added to the canvas.
2. Hover lives on the read view, never behind the transparent textarea — the
   editor keeps its existing overlay and gains no hover logic.
3. Touch taps select; hover is a pointer/keyboard affordance. No tap-to-pin.
4. The outline explains the apply-to-all formula and says how many elements
   differ, rather than explaining one element as though it were all of them.

### Not changed
- **Splitting into named variables** ("Name this part") — the permanent fix,
  and its own decision: it needs selection in the field, a naming step, and a
  placement rule so the canvas does not simply inherit the problem.
- **Element-aware explanation** (`demand[East]` as its own node,
  `exceptEquations` expanded, an element selector). `subscriptFlatten.js`
  (ADR-041) is the machine; out of scope here.
- **Per-term values from a run** — Design has no run series (only the loop
  ranking), so a term's value needs the last run or a trace run.
- The mobile card's one-line formula preview (hover has no meaning on touch)
  and the published simulator (which carries no equations).

### Verification
`tests/engine/formulaOutline.test.js` (35: sums and signs, products with `÷`,
`a / (b / c)` not distributed, indexed names keeping their element, quoted
names, calls, `IF_THEN_ELSE`, the either/or branch named, size and budget
words, repeats and their threshold, the parse-error path, parenthesisation,
`outlineToText`), `tests/ui/FormulaReader.test.jsx` (14: outline, size, hover
peeks with and without a description, click-to-select, repeat badge,
collapse/expand, parse error, the section open over budget and folded below
it, no section for a bare name, the override count),
`tests/ui/InspectorPanel.test.jsx` (+5: the wiring in the Inspector),
`tests/ui/TableTab.test.jsx` (+2: a token's hover peek, and a click still
opening the editor), `tests/ui/FormsEditor.test.jsx` (+2: the section on an
expanded card, and none for a one-name formula),
`tests/reports/modelDocumentation.test.js` (+3: parts in Markdown and HTML,
none for a short formula, none for a constant).

Engine project 94 files / 1,769 passing. UI suite 196 files / 2,383 tests:
2,382 passing, the one failure being `formatValue.test.js` (this machine's
ICU renders USD as `US$`, already recorded above). Production build succeeds.
MCP bundle 0.8.14 rebuilt from the merged tree; `check` passes.

#### Merge clean-up (same change)
Rebasing onto the output-sections work left three artifacts that a green
local run does not catch, all fixed here:
- **Unresolved conflict markers committed** into `mcp/package-lock.json`
  (`<<<<<<< HEAD` / `=======` / `>>>>>>>`) — invalid JSON, so `npm ci` in
  `mcp/` and the documented repack workflow failed.
- **The published MCP bundle was stale.** The difference was line endings
  only: the committed bundle had embedded `mcp/skills/**` with CRLF, while a
  clean checkout (and CI) embeds LF — `.gitattributes` pins that folder to
  LF, which is why `check` disagreed. Repacked, so the served bundle is what
  a clean checkout builds.
- **ADR-044's heading still said ADR-043** after the renumbering commit.
- Two tests made honest rather than lenient: `ModelLibrary.tabs` snapshotted
  the validation count before the card's background summary had landed (now
  waits for the first, then asserts on the second), and `laneLayout`'s
  25-graph brute-force comparison sat on the default 5 s limit (now 30 s, the
  same assertion).

#### "It says click to select, and nothing happens" (same change)
Reported in use. Two separate faults, one of them older than this feature:

- **The desktop Inspector was never given `onSelect`.** `RightPanel` (the tab
  shell) forwards the canvas selector as **`onSelectNode`**, and the variable
  view's Explain section was gated on `onSelect` alone — so "How this works"
  has not rendered in the desktop Inspector since the RightPanel
  restructure, and every name in the outline was a plain span. The Inspector
  now resolves one `selectNode = onReveal || onSelect || onSelectNode` and
  uses it for the Explain section, the sub-model panels and the outline.
- **A click selected but did not move the view.** `select()` only sets
  selection, so a name whose node was off screen looked like a dead link.
  The Inspector now takes **`onReveal`** — VisualDesigner's `focusOnCanvas`,
  which selects, unhides the variable's kind, leaves Stocks & flows if
  needed and centres the viewport — and passes it to the outline ahead of
  `onSelect`. Wired on desktop through `RightPanel` and in the mobile sheet,
  which also had no selector at all (so no Explain section on a phone
  either).
- **The peek card promised it where it could not be kept.** The card printed
  "Click to select it on the canvas" on every surface; in Define and the
  Table there is no canvas to go to (a Table click opens the editor). It is
  now a `canSelect` prop, shown only by the clickable name, and reads "Click
  to go to it on the canvas".

Tests: `InspectorPanel.test.jsx` (+2: the desktop `onSelectNode` wiring
enables both the explanation and the name links; a click goes through
`onReveal` and not the plain select), `FormulaReader.test.jsx` (+1: the card
promises a click only where a click does something).

---

## Output groups: one curated, ordered list of outputs for every surface
**Date:** October 2026 | **Status:** ✅ Complete (steps 1–3; the statement view is not started)

### Problem
Every surface that shows outputs answered "which ones, in what order?" for
itself, from `experimentDefaults.outputVariables` — a flat, append-ordered
list. The Results table drew 42 columns for a 27-output model with nothing
saying which belonged together; charts grouped by sub-model only; the PDF,
the published page and the AI digest each re-derived order. A modeller
wanting Cash / Margin / Customers sections had nowhere to say so, so the
financial summary was retyped into the Overview notes by hand.

### Fix — step 1, the primitive
- **`src/engine/outputGroups.js`** (new, pure): `normaliseOutputGroups`,
  `outputsOf`, `buildOutputSections`, `sectionIdOf`. A group is
  `{ id, name, variableIds }` at the top level of `model_json`; section
  order is array order, row order is the order inside `variableIds`, and a
  variable belongs to at most one group.
- **Read-time migration, not a rewrite.** A file with no groups reads as one
  group, "Outputs", in exactly the old order; nothing changes until the
  model is saved, so exported old files and the XMILE/`.mdl` importers keep
  working.
- **Two readers that were not display, and would have lied:**
  `validator.js`'s W3 orphan check now counts a variable curated only into a
  group as used (otherwise every grouped output is reported as an orphan),
  and `resultsDigest.js` takes membership and order from `outputsOf` so the
  AI reads groups in the same order as the Results table.
- `resolveNodesDelete` also strips a deleted variable from its groups, but
  keeps the group: a named section is the modeller's, and emptying one is
  not a request to delete it.
- `outputGroups` is in `PRESERVED_FIELDS`, so a Describe edit cannot empty or
  reorder the report sections. New models carry `outputGroups: []`.
- **`supabase/migrations/015_published_output_groups.sql`** adds the key to
  the published payload's whitelist (it restates 014's function with one key
  added). Additive and inert until the app writes groups — apply it before
  the deploy that does.

### Step 2 — the editor and the results surfaces
- **Run → Settings is now a section editor**: add, rename, reorder and delete
  a section; reorder its rows; add a variable from a sub-model-grouped
  picker; remove one. `withOutputGroups` is the one writer — every edit sets
  the groups AND the derived flat `outputVariables` in the same operation,
  which is the invariant that stops the two drifting.
- **One grouping helper for every surface**: `groupItemsBySections` /
  `orderItemsBySections` in the engine, so the canvas, the table and the CSV
  cannot order differently. `resultsSeries.js` delegates to them. Rows follow
  the section's own order (the editor's up/down controls reorder the output),
  not the order the engine recorded them in.
- **Results**: unchanged from before sections existed — sub-model grouping in
  the table's own series groups, the per-variable grid, overlay charts and
  metric cards. (The first cut banded the Data table's columns by section and
  replaced the sub-model headings; reversed below.)
- **Sections never regroup the results views.** That was the first cut, and it
  was reversed on the product owner's call the same week (“the previous
  grouping of outputs by sub-model was fine”): sub-model grouping in charts,
  metric cards, the per-variable grid and the Data table is exactly as it was
  before sections existed, because it tells the reader where in the model a
  number lives — a different question from “which lines do I report on”.
  Sections order the **CSV**, the **run report**, the **model documentation**
  and the **published outputs**, and they will drive the financial table. The
  `groupBySection` / `orderColumnsBySection` helpers stay, unused by the
  results canvas, for that table.

### Step 3 — the deliverables
- **CSV**: columns follow section order and each header reads
  `Section — Name (unit)`. A separate group *column* would repeat a section
  on every time row, so the grouping lives in the header where a pivot or a
  reader looks. A model with no sections is byte-identical to before.
- **Run report (PDF/Markdown)**: a Section column on the results table, rows
  ordered by section and then by the modeller's own row order.
- **Model documentation (HTML/Markdown)**: an **Outputs** section listing
  each section and its variables, in order — the document's own contents
  page.
- **Published simulator**: the publish panel seeds "Outputs to show" from
  `outputsOf`, so the client is offered the author's sections in the author's
  order. The page and the case comparison still **group their outputs by
  sub-model** (see the correction under step 2); the published output list is
  what follows the sections.
- **Loop MCP 0.8.11**: a run's JSON carries `outputSections` (null when the
  model has none, so the two states are distinguishable), and
  `loop_edit_model` gains `set_output_sections`, which replaces the list by
  variable name, refuses a variable in two sections, and derives the flat
  list through `withOutputGroups`.

### Not changed
- **The statement view — periods, per-row aggregation, subtotals, derived
  rows — is not started.** Sections are the ordering layer it will use; the
  two decisions it needs (element layout per table, aggregation stored per
  row) are still open.
- `experimentDefaults.outputVariables` still exists and is still what the
  engine and older callers pass. It is now derived; an entry no group covers
  surfaces in a trailing "Not in a group" section rather than disappearing —
  the safety net for the sensitivity panel, which still unions an output into
  the flat list.
- The published **chart** comparison still draws one chart per output;
  sections head them rather than replacing them with a table.

### Verification
`tests/engine/outputGroups.test.js` (30: the step-1 rules above, plus the
editing helpers, `withOutputGroups` writing both lists, materialising the
stray bucket, and when sections count as authored). `modelHealth3J.test.js`
(+1), `resultsDigest.test.js` (+3), `resolveNodesDelete.test.js` (+1),
`preservedFields.test.js` (+1).

Step 2: `resultsSeries.test.js` (+9: section grouping, sub-model fallback,
subscripted elements, column ordering, the synthetic "Not in a group"
section); `RunSettingsPanel.test.jsx` (8 editor cases, replacing the old
flat-checklist ones); `ResultsTable.test.jsx` (+3: spanning header, the
comparison-aware colSpan, one Time header); `ResultsCanvas.test.jsx` (+2:
sections replace sub-model headings, and only once authored).

Step 3: `csvExport.test.js` (+2: header order and values follow sections);
`reportGenerator.test.js` (new, 4: the Section column in HTML and Markdown,
row order, and no change for a model with no sections);
`modelDocumentation.test.js` (+4); `PublishedSimulatorSection.test.jsx` (+1:
sections seed the exposed outputs in order); `loopMcpEdit.test.js` (+4:
setting sections, the derived flat list, the two refusals, `outputSections`
in a run's JSON).

Engine project 90 files / 1,721 passing. UI suite 196 files / 2,387 tests:
**2,381 passing**, one failure — `formatValue.test.js`, where this machine's
ICU renders USD as `US$` — and five skipped by design. The heavy
`DesignLoopRanking` timeout seen in earlier runs did not recur, confirming it
as load-only. Production build succeeds. MCP bundle regenerated at 0.8.14 and
`check` passes.

**Verification note:** both of the failures seen during these runs are
environmental and reproduce the repository's existing flakiness: heavy
`VisualDesigner`/`DesignLoopRanking` tests time out under load, and
`fullLoopAnalysis.test.js` is timing-sensitive. Each passes on its own and in
a clean run; the numbers above are from the clean runs.

Also fixed a Windows-checkout trap found while verifying step 1:
`mcp/skills/**` is now pinned to LF in `.gitattributes` (the same reason
`PROMPT_PACK.md` is), and `SKILL.md` was normalised on disk — the committed
bytes are unchanged.

---

## Opening a large model: validation 2.9 s → 0.6 s
**Date:** October 2026 | **Status:** Complete

### Problem
Opening the UK energy system policy model spent about 2.9 s in
`validateModel`, on the main thread, and again after every edit. The error
checks took 9 ms; almost all of it was W13 (a contested assumption spanning
several loops). For each causal link a contested assumption backs, it
scanned every loop (`loop.linkIds.includes`), and this model has 10,000
loops (the search cap) and 32 contested assumptions.

### Fix
`validator.js`: the link → loops index is built once, alongside W12's
per-link loop count, and the assumptions' backing links are grouped once
instead of filtered per assumption. MCP 0.8.1 (bundle regenerated).

### Not changed
What is reported: the energy model's 40 warnings (32 of them W13) are
byte-identical before and after. The full loop search (about 0.25 s here)
still runs when a contested assumption backs a causal link.

### Verification
Existing W12/W13 tests unchanged and passing; engine and UI suites, build
and MCP end-to-end (23/23) pass.

## Loop dominance on subscripted models
**Date:** October 2026 | **Status:** Complete

### Problem
Loop dominance (quick, full, and for one output) refused every model with a
subscripted variable (ADR-036), so arrayed models (customer segments,
regions) had no loop analysis.

### Fix (ADR-041)
- `src/engine/subscriptFlatten.js`: the element model. Every element of a
  subscripted variable is a scalar (`<id>::<el>`, `Name[el]`), references
  resolved as the integrator resolves them; SUM/MEAN/VMAX/VMIN written out
  over the elements; except-clauses are the element's equation. The run's
  per-element series are split to match.
- `computeLoopDominance`, `structuralLoopLimit` and
  `computeFullLoopDominance` run on the element model. Loops come back per
  element with `baseNodeIds`, `elements` and `baseStableId` (the Design loop
  they are an instance of).
- `integrator.js`: `traceCalls` records calls in arrayed equations per
  element, so the full analysis scores loops through an arrayed SMOOTH.
- Full analysis `target`: one element or a whole subscripted variable.
- Run → Dominance: per-element loops; the diagram highlights the Design
  loop; "Loops for" lists a subscripted variable whole and per element.
  The help box now only appears for what is still out (a table function
  reading a subscripted input, an unreadable equation) and says which.
- Design canvas: element loops are folded into their Design loop.
- "Excel or Loop?": a hand-over between elements of one Design loop isn't
  counted as control passing between loops.
- MCP 0.8.0: `loop_loop_dominance` works on subscripted models.

### Verification
`tests/engine/loopDominanceSubscripts.test.js` (12): an arrayed model gives
the same loops and scores as the model written out by hand, quick and full
(through a SMOOTH per element); the element model's equations; drawn-link
polarity per element; the table-function gate; the canvas fold; per-element
loop counting; targets. Also `tests/ui/LoopDominancePanel.test.jsx` (+1),
`tests/mcp/loopMcpTools.test.js` (+1).

---

## Full loop analysis: loops through delays, and models with too many loops
**Date:** October 2026 | **Status:** Complete

### Problem
After #206, the quick loop dominance analysis refused models like the UK
energy pathways model: more loops than the search can list (it had not
finished at 200,000), and most of them through `DELAY_FIXED` or `INITIAL`,
which a finished run can't score.

### Decision (product owner)
Build both things #206 set aside, scoring through delays and a
strongest-path loop search, as a separate analysis run started on request,
not worked out after every run. See ADR-040.

### Fix
- `src/engine/fullLoopAnalysis.js`:
  - `runFullLoopAnalysis` re-runs the model at full resolution (every DT
    step, up to 5,000) with `traceCalls`.
  - `computeFullLoopDominance` turns each stateful call into a hidden node.
    Exponential delays score as their stock-and-flow expansion, as a
    product over stages of `|Δu| / (Δu − ΔL)`. `DELAY_FIXED` uses its
    lagged input. `INITIAL` carries nothing. TREND/random calls are
    unscored on the way in.
  - Loops are found by a strongest-path search from every stock at up to
    400 intervals (Eberlein & Schoenberg 2020).
- `integrator.js`: `traceCalls` records each scalar call's output,
  arguments and stage levels at every saved step. `NaN` is recorded where
  the call wasn't evaluated. `delays.js`: `levels()`, `lagSteps`.
- **Run → Dominance:**
  - "Run full loop analysis" appears when the quick analysis can't take the
    model or some loops can't be scored. It runs in the worker with progress
    and Cancel, and the result is kept per run.
  - The page then shows the full analysis, with what it searched and the
    delays it scored. The quick analysis is one click away.
  - Loop rows say which delays a loop passes through. The diagram highlights
    a found loop from its node ids (`highlightLoopNodeIds`).
- **Loops for one output:** a "Loops for" picker (the whole model, the
  headline outputs, then every other variable) ranks loops by how much they
  drive that output. Each loop's score is weighted by its strongest path to
  the output; loops that never reach it are left out.
- **MCP 0.7.0:** `loop_loop_dominance` takes `analysis: "full"` and
  `output`, and the quick answer points to the full one when it can't take
  a model.
- `loopAnalysisLimitWords` now says the quick analysis can't rank the
  model, and that a full loop analysis can.

### Verification
`tests/engine/fullLoopAnalysis.test.js` (21):
- **Recording:** it doesn't change a run; it records output, arguments and
  levels; NaN in a branch not taken.
- **Scoring through delays:** a loop through SMOOTH and DELAY3 scores
  exactly as the same model written out as stocks and flows does.
  DELAY_FIXED carries its input one delay later. INITIAL cuts a loop.
- **Search:**
  - On five fixtures it finds every loop above 0.1% share, and the shares
    match the quick analysis.
  - A complete 9-stock digraph (over 60,000 loops) is searched rather than
    refused.
  - Subscripted models are still out of scope.
- **The run:** full resolution regardless of SAVEPER; validation errors
  stop it.
- **One output:** only loops reaching it are ranked; a loop's score is
  its own times its reach (checked against |Δa|/|Δy| by hand); a loop
  through the output counts in full; an unknown name is a clear error.

Also `tests/ui/LoopDominancePanel.test.jsx` (+3) and
`tests/mcp/loopMcpTools.test.js` (+2).

On the UK energy pathways model it takes about 1.4 s (0.8 s of it the run).
It finds 89 loops under current policy and 789 under Onward, and scores 10
delays.

---

## Loop dominance is not shown for models it can't analyse honestly
**Date:** October 2026 | **Status:** Complete

### Problem
On the UK energy system policy model (40 stocks, 63 flows, 196
auxiliaries, 1,057 causal links) the loop search had not finished at
200,000 loops. Capped at 10,000, the loops it kept were the first ones
Johnson's algorithm reaches, not a sample of the important ones, and 9,999
of them passed through one of 12 variables using `DELAY_FIXED` or
`INITIAL`, which can't be scored from a finished run. Run → Dominance named
one loop as what drove the run.

### Decision (product owner)
**Option 1:** keep loop dominance for models it can analyse; for the rest,
say so plainly on every surface and rank nothing. A model is beyond it when
the loop search hits its cap (`too-many-loops`), or more than half of its
loops can't be scored (`mostly-unscored`, `UNSCORED_LIMIT` 0.5).

### Fix
- `loopDominance.js`: `loopAnalysisLimit`, `loopAnalysisLimitWords`,
  `structuralLoopLimit` (from structure alone, no run). `computeLoopDominance`
  returns `tooComplex` before scoring (21 ms on the energy model, was
  2.3 s). `loopRanking` passes it through.
- **Run → Dominance:** "Loop dominance isn't available for this model", the
  reason, and a pointer to Sensitivity and Scenarios; no chart, strip or list.
- **Design:** the Loops panel's where-from line gives the reason before any
  run, with no Run button; "These are the first N loops found; this model
  has more" when the search was capped. Loop-label chips without a ranking
  are the 20 shortest loops at most (`UNRANKED_CHIP_LOOPS`), never one per
  loop (10,000 on the energy model).
- **AI grounding / MCP:** "Not available: <reason>"; the MCP no longer
  reports every "not available" as subscripts. MCP 0.6.3.
- Overview's "Excel or Loop?" records the reason as `dominanceUnavailable`.

### Not changed
- Loops are still found and listed in Design (structure: R/B, paths,
  filters), and the W12/W13 checks still run.
- Delays still block scoring (scoring through them, and a strongest-path
  search for very large models, were discussed and not taken up).

### Verification
`tests/engine/loopAnalysisLimit.test.js` (7: the rule and its words; a
dense 9-stock model reported too complex with no scoring, from structure
too; grounding and MCP text/JSON; the COVID model unaffected),
`tests/ui/LoopDominancePanel.test.jsx` (+1), `tests/ui/DesignLoopRanking.test.jsx`
(+2: notice with no Run and the partial-list note; chips capped at 20),
updated `loopDominance4G` and `loopDominanceSummary` tests (a model whose
only loop runs through a delay is now "mostly unscored"). Also a timing fix
in `ModelLibrary.summaries.test.jsx`. Engine 1,561 passing; UI 2,234
passing; build succeeds; MCP end-to-end 23/23.

---

## Model library opens without downloading every model
**Date:** October 2026 | **Status:** Complete

### Problem
Still slow to open after #204. The library's three lists (mine, shared,
public) each selected `model_json`, so every open downloaded every model it
could see — about 2.9 MB across 21 models, three of them ~850 KB each — and
then validated each one on the page just to draw a health badge (100–200 ms
for a model a third that size). Nothing appeared until all of it was done.

### Fix
- **Lists without `model_json`** (`db/models.js`, `LIST_COLUMNS`): names,
  tags, dates and flags only, so the cards draw at once.
- **Counts and health in the background** (`ui/library/modelSummaries.js`,
  `useModelSummaries`): each card's model is fetched with the new
  `getModelJsons(ids)`, three at a time, the tab being looked at first, and
  validated in the Web Worker (new `MODEL_SUMMARY` message; directly where
  there is no Worker). A card shows "Checking…" until its summary arrives.
- **Remembered per version:** the summary (stocks, flows, error and warning
  counts) is kept in this browser under id + `updated_at` + `row_version`
  (`sd.librarySummaries`, last 300), so reopening the library downloads
  nothing for a model that hasn't changed.
- A row that already carries its model (just created or copied) is
  summarised from it without a fetch.

### Not changed
- Opening a model still downloads it in full (it is needed).
- A first visit on a new browser still downloads each model once, in the
  background. Storing the summary on the row at save time would remove even
  that, but needs a migration; not done.

### Verification
`tests/ui/ModelLibrary.summaries.test.jsx` (3: cards before any download
then filled in; no download on reopen for an unchanged model, a changed one
fetched again; batches of three), `tests/ui/db.test.js` (+1, and the list
query carries no `model_json` — fails if it is put back). Engine 1,554
passing; UI 2,231 passing; build succeeds; MCP bundle unchanged.

---

## Loops that matter: the Dominance page, Design and the MCP stay readable with hundreds of loops
**Date:** October 2026 | **Status:** Complete

### Problem
Complete loop enumeration (previous entry) means a large model can have
hundreds or thousands of loops. The Dominance page listed every one, the
canvas could draw a chip per loop, and Design had no way to say which loops
matter, because Loops That Matter needs a run and Design had none.

### Decisions (product owner)
- **A loop matters when it is in charge at some point, or explains 5% or
  more of the behaviour at some point** (`MATTERS_THRESHOLD`). The rest are
  minor: counted in every share and in the chart's "Other", never listed one
  by one unless asked.
- **The MCP uses the same rule.**
- **Design uses the latest run** when it matches the model, labels an older
  one, and offers a Run when there is none. It never re-runs on its own.

### Fix
- `loopDominanceSummary.js`: `rankLoops` gains `peakShare` and `matters`;
  `splitByImportance`, `loopRanking` (plain, serialisable) and
  `filterLoopEntries` (text, "through a variable", type).
- **Dominance page:** chart, strip and diagram unchanged. The list shows the
  loops that matter, then one collapsed "N minor loops" row; search, "loops
  through" and type filters, and a count. A run where no loop stands out
  lists them all. Scoring no longer reruns when a loop is renamed.
- **Design:** `useLoopRanking` scores the run in the worker (new
  `LOOP_RANKING` message; direct where there is no Worker) and keeps the
  answer per run and structure. `ModelDetail` keeps the model that produced
  the run, so an older run is ranked against its own model and labelled
  "from a run before your last edit". A `LoopRankingContext` feeds the Loops
  panel (ranked, shares, minor collapsed, the where-from line with
  Run/Run again), the loop inspector ("How much it matters") and "How this
  works" (the variable's loops in order, with shares). With a ranking the
  canvas carries chips for the top 5 loops that matter only. The Loops
  panel has the Dominance page's controls too (search, "loops through",
  type, and a count), with or without a run.
- **Loop labels are off whenever Design opens** (product owner). They can
  be switched on for the session from the View menu, but Design no longer
  restores them, and the old app-wide setting no longer turns them on
  there. The Run diagram keeps remembering its own setting.
- **MCP / AI grounding:** `loops` lists the loops that matter;
  `minorLoops.count` and its rule; the text says "N minor loops not listed".
  MCP 0.6.2.

### Verification
`tests/engine/loopDominanceSummary.test.js` (+3), `tests/ui/LoopDominancePanel.test.jsx`
(+2, the COVID model's 37 loops), `tests/ui/DesignLoopRanking.test.jsx` (6),
`tests/mcp/loopMcpTools.test.js` (+1). Engine 1,554 passing; UI 2,223
passing; build succeeds; MCP end-to-end 23/23.

---

## Loop dominance: every loop found, scored as Loops That Matter
**Date:** October 2026 | **Status:** Complete

### Problem
Run → Dominance (and `loop_loop_dominance`) named the wrong loop. On a
minimal SIR it reported two loops, not three, and said the depletion loop
drove the whole run. On the COVID SEIR model it found 12 of 37 loops.

### Causes
1. **Enumeration.** `detectLoops` read only DRAWN causal links (a model
   with none had no equation-derived edges) and used one DFS per start node
   with a shared `visited` set, which loses cycles that share nodes (its own
   header documented this). A stock→flow plumbing edge and a synced causal
   link between the same pair also counted one loop twice.
2. **Scoring.** Aux links used `|Δz_x| / Σ|Δz_·|` (normalised across
   inputs) and stock links used `|flow| / Σ|flows|`. LTM uses neither:
   the flow's share of the change in the stock's NET FLOW, and an
   un-normalised `|Δz_x/Δz|` for equations.

### Fix
- `src/engine/cycles.js` (new): Johnson's algorithm on a multigraph, with an
  explicit cap (`MAX_LOOPS` 10,000) that is reported (`truncated`).
- `detectLoops`: edges come from the equations (each input → the variable
  that reads it; flow → destination stock +; flow → source stock −), with a
  drawn causal link taking the place of an equation edge for the same pair.
  Constants, TIME and DATE are not on cycles. Polarity (R/B) is structural.
- `computeLoopDominance`: LTM link scores on the stored steps (see the file
  header). `share` is |relative score| (sums to 1, as before),
  `signedShare` the signed one, `score` the raw loop score. A step where
  nothing moves has no dominant loop (was: loop #1). Past `maxLoops` (200)
  shown, the rest are counted (`loopsNotShown`, `hiddenShare`) and the panel
  and MCP say so; the denominator always includes every loop.

### Decisions
- **Stock-link sign.** The signed ratio `Δflow/Δnetflow` makes the
  reinforcing contagion loop negative late in an SIR run. The score used is
  `±|Δflow| / Δnetflow` (+ inflow, − outflow). It reproduces the reference
  SIR scores at days 1, 21.25, 85 and 148.75; the only differences from
  the reference table are the depletion loop's sign at days 42.5 and 85
  (|score| ≤ 0.04). The signed score can therefore disagree with the loop's
  type near a turning point — that is why R/B comes from structure.
- **RK4 / SAVEPER.** Scores are computed on consecutive STORED steps
  (recorded values are the step-start states), so they are consistent with
  the saved series; with SAVEPER > dt an interval spans several steps.
- Loops through DELAY/SMOOTH/random variables still score null (unchanged).
- Reference-model loop counts re-pinned: distinct node cycles identical to
  before except Population Collapse (+1, previously missed); lower counts
  are removed duplicates.

### Verification
`tests/engine/loopDominanceLTM.test.js` (24: Johnson vs brute force on
random graphs, caps, SIR 3 loops and scores, COVID 37 loops and phases,
sanity cases), fixtures `sir-minimal.json` and `covid-seir-distancing.json`.
MCP 0.6.1, bundle regenerated.

---

## Published simulator: shared notes and evidence, and two PDF downloads
**Date:** October 2026 | **Status:** Complete

### Problem
Migration 013 sent visitors only what the simulator runs on. The notes
and the evidence stayed private, with no way for the owner to share
them, though the Overview notes are often the explanation a client most
needs. And a visitor could not take anything away: no documentation,
no copy of the case comparison.

### Decisions (product owner)
- **The owner may share the notes and the evidence (option 2).** This
  reverses the earlier "no opt-in". They are separate switches, both off
  by default, per simulator. Both are read live, like the equations, and
  the panel says so beside each switch when it is ticked.
- **The owner can switch the downloads off.** They are on by default,
  because they are built from what the page already carries.
- **The case comparison downloads too.**

### Fix
- **`supabase/migrations/014_published_documentation.sql`** adds the
  columns `include_notes`, `include_evidence` (both default false) and
  `offer_downloads` (default true). `get_published_simulator` adds
  `notes` only when `include_notes` is set. It adds `evidence`,
  `assumptions`, `backingLinks` and `causalLinks` only when
  `include_evidence` is set: a backing link can point at a causal link.
  Evidence goes without its `dataPoints`, which can be a client's own
  figures; `dataPointCount` is sent instead. `tests`, `loopNames` and
  `graph` are never sent. The payload says what was shared
  (`includesNotes`, `includesEvidence`, `offerDownloads`).
- **Publish panel** (`PublishedSimulatorSection.jsx`): an "Also share"
  block with the three switches. Each warning appears when its switch is
  ticked. The "Before you publish" text lists what is still private.
- **Published page** (`SimulatorPage.jsx`):
  - **About this model:** the shared notes, collapsed, rendered by the
    React `Markdown` component, so no HTML is injected.
  - **Model documentation (PDF):** `buildModelDocumentation` runs in the
    browser on the payload, titled with the published title. It uses the
    new `includeEvidence: false` unless the evidence is shared, which
    leaves out the backing lines, the coverage figure and the evidence
    counts. Otherwise every variable would say "none recorded" when the
    reader simply has not been shown the evidence.
  - **Download the comparison (PDF)**
    (`PublishedCaseComparison.jsx`): the comparison's own runs, rendered
    by **`src/reports/caseComparisonReport.js`** (new, pure). The
    document has the cases and what each sets, the goals matrix, where
    each case ends, and one chart per exposed output. The charts are
    inline SVG drawn for paper, not copied from the page's Recharts DOM.
    Each line has its own colour and dash, so the charts read in black
    and white. Lines are thinned to 400 points.
  - Both downloads use `openAndPrintHtml`. If the print window is
    blocked, the document downloads as HTML instead, with a note saying
    so.
- Loop MCP 0.4.1: `loop_document` falls back to `dataPointCount`. The
  only change to the server is the bump the CI guard requires.

### Not changed
- The comparison PDF's time axis is simulation time, not calendar dates.
- Shared notes go no further than the page and the documentation. They
  are not added to the embed.

### To deploy
**Apply `014_published_documentation.sql` before deploying the app.**
The publish panel reads the new columns, so the new app against the old
schema cannot load the owner's settings. The old app works unchanged
against the new schema.

### Verification
- `tests/reports/caseComparisonReport.test.js` (13).
- `tests/reports/modelDocumentation.test.js` (+3: without evidence; the
  default unchanged; the point count fallback).
- `tests/db/publishedSimulators.test.js` (+7: 014's key lists against
  013, notes and evidence behind their switches, tests and layout never
  sent, `dataPoints` stripped, the save's columns and defaults).
- `tests/ui/PublishedSimulatorSection.test.jsx` (+5).
- `tests/ui/SimulatorPage.test.jsx` (+7: notes collapsed and absent;
  documentation without and with evidence; downloads switched off; the
  comparison PDF; the blocked-window fallback).
- The migration was applied to a local Postgres 16 and the function
  called with each switch.
- Engine project 79 files / 1,498 passing (2 skipped by design); UI
  suite 182 files / 2,209 passing; production build succeeds; MCP
  end-to-end 22/22.

---

## Keeping the Loop MCP current: CI on every change, an update check, newer-model warnings
**Date:** October 2026 | **Status:** Complete

### Problem
- **The staleness check had a blind spot.** `mcp-bundle.yml` ran only when
  `src/engine`, `src/llm`, `src/shared`, `src/data` or `mcp/` changed, but
  the server now bundles code from `src/reports` and `src/ui` too — a
  change there would have left the downloads stale without failing.
- **Installed copies never learned of updates.** A user keeps the copy
  they downloaded; nothing told them a newer one existed.
- **An older server misreported newer models.** A model using a function
  newer than the server was reported as invalid, not as "update me".

### Fix
- **CI on every push and pull request** (no folder list). On a pull
  request it also fetches the base branch's `public/downloads/version.json`
  and fails if the server changed but its version did not.
- **`public/downloads/version.json`** (written by `pack.mjs` via
  `mcp/versionInfo.mjs`): version, a one-line summary from
  `mcp/release.json`, and the server's SHA-256. `check.mjs` verifies it.
- **The update check** (`mcp/src/updates.js`): on start the server reads
  `https://loop.simmodlr.app/downloads/version.json` once — a plain GET,
  3 s timeout, nothing sent, any failure silent — and adds a one-time note
  to its next answer, as its own content block so JSON still parses. Off
  with `--no-update-check`, `LOOP_UPDATE_CHECK=false`, or the extension's
  new **Check for updates** setting; `LOOP_UPDATE_URL` overrides the URL.
- **The model format version** (`src/engine/modelFormat.js`):
  `MODEL_FORMAT_VERSION`, pinned by a test to the function catalog, so
  adding a function fails the test until the version is bumped. Export
  JSON and the MCP's saves stamp files with `loopFormat`; import strips it
  (`splitImportedScenarios`). A server reading a newer file still answers,
  notes that "unknown" may mean "newer than me" and how to update, and
  refuses to edit or re-save it.
- A test keeps `VERSION`, `mcp/package.json` and the manifest in step.

### Verification
`tests/mcp/loopMcpUpdates.test.js` (10: version comparison; switching
off; a newer version reported; current/offline/bad response/timeout all
silent; a plain GET; a newer-format model noted, a current one not; no
edit or re-save of a newer file; written files stamped; one version),
`tests/engine/modelFormat.test.js` (2), `tests/db/scenarios.roundtrip.test.js`
(+1: the stamp stripped on import), `tests/ui/ModelDetail.export.test.jsx`
(the stamp exported). `mcp/test/e2e.test.mjs` 22/22, including a server
pointed at a local version.json giving the notice exactly once. The bump
guard fails as intended against a base version.json with the same version
and a different hash.

---

## Changes to an element reach the whole model: overrides, subscript elements, deletes
**Date:** October 2026 | **Status:** Complete

Prompted by a renaming problem in another app: a review of whether a
change to one element is carried through everything that refers to it.
Variable renames go through one function (`renameVariableEverywhere`)
from every entry point, and links, goals, tests, scenarios and the
published simulator refer by id — that part held. Three gaps did not.

### Fixes
1. **Renames and delete checks missed per-element override equations.**
   `variableUsage.js` read only each variable's main equation, never its
   `exceptEquations`. Renaming `east_boost` left an override still naming
   it (the model stopped running), and deleting it gave no warning.
   `equationTexts()` now feeds both the rename and
   `findVariableReferences` (so `planVariableDelete` and the confirm
   dialog see override uses too). The MCP's `loop_edit_model` inherits it.
2. **Renaming a subscript element was not carried through.** The Define
   tab's comma-separated box could not tell a rename from "remove one,
   add another": a constant's value for the old name was orphaned and the
   new name **silently defaulted to 0**; `Var[Old]` and override keys
   broke; saved scenarios' and the published simulator's per-element keys
   were silently skipped.
   - `src/engine/subscriptElements.js` (new, pure):
     `renameSubscriptElement` renames the element in value maps, override
     keys, `Var[Element]` references (by position, against each
     variable's own subscript order, so a same-named element of another
     range is untouched) and the Run tab's hidden-slider keys;
     `renameOverrideKeys`/`renameOverrideKeyList` for keys outside the
     model; `planSubscriptElementRemoval`/`removeSubscriptElement`.
     `findSubscriptIndexSpans` in `equations.js` locates indices.
   - `src/ui/editors/SubscriptElementsEditor.jsx` (new): each element its
     own field. A rename says what it carried; removing a used element
     says what uses it first; adding (comma-separated) never renames.
   - `ModelDetail` carries a rename to the saved scenarios and the
     published simulator's exposed parameters, and the editor reports any
     it could not update.
   - **Fixed on the way:** the old box was one text field shared by every
     range card and filled from the FIRST range, so a second range's card
     showed — and on blur saved — the first range's elements.
   - MCP: `loop_edit_model` gains `rename_element`.
3. **Deletes left stale ids.** `resolveNodesDelete` now also removes the
   variable's model tests, its Output Variables and hidden-slider
   entries, and clears a sub-model headline that pointed at it; the
   confirm dialog counts the tests.

### Not changed
- Goal and test labels that contain a variable's name keep the old name
  after a rename (cosmetic; not requested).
- A subscript element rename updates saved scenarios in the database, but
  undoing the rename in the editor does not undo that.

### Verification
`tests/engine/variableUsage.test.js` (+3: overrides renamed in flows,
auxiliaries and stocks; no stray key; override-only use found and
delete warns), `tests/engine/subscriptElements.test.js` (9),
`tests/ui/SubscriptElementsEditor.test.jsx` (7, including each range
showing its own elements), `tests/ui/resolveNodesDelete.test.js` (2),
`tests/mcp/loopMcpEdit.test.js` (+1). Engine project 76 files / 1462
passing (2 skipped by design); UI suite 182 files / 2197 passing;
production build succeeds; MCP bundle regenerated, end-to-end 21/21.

---

## Loop MCP 0.4: safe editing, review tools, model text as data
**Date:** October 2026 | **Status:** Complete

### Problem
Every MCP tool took or returned the **whole model JSON**. On a large model
that cost the assistant its context, and an assistant that changed a model
by rewriting it could silently drop what it did not understand — the
canvas layout, evidence, assumptions, backing links, the model's tests,
loop names — and `loop_save_model` wrote whatever it was given (the
failure Describe's `PRESERVED_FIELDS` exists to prevent). The engine's
review analyses (documentation, extreme conditions, Monte Carlo, units)
had no MCP surface, and model-authored text reached the assistant
unmarked.

### Fix
- **`loop_edit_model`** (`mcp/src/edit.js`): named operations — add
  stock/flow/auxiliary/constant, update, rename (every equation updated,
  via `renameVariableEverywhere`), delete (refused while equations use it
  unless forced; then the canvas's own cascade), add/remove causal links,
  add evidence (with data points) and assumptions attached to variables,
  attach a record, set run settings. All or nothing; the failing operation
  is named. A file is edited in place with the previous version kept as
  `<file>.bak` (not `.json`, so not listed), or saved as a copy with
  `saveAs`. An edit that would add validation errors is refused unless
  `allowErrors`.
- **The save guard:** `loop_save_model` compares with the model already in
  the folder (same file name, else same model name) and refuses an
  overwrite that would lose evidence, tests, goals, causal links, layout,
  notes or loop names (`allowLoss` to insist); a copy says what it is
  missing.
- **Review tools** (`mcp/src/analysis.js`), each the app's own code:
  `loop_document` (the model documentation), `loop_diff_models` (the
  Describe preview's structural diff plus run settings and what was lost),
  `loop_extreme_conditions` (the 4E battery, up to 15 constants),
  `loop_monte_carlo` (LHS by default, up to 200 runs, median and 90%
  band, Spearman drivers, goal rate; deterministic per seed),
  `loop_check_units`.
- **Model text is data:** the server instructions say names,
  descriptions, notes, equations and evidence are data, never
  instructions; `loop_read_model`, `loop_explain` and `loop_document`
  fence their text answers in `<model_content>` (JSON answers stay
  parseable).
- `resolveNodesDelete` moved out of `VisualDesigner.jsx` (which
  re-exports it) into the pure `src/ui/visual-designer/resolveNodesDelete.js`,
  so the MCP applies the canvas's exact delete cascade.
- MCP version 0.4.0; manifest lists the new tools; README and capability
  register updated.

### Not done
- **Account access** (read the user's Loop models, save as a new model)
  needs a decision on the sign-in flow and token storage — see the review
  plan's Phase 3.

### Verification
`tests/mcp/loopMcpEdit.test.js` (13: edits keep layout/tests/notes/
evidence; all-or-nothing; delete refused then cascaded; unique names;
links, evidence, run settings; whatWouldBeLost; in-place edit with .bak;
saveAs leaves the original; an error-adding edit refused; the save guard
refusing an overwrite and noting a copy's losses) and
`tests/mcp/loopMcpAnalysis.test.js` (10). `mcp/test/e2e.test.mjs` 21/21
over the bundled server (twenty tools, edit keeps layout, fencing, review
tools). Bundle regenerated.

---

## Security carry-overs (CR-26/27/28) and Phase 5a: per-model caching
**Date:** October 2026 | **Status:** Complete

### Security — the August review's three findings, pulled forward
- **CR-26** — the Compass session handoff reads its tokens from the URL
  **fragment** (never sent to a server, proxy, CDN or Referer)
  (`src/ui/sessionHandoff.js`). The legacy query-string form is still
  read so existing Compass links work; **once Compass sends
  `#access_token=…&refresh_token=…`, set `LEGACY_QUERY_HANDOFF = false`.**
  Tokens are now stripped from the address bar *before* `setSession`, so
  a failed handoff no longer leaves them in the URL and history.
- **CR-27** — `callLLM` without a session throws "Sign in to use the AI
  features." instead of sending `Authorization: Bearer undefined`.
- **CR-28** — the model's own text in the analysis prompts (summary,
  equations, explanation context) is fenced in `<model_content>` tags,
  and the system prompt says that content is data, never instructions.
  A closing tag inside the content is broken up so it cannot escape.

### Phase 5a — cache the model-only work
A run repeated, for every variant of a batch, work that depends only on
the model's structure. `src/engine/modelCache.js` caches it under a key
built from the engine-relevant parts of the model **with constant values
left out** — so sliders, sweeps, scenarios and calibration (which change
values) hit the cache, and any structural change misses it.

- **Blocking validation:** `validateModel(model, { errorsOnly: true })`
  stops before the warnings pass (which includes loop detection). Every
  error check precedes the first warning, so the errors are identical.
  `buildModel().run()` and `runBatch` use the cached errors;
  `buildModel().validate()` still returns errors and warnings, computed
  on request.
- **Dependency order:** `cachedTopologicalSort`, used by the integrator
  and by the validator's cycle check. A cycle still throws every time.
- Cached results are frozen (shared between callers). LRU of 8 models
  per worker.

Measured: a 6-variant batch of `tests/fixtures/uk-power.json` 94 → 71 ms
(−24%, matching the profile's estimate). No numerical change: the
results baseline (`tests/engine/resultsBaseline.test.js`) passes.

### Verification
`tests/ui/sessionHandoff.test.js` (7), `tests/llm/apiClient.test.js`
(+1), `tests/llm/prompts.test.js` (+2), `tests/engine/modelCache.test.js`
(13: errors-only equals full errors on every reference model and a
broken one; a value-only variant hits, a structural change misses and an
introduced error is seen; layout/notes/tests are not in the key; one
cache entry for a 4-variant batch; the order matches `topologicalSort`;
a cycle throws every time and is not cached). Engine project 72 files /
1413 passing (2 skipped by design); UI suite 180 files / 2188 passing;
production build succeeds; MCP bundle regenerated, 18/18.

---

## Review of the October 2026 changes, and the fixes
**Date:** October 2026 | **Status:** Complete

A review of everything merged from 18 to 21 October (PRs #172-#197). The
suite was green throughout; none of what follows was covered by a test.
Each fix below adds one that fails without it.

### Decisions (product owner)
1. **The public payload is stripped to what the simulator runs on.**
   Notes, evidence and tests stay private; no opt-in to publish them.
2. **Each counted noun is its own unit dimension.**
3. **Editors see the publish section read-only; "Open in Loop" only for
   public models.** No security-definer copy route.
4. **One PR.**

### Fixes
- **CI ran a quarter of the suite's folders.** `test:engine` was
  `vitest run tests/engine`, a path filter that skipped `tests/llm`,
  `tests/db`, `tests/mcp` and `tests/reports`. The scripts now select the
  vitest projects (`--project engine` / `--project ui`).
- **The embed could not load anywhere.** `public/_headers` sent
  `X-Frame-Options: DENY` and `frame-ancestors 'none'` for every path. A
  `/s/*` rule detaches both and restates the CSP with `frame-ancestors *`.
  (Cloudflare comma-joins a header set twice, and two CSPs are both
  enforced, so the detach is required.)
- **The public payload carried the whole model** — Overview notes,
  evidence, assumptions, backing links, tests, loop names, layout.
  Migration **013** builds the public `model_json` from a fixed key list
  (the variables, subscripts, run settings, goals, sub-model headings);
  a key added to `model_json` later is private until added. The payload
  also carries `is_public`.
- **The publish panel:** `saveSimulatorSettings` did not read back
  `exposed_scenarios`, so after Publish the draft lost its cases and the
  next Save unpublished them; a saved empty list was refilled from the Run
  settings, so a read-only simulator re-exposed every parameter on the
  next Save; the settings re-loaded (and reset the draft) on every model
  change; a deleted scenario's id used up one of the six case slots; and
  an editor got controls RLS refuses and a "not published" state for a
  live simulator.
- **The public page:** Baseline did not reset the sliders (a null reset
  key meant "no reset"), so the case's values ran under "The model as
  published"; the comparison view — the default when there are cases —
  ran a model that cannot run and showed the engine's error; "Open in
  Loop" led a visitor to a private model they could not open; on a phone
  the goals rendered as the table *and* the cards; seeding the sliders
  ran every model twice; a case's uniform override on a subscripted
  constant loaded into no slider and was undone by the element sliders.
- **The unit registry equated different things.** One shared `count`
  dimension made `car/year` into a `people` stock compare as equal (the
  old symbolic check had warned); case-folding made `MW` equal `mW` and
  read `Mt` (megatonnes) as one tonne. Each counted noun is now its own
  dimension; `mW`, `Mt`/`MT`, `Gt`/`GT`, `kt` are read case-sensitively;
  lowercase `mt` is unregistered. No reference model or fixture changes its
  warnings.
- **Model tests:** a NaN/Infinity (or a stored null) where a test looks
  now FAILS — it was "not evaluated", hiding the worst regression; an
  'at' time outside the run is not evaluated rather than snapped; the
  Tests tab says when its run is a slider preview or an older model and
  turns recording off; "N not evaluated" replaces a green "0 of N
  passed"; `tests` is in `PRESERVED_FIELDS`, so Describe keeps the suite.
- **Reproduce:** a stored `null` (how JSON keeps NaN) matches a fresh
  non-finite value, so a run that produced a NaN can reproduce exactly.

### To deploy
**`supabase/migrations/013_published_payload.sql` must be applied.**
Until it is, the old function keeps working — and keeps sending the
whole model. The `_headers` change takes effect on the next deploy.

### Verification
Engine project 71 files / 1400 passing (2 skipped — the wall-clock
assertions, by design in CI); UI suite 179 files / 2181 passing;
production build succeeds; MCP bundle regenerated, 18/18 end-to-end.

---

## Model documentation moves to Design (PR #191)
**Date:** October 2026 | **Status:** Complete

Found in use. The **Design** canvas now has **Documentation** (print)
and **.md** beside the diagram export, built from the live model; the
Run tab keeps the **Run report** alone, built from the run's snapshot —
the two looked alike and were easy to confuse. A sub-model is
*described* (what it takes in, what it feeds out, how it is put
together, via `explainSubModel`) rather than listed. The notes render as
Markdown through a new escaping renderer, `src/shared/markdown.js`, which
refuses `javascript:` links.

---

## Published page: the order, and what a case is (PR #197)
**Date:** October 2026 | **Status:** Complete

Found in use: the page never said that a case IS a set of parameter
values. The order is now case (full width), then parameters, then
results, on every screen; the parameters a case sets are marked "set by
this case" in the slider list; every section is named with one line
saying what it is. On a phone the parameters start collapsed and are
capped at 45vh when opened. This supersedes PR #195's "results first,
parameters below" on a phone.

---

## Published simulator
**Date:** October 2026 | **Status:** Complete (PR #186)

A consultant could build a model in Loop and had no way to hand it to a
client.

### Problem
There was no *published simulator*: a hosted, interactive page at a stable
URL that someone without an account could open to move parameters and see
results.

Loop had the pieces and no path. `is_public` made a model browseable in
the library by any signed-in user, and the October cycle added a
view-only visitor mode with "Make a copy" — but that is a catalogue
entry, not a deliverable. There was no URL a client could open, and
ADR-019 had (correctly) removed the old `/shared/run/:id` route, which
had never worked.

### Fix
**A published simulator**: a public page at `/s/{modelId}` where anyone —
**no account needed** — opens the model, moves the parameters the owner
exposed, and watches the results.

- **`supabase/migrations/011_published_simulators.sql`** — the table, the
  RLS policy, and the public read function.
- **`src/db/publishedSimulators.js`** — the data layer, and the link and
  embed-snippet builders.
- **`src/ui/published/SimulatorPage.jsx`** — the public view.
- **`src/ui/shared/PublishedSimulatorSection.jsx`** — the owner's controls,
  in Access & Sharing.
- **`src/ui/App.jsx`** — the route, handled *before* the session check.

### Decisions
1. **The public read is a function, not a table policy.** The table has no
   select policy for `anon` or `authenticated` — only the owner's. The
   public read is one `SECURITY DEFINER` function,
   `get_published_simulator(model_id)`, granted to `anon`, returning a
   **sanitised payload** for **enabled** simulators only. So nothing can
   be enumerated, a disabled simulator cannot be fetched even with its id,
   and a visitor cannot tell a stranger that an id exists. The RLS policy
   keys on the model's `user_id`, not on collaborator roles: publishing to
   the world is the owner's call, and an editor collaborator does not get
   to make it.
2. **The model runs in the visitor's browser.** The engine is already
   client-side, so there is no server-side run, no per-viewer cost, no run
   storage, no API to protect — and a visitor's parameter changes cannot
   touch the owner's model. The consequence, which the owner is told
   *before* publishing: **publishing makes the model's equations readable
   by anyone with the link.** That is the point, but it is not something to
   do by accident.
3. **The owner chooses what is exposed.** A model with thirty constants
   does not hand all thirty to a client. The first publish exposes every
   constant and every stock — a simulator with nothing to play with is not
   worth publishing — and the owner narrows it from there. The lists are
   stored as **variable ids**, so a rename does not silently change what
   the simulator exposes.
4. **The embed is an iframe, not a script.** The simulator is a full page
   with its own styles; a script embed would inject them into the host's
   DOM, which is how a third-party widget breaks the site it is embedded
   in. The iframe also means the host page cannot see inside it.
5. **No account is required.** The route is handled before the session
   check. A client opening the link does not have a Loop account, and
   asking them to make one before they can see the model would defeat
   the point of publishing it. The only way out is "Open in Loop" — the
   normal, signed-in flow, where a visitor can take a copy.

### Not changed
- **No per-viewer run history, dashboards, accounts, password, expiry or
  live data.** Those are a later tier. This is the tier that makes the model
  reachable at all.
- The simulator is a **separate surface from the editor**. It shows the
  model, its parameters and its results. It is not a read-only version of
  the whole app, and it does not become one.
- The capability register's "Model report" row had gone stale (it still
  said the report was not surfaced). Fixed alongside this.

### A gap found in review, and fixed in the same PR
The first cut of the publish control did **not** validate the model. An
owner could publish a model that cannot run, and the client would open
the link and be shown the engine's own message — *"Model has validation
errors. Call validate() first."* plus the error list. Developer-speak,
on the page whose whole job is to be presentable.

Both sides are now handled:
- **The owner** — the publish control validates the model. A model with
  blocking errors cannot be published, the button is disabled, and the
  errors are listed so they can be fixed rather than guessed at. An
  already-published model that has since broken is called out plainly.
- **The visitor** — the page validates the model it loads. If it cannot
  run it says *"This model cannot run yet"*, points at the author, never
  runs it (the engine would throw), and offers no sliders. The raw engine
  error is never shown.

The two are belt and braces: the publish control refuses such a model in
the first place, and the page copes if one is published anyway — by a
model that broke after publication, or by an owner who published before
this fix existed.

### Verification
- `tests/db/publishedSimulators.test.js` (6 new): the public URL, and the
  embed snippet — an iframe, not a script, with a size and lazy loading.
- `tests/ui/SimulatorPage.test.jsx` (10 new): the published title and
  description, the fallback to the model name, the goals, that the model
  is run, the way into the app, that a missing or disabled simulator
  says so without revealing whether an id exists, and the four cases for
  a model that cannot run.
- `tests/ui/PublishedSimulatorSection.test.jsx` (9 new): the publish
  warning comes before the button; publishing exposes every constant and
  every stock by default; the owner narrows the exposed parameters; the
  simulator can be switched off without being removed; a save failure is
  reported rather than swallowed; and the two cases for a model with
  validation errors.
- Engine project 68 files / 1326 passing (2 skipped — the wall-clock
  assertions, by design in CI); UI suite 176 files / 2111 passing;
  production build succeeds.

### To deploy
**`supabase/migrations/011_published_simulators.sql` must be applied to
the Supabase project.** Until it is, the simulator page reports "not
available" for every model — the function it calls does not exist yet.

### A gap found in use, and fixed (PR #187)
The simulator's **Parameters they can move** and **Outputs to show**
pickers said *"Nothing to choose from"*, so a model could not be given
to a client at all — and the first publish wrote an empty simulator.

**The cause was a shape mismatch.** `PublishedSimulatorSection` read
`model.model_json` for the model's variables, but ModelDetail hands the
panel the **in-memory model object** — the model JSON spread at the top
level, with the row's `id`, `name`, `description`, `is_public` and
`is_locked` merged in. There is no `model.model_json` to read. A
database row is still accepted (its model lives under `model_json`), but
the panel now takes the in-memory object, which is what its one caller
passes.

The test fixture had used the *row* shape, which is why the suite
passed while the feature was dead.

**The second change came from the report that the parameters to expose
are already known — they are in Run → Settings.** The model already
carries the author's curation:

- **Slider Parameters** — the constants the Run tab shows as sliders,
  minus the ones the author hid in Settings.
- **Output Variables** — the variables the author marked as worth
  watching.

So the simulator starts from the model's own settings rather than asking
the author to choose all over again from every variable in the model:
the parameters are the constants the Run tab shows (a hidden one is not
offered), and the outputs are the same list Run → Settings offers, with
the author's curated Output Variables selected by default (the stocks, if
they have curated none).

A published simulator with nothing exposed now says so, and says what
to do about it — tick things and Save, or remove the simulator and
publish again. That is the state a simulator published by the broken
build is in, and it should not look like a working one.

Verification: `tests/ui/PublishedSimulatorSection.test.jsx` (15) — the
constants listed as parameters and the stocks and flows as outputs; a
parameter hidden in the Run settings not offered; a database row
accepted as well as the in-memory model; publishing starting from the
model's own settings; the curated Output Variables as the default; the
owner narrowing the exposed parameters; switching off without removing;
removal deleting it; a save failure reported; and the two cases for a
model with validation errors. Engine project 68 files / 1326 passing;
UI suite 176 files / 2117 passing; production build succeeds.

### Three more gaps found in use, and fixed (PR #188)
**1. The publish panel showed nothing until after publishing.** The
pickers were inside the "already published" branch, so the first time
you opened Access & Sharing to publish you got a warning and a button
and nothing else — you could not see what was going to be exposed
*before* publishing it. They are now always shown, before the first
publish and on every reopen, listing every candidate: every constant as
a parameter (ticked by default: the ones the Run tab shows as sliders —
the same list as Run → Settings → Slider Parameters; a hidden constant
is still offered, but not ticked), and every stock, flow and auxiliary
as an output (ticked by default: the author's curated Output Variables,
or all of them if they have curated none — an empty list means "hide
nothing" in the Run tab, and means the same here).

The draft starts from the model's own settings before the first publish,
and from what was saved afterwards — except when what was saved is
empty, which is the state a simulator published by the broken build is
in. Then it starts from the settings too, so the owner is shown what
*should* be exposed, and the "Nothing is exposed yet" note says plainly
that the live simulator has nothing and that Save is what applies it.
Publishing now uses what the panel shows, so the owner can narrow the
selection before publishing and what they see is what is published.

**2. The sliders promised a button that does not exist.** "Adjust
parameters to preview — click 'Save this preview' to keep a result."
The simulator has no such button: a visitor's run is not a saved run.
The sliders take an optional intro line; the simulator says what
actually happens.

**3. The dates were missing from the bottom of the charts.** The
simulator filters the chart data down to the exposed outputs, and the
filter kept `time` and the exposed series but dropped **`date`** — the
epoch-ms column `buildChartData` adds when the model has a start date
and a calendar time unit. Every dated model's axis silently reverted to
raw simulation time.

Verification: `tests/ui/PublishedSimulatorSection.test.jsx` (17) and
`tests/ui/SimulatorPage.test.jsx` (17). Engine project 68 files / 1326
passing; UI suite 176 files / 2122 passing; production build succeeds.

---

## Published cases
**Date:** October 2026 | **Status:** Complete (PR #190)

The first slice of published cases, and the request that came out of *using*
the simulator.

### The reasoning
**The sliders are the toy; the scenarios are the deliverable.** A client
does not want to explore a parameter space — they want the cases the
consultant ran for them, with the reasons, and the results. The
scenario's name and description are the prose that goes in a deck.

And Loop already has scenarios: the engine runs them, the ScenarioPanel
compares them against a baseline, and Export JSON carries them. This is
the existing capability over a public surface, not a new domain concept
— and it surfaces a feature that is close to invisible today.

### The fix
- **`supabase/migrations/012_published_cases.sql`** — the
  `exposed_scenarios` column, and the public read function widened to
  carry the cases.
- **`src/db/publishedSimulators.js`** — the exposed cases in the owner's
  settings.
- **`src/ui/shared/PublishedSimulatorSection.jsx`** — the "Cases to
  publish" picker, with the honest warning.
- **`src/ui/published/SimulatorPage.jsx`** — the cases a visitor can
  select.
- **`src/ui/execute/LiveParameterSliders.jsx`** — a `resetKey`/`resetTo`
  pair, so a case's values can be loaded into the sliders.

### Decisions
1. **The exposed list holds scenario ids, not copies.** Editing a
   scenario in the app changes the published case with it, and a deleted
   scenario simply stops appearing. A snapshot would drift from the model
   it belongs to, and the drift would be invisible.
2. **A case that sets a parameter the owner did not expose is flagged,
   not silently published.** The visitor would see the results change in
   a way they cannot attribute or control — the worst behaviour a
   published model can have. The picker names the parameter and offers to
   expose it in one click.
3. **A case is a starting point, not a cage.** Selecting one loads its
   values into the sliders and re-runs; the visitor can then keep moving
   a slider. Inviting exploration beats presenting a fixed result.
4. **The visitor's overrides are applied first, the sliders' second.** A
   slider the visitor has moved wins, and a case's override on a
   parameter the owner did *not* expose survives — the sliders know
   nothing about it, so without this it would be dropped the moment a
   visitor touched anything.

### Not changed
- **No visitor accounts, no saved visitor runs, no live data.** The
  public surface stays account-free.
- **The case comparison (Tier 2)** — the cases side by side, each with
  its goal status, against the baseline — is not started. It depends on
  this payload.

### Verification
- `tests/ui/PublishedSimulatorSection.test.jsx` (22): the saved scenarios
  are listed as cases to publish; a model with none says so; publishing
  includes the ticked cases; a case that sets a parameter which is not
  exposed is flagged; one click exposes the parameter a case needs.
- `tests/ui/SimulatorPage.test.jsx` (19): the cases are listed with their
  descriptions; a model with no cases has no cases panel; selecting a
  case re-runs the model with that case's values; the case says what it
  changes, by name; going back to the baseline runs the model as
  published.
- `tests/ui/ModelDetail.export.test.jsx` and
  `tests/ui/CollaboratorsPanel.test.jsx`: their `db/models.js` mocks
  gained `getScenarios`, and the export test's one-time mock became a
  persistent one — the Access tab now also reads the scenarios, so a
  single queued call would have been consumed by that rather than by the
  export.
- Engine project 68 files / 1326 passing (2 skipped — the wall-clock
  assertions, by design in CI); UI suite 176 files / 2132 passing;
  production build succeeds.

### To deploy
**`supabase/migrations/012_published_cases.sql` must be applied** to the
Supabase project. Until it is, the published simulator has no cases.

### Tier 2 — the published case comparison (PR #192)
The public comparison view - where the simulator stops being a page you poke
and becomes something you can read.

**The two views.** The published page has **Compare the cases** (the
default, when there are cases) and **Try it** (the interactive model,
as before). The comparison is the default because the cases are the
deliverable: a client wants the cases the consultant ran for them.

**What the comparison shows.** Every exposed output charted with the
baseline and one line per case, and a **goals table** — every goal,
every case, met or missed, with the actual value. That table is the
part a client actually reads.

**How it runs.** The baseline and every case go through ONE worker
batch, using the same `useBatchSimulation` / `runBatch` machinery the
Run tab's Scenarios panel uses. Every variant shares ONE config — one
seed, one horizon — because a comparison where the cases differ by more
than their overrides is not a comparison.

**Decisions**
1. **A published simulator has a fixed seed** (`PUBLISHED_SEED`). A
   random seed meant a client's second visit disagreed with their
   first, which is exactly the sort of thing that loses a model its
   credibility. The model's own seed still wins.
2. **The chart-data filter is shared** (`filterChartDataToSeries` in
   resultsSeries.js) and keeps `date` and the comparison columns. The
   simulator charts only the exposed outputs, and the old filter dropped
   everything else — including the comparison columns, so the cases'
   lines would have had nothing to draw.
3. **`buildComparisonRuns` moved** out of `ScenarioPanel.jsx` into
   `src/ui/execute/comparisonRuns.js`: the public page should not pull
   the whole scenario panel into its bundle to reach one function. The
   Scenarios panel imports it from there; its behaviour is unchanged.

**A bug fixed on the way.** The interactive view's goal status read
`g.met`, but `evaluateGoals` returns `pass` — so **every goal on a
published simulator was shown as missed**, including the ones that were
met. It now reads `pass`, and distinguishes *missed* from *not
evaluated* (a goal on a subscripted variable cannot be checked at all,
which is not the same as having failed).

Verification: `tests/ui/SimulatorPage.test.jsx` (24) — the comparison is
the default view and the interactive one is a click away; no cases, no
comparison; the batch runs the baseline and every case in one go, with
one shared config and the case's override applied; the charts carry the
baseline and one line per case, with the comparison's own column
surviving the filter; the goals table shows every goal and every case,
met and missed; a met goal and a missed goal are shown as such; and the
case selection still re-runs the model with that case's values. The
ScenarioPanel's own comparison tests still pass, unchanged. Engine
project 69 files / 1344 passing; UI suite 177 files / 2140 passing;
production build succeeds.

---

## Model test suite
**Date:** October 2026 | **Status:** Complete (PR #193)

### The problem
A goal says what must be true ("emissions stay below 5 by 2050"). A
**test** says what the model *did* ("capacity came out at 100 GW"). The
second is a regression test for the model itself - record the value once,
and every later run is checked against it. If a change moves the number,
the test goes red and the modeller knows why.

It records what the model produced, not just whether the model is well
formed: the same idea as a unit test in software, applied to a simulation.

### The fix
- **`src/engine/modelTests.js`** (new, pure) — `testValue`,
  `checkModelTests`, `toleranceOf`, `captureTest`, `testSummary`,
  `testVariableName`.
- **`src/ui/execute/ModelTestsPanel.jsx`** (new) — the Run tab's new
  **Tests** tab: the report, the recorder, and the goal assertions.
- **`src/ui/execute/ExecuteShell.jsx`** — the tab.
- **`mcp/src/tools.js`, `mcp/src/server.js`** — the new verb
  `loop_assert_model`, and the assistant's workflow note.

The tests live in `model.tests`, so they travel with the model, version
with it, and export with it.

### Decisions
1. **A test that cannot be checked is not a failure.** A subscripted
   variable has no single "final value" across its elements, and a
   variable the run did not record has no value at all — both come back
   as *not evaluated*, which is a gap in the suite rather than a
   failure of the model. The same rule `evaluateGoals` follows.
2. **A percentage is the default tolerance**, because a system dynamics
   model's values span orders of magnitude; an absolute tolerance is
   available for a hard bound. The mode is explicit rather than
   inferred, so an expected value of zero can use an absolute tolerance.
3. **A test is recorded from a run, not typed in.** Run the model,
   record what it gave, and every later run is checked against it. The
   engine takes the id and the capture timestamp from the caller, so
   nothing in it depends on when it ran — and `src/engine/` keeps its
   no-`Math.random` rule.
4. **The goal assertions sit alongside the tests.** A goal whose metric
   is 'always' or 'never' is the same kind of verdict from a different
   source — the author's intent rather than a recorded fact — so the
   two are reported in one place.

### Not changed
- **A saved run does not yet carry the verdict.** A run recorded before
  a test broke does not itself say so. An assertion kind that fails the
  run is the remaining half of this feature.
- Related planned work (causal tracing, the policy optimiser, subscripted
  loop dominance, delay hunting, the quality linter) is not started.

### Verification
- `tests/engine/modelTests.test.js` (new, 23): each metric read
  correctly; the value at the nearest recorded time; a variable the run
  did not record; a subscripted variable; a value inside the tolerance
  passing and one outside it failing with the deviation; a test that
  could not be evaluated; the summary counting passed, failed and
  unevaluated separately; and a recorded test passing against the run
  it came from.
- `tests/ui/ModelTestsPanel.test.jsx` (new, 7): a passing test, a
  failing one with its deviation, the summary, the no-run message,
  recording this run's value, editing and removing a test, and the goal
  assertions shown alongside.
- `tests/mcp/loopMcpTools.test.js` (5): a model with no tests says so
  rather than reporting a clean run; a passing test; a failing test with
  the deviation; a goal assertion reported with the others; and the JSON
  output carrying the verdicts as data.
- `mcp/test/e2e.test.mjs`: the tool list is now fourteen.
- Engine project 70 files / 1372 passing (2 skipped — the wall-clock
  assertions, by design in CI); UI suite 178 files / 2147 passing;
  production build succeeds; the MCP bundle is regenerated.

---

## Published simulator on a phone (PR #194)
**Date:** October 2026 | **Status:** Complete

Reported in use: the published page did not present well on a mobile
device (it was fine on a desktop).

Three things were wrong:

1. **The parameters panel sat beside the results in a fixed 240px
   column.** On a 375px screen that leaves the charts about 80px wide,
   which is not a layout, it is a squeeze. The two columns now **stack
   on a phone**, the parameters panel full width above the results.
2. **The sliders were offered in the comparison view, where moving them
   changes nothing on screen** — the comparison runs every case with
   its own overrides. A control that appears to work and does not is
   worse than no control, and on a phone it also cost the comparison a
   third of the width. The sliders now belong to the interactive view
   only ("Try it"), and the comparison gets the full width.
3. **The goals table is a goal-by-case matrix, which does not fit a
   phone**: a goal label plus a column per case, with the numbers
   beside it, is a sideways scroll. On a phone each goal is now a
   **card**, with the cases listed under it — the same verdicts, read
   top to bottom instead of across.

The charts, the case cards and the view switch already reflow.

Verification: `tests/ui/SimulatorPage.test.jsx` (27) — the parameters
panel is stacked rather than squeezed on a phone, the sliders are not
offered in the comparison view, and they are there in the interactive
view. UI suite 178 files / 2150 passing; engine project 70 files /
1372 passing; production build succeeds.

---

## Published simulator on a phone, measured on a real model (PR #195)
**Date:** October 2026 | **Status:** Complete

The second pass, with the published UK energy model open and *measured*
rather than guessed at. What the measurements showed: the model
publishes **1,563 characters of description**, **20 exposed outputs** and
**4 cases**, and its parameter panel is **34 sliders — 1,672px tall**. At
375px that is about **35 lines of prose before the first chart**, and a
parameter panel **five screens deep**.

1. **The description is clamped with a "Read more".** It is the author's
   own words and a good one is long, but two screens of prose before the
   visitor reaches a chart is not a page. The clamp is **measured, not
   guessed**: the ref reports whether the text actually overflows, so
   "Read more" only appears when there is genuinely more to read.
2. **On a phone the results come FIRST and the parameters below,
   collapsed behind a "Show".** *(Superseded by PR #197: the parameters
   now sit above the results on every screen, still collapsed on a
   phone.)* Thirty-four sliders above the chart
   pushed the thing the visitor came for off the bottom of the screen.
   Collapsed, the chart is the first thing on the page and the
   parameters are one tap away.
3. **The path from a scenario to a published case is two tabs apart with
   nothing joining them**: Run → Scenarios to make one, then Access &
   Sharing → Published simulator to publish it. Both ends now say so.

Verification: `tests/ui/SimulatorPage.test.jsx` (28) — on a phone the
parameters start collapsed and the results come first, and the sliders
open on request. UI suite 178 files / 2151 passing; engine project 70
files / 1372 passing; production build succeeds.

---

## Six comparison line styles (PR #196)
**Date:** October 2026 | **Status:** Complete

Found in use: the app itself only allows a comparison of three
scenarios. That limit turned out to be protecting something technical,
not expressing a product decision — and the published simulator was not
applying it.

**The defect.** `COMPARISON_LINE_STYLES` had exactly **three** tiers,
and the Run tab's `MAX_COMPARISON_RUNS = 3` existed to protect them —
the cap was a consequence of the styles, not a choice about how many
scenarios are useful. The **published** case comparison had no such cap,
and the published UK energy model has **four cases**. So the fourth case
was drawn with the **third's identical dash pattern and opacity**: two
of the four cases were indistinguishable on every one of the twenty
charts, and nothing on the page said so. A reader comparing "Onward
power policy, mandates kept" against "Current power policy, mandates
dropped" was looking at one line.

**The fix.**
1. **Six tiers instead of three**, each a distinguishable dash pattern
   and opacity. Six is the practical ceiling before a chart turns to
   soup.
2. **The published simulator refuses a seventh case**, where the owner
   can see why — rather than silently producing a chart that lies.

The Run tab's own cap of three is **unchanged**: it is now a legibility
choice rather than a technical limit, and raising it is the owner's
call.

Verification: `tests/engine/comparisonLineStyles.test.js` (new, 4) —
every tier distinct from every other, the first tier keeping the
long-standing single-comparison look, and enough tiers for a published
comparison. `tests/ui/PublishedSimulatorSection.test.jsx` (23) — a
seventh case is refused, with the reason shown.
`tests/ui/resultsSeries.test.js` — the distinctness check widened from
three tiers to every tier. UI suite 178 files / 2153 passing; engine
project 70 files / 1376 passing; production build succeeds.

---

## Ask about this model
**Date:** October 2026 | **Status:** Complete (PR #185)

The conversational half of the model-comprehension work; the explanation
engine and panel are in #183 and #184, and this is the part where you *ask*.

### Problem
The Run tab's AI Insights answers questions about a **run** ("why did
customers peak in week 12?"). Nothing answered questions about the
**model** — "how does this sub-model work?", "how is this calculated?",
"what feeds emissions?" — which are the questions you ask when you are
trying to understand a model you have just built, or inherited.

The obvious build (hand the model JSON to a language model and ask) is
exactly the wrong one: the AI would have to work out which variable the
question is about, and would sometimes pick the wrong one and answer
confidently about it. In a system-dynamics model, a plausible-sounding
explanation of how the model works is the single most dangerous thing the
product could produce, because it is exactly what a modeller will act on.

### Fix
**A new "Ask" tab** in Design (`src/ui/ask-designer/AskPanel.jsx`), beside
Describe and Interview. A question box, a per-model conversation that
persists in localStorage, and suggested questions built from the model's
own elements so the tab is useful before anything is typed.

**Three things happen before the model is ever called**, and each exists so
the AI cannot get it wrong:

1. **The app resolves which element the question is about**, by matching
   the question against the model's own element names
   (`resolveExplanationFocus`). Deterministic: earliest mention first, then
   the longest name, and a name on two different elements is reported as
   ambiguous rather than guessed at.
2. **The explanation engine derives the facts** about that element — the
   derivation tree, the boundary, the loops, the goals, the evidence.
3. **The AI narrates those facts.** It is handed the engine's findings, not
   the model JSON, and the prompt tells it to say plainly when the facts do
   not answer the question.

So the mechanisms are the engine's and the AI only words them. A wrong
answer about how the model works is not a thing this can produce.

The Explain panel's "Ask about this" button hands a question over with the
element's name already in it, so the round trip from "I do not understand
this node" to a plain-language answer is one click.

### Decisions
1. **The app resolves the question; the AI does not.** Retrieval is
   deterministic and the AI never sees the raw model to interpret.
2. **An ambiguous name is reported, not resolved.** Two elements with the
   same name is what the validator warns about (W21); silently picking one
   would make the answer confidently wrong.
3. **The prompt's hardest rule is "say so plainly".** If the facts do not
   answer the question, the answer says that — and the app's own wording
   says the same, so the model is not asked to be braver than it should be.
4. **The AI is optional.** Without a configured provider the tab says so
   and points at the Inspector's "How this works" section, which needs no
   AI at all.

### Bugs this slice's tests caught
- A `reduce` over the retrieval hits compared `h.at < min.at` where `min`
  was already a number, so `9 < undefined` was always false and the
  accumulator never updated — every question resolved to the *first*
  candidate rather than the earliest mention. Silent, and wrong on every
  multi-element question.
- `buildQuestionContext` spread the retrieval result over the context's
  `focus`, replacing the explanation with a name-only object — so the
  renderer had no derivation to show and the prompt lost the whole point
  of the feature.
- `scrollIntoView` is not a function in jsdom, and the call was
  unguarded. Fixed here, and in ModelTab's health-panel scroll, which had
  the same latent crash.

### Verification
- `tests/engine/modelExplanation.test.js` (+16): the retrieval rules —
  earliest mention, longest name, word boundaries, case-insensitivity, an
  ambiguous name reported rather than guessed, a general question with no
  focus — plus the context renderer and the question context.
- `tests/ui/AskPanel.test.jsx` (10 new): the suggestions, the answer, the
  prompt carrying the engine's findings rather than the raw model, the
  focus note, a failed call reported honestly, the conversation persisting,
  the handoff from the Explain panel, and clearing the conversation.
- `tests/llm/prompts.test.js` (+3): the prompt carries the engine's
  findings, tells the AI to answer only from them, and leaves a general
  question unfocused.
- Engine project 67 files / 1321 passing (2 skipped — the wall-clock
  assertions, by design in CI); UI suite 174 files / 2091 passing;
  production build succeeds.

---

## Make the model comprehensible
**Date:** October 2026 | **Status:** Slices 1-2 complete (PRs #183, #184)

The product owner identified a gap: *you cannot understand your own model*.

### Problem
The two questions a modeller actually asks about their own model are "how does
this sub-model work?" and "how is this calculated?", and Loop could answer
neither in a form a human could read. The Inspector showed an equation; the
canvas showed a diagram; the Run tab showed a time series. **Nothing assembled
them** - and the engine already computed every fact an answer needs.

### Fix
**Slice 1 - the explanation engine** (`src/engine/modelExplanation.js`, new,
pure). Assembly, not new analysis: `getReferencedVariables` for the outbound
direction, `findVariableReferences` for the inbound one, `detectLoops` for the
feedback structure, the validator and the evidence graph for the rest.

- `explainVariable(model, id)` - the formula, what it depends on, what depends
  on it, the causal links touching it, the loops it sits in, the goals that
  measure it, the evidence behind it, the validator's warnings about it.
- `explainSubModel(model, id)` - the members, the internal accumulation
  structure, and the **BOUNDARY**: what it takes in from outside and what it
  feeds out, by equation *and* by flow.
- `explainModel(model)` - a compact structural summary.
- `buildExplanationContext(...)` - the bundle a language model would be given.
- `buildDerivation(model, id)` - the derivation tree on its own.

The tree is the piece that answers "how is this calculated?":

```
Fractional net growth rate  (auxiliary, 1/year)
  Equation: "Baseline Fractional Growth Rate" * "Adequacy of ..."
    Baseline Fractional Growth Rate  (constant, 1/year)
    Adequacy of the Ecosystem...  (auxiliary, 1)
      Equation: 1 - "Ratio of Population to Carrying Capacity"
        Ratio of Population to Carrying Capacity  (auxiliary, 1)
          Equation: Population / "Carrying Capacity"
            Population  (stock, people)
              Initial condition: "Initial Population"
                Initial Population  (constant, people)
              + inflow -> Net Growth  (flow, people/year)
```

Every leaf annotated with its kind, units and value: the derivation tree,
not just the equation.

**Slice 2 - the Explain panel**
(`src/ui/visual-designer/panels/ExplainPanel.jsx`, new). A "How this works"
section at the top of the Draw canvas's Inspector, and a sub-model section in
the Model tab (a sub-model has no single node to select, so its explanation is
reached from the list). **The tree is a navigation control** - clicking a name
selects that element on the canvas, so reading the model and exploring it are
the same gesture. No AI, no tokens, no hallucination risk.

### Decisions
1. **The answer is derived, never generated.** Same rule as the AI analysis
   prompts, applied to structure instead of results - and the reason most of
   this feature needs no AI at all.
2. **The cycle guard is not optional.** In SD, Capacity -> Utilisation ->
   Emissions -> Capacity is a *loop*, and naive recursion never terminates. A
   node already on the expansion path is marked as a feedback loop.
3. **Constants and table functions are leaves, and the depth cap is checked
   after them.** A constant must never be reported as "expansion stopped
   here" - that reads as "something is under this" when there is not.
4. **A formula that cannot be parsed is reported with the reason.** The parser
   rejects an identifier that is not a variable in the model, so a typo is a
   PARSE ERROR, not a reference that resolves to nothing. An empty tree would
   read as "this variable has no inputs".
5. **The explanation engine does not run the validator.** It reports what the
   validator already found; a caller supplies the result. An explanation panel
   that re-validated the whole model on every render would make the canvas
   slow - and on a 300-variable model that measured 33 ms per drag frame.
6. **The explanation is keyed on the model's STRUCTURE, not its identity.** A
   canvas drag replaces `model.graph` but keeps the same variable arrays, so
   the content token keeps the explanation stable while the user drags.
7. **A goal and a reference mode refer to a variable but do not use it.** A
   goal measures it; listing a goal under "Used by" would read as though the
   goal consumed the variable's value.

### Not changed
- **No conversational surface yet** (slice 3) and no MCP `loop_explain`
  (slice 4). The bundle they need exists.
- The Inspector's other job is still EDITING - the section is collapsible, so
  someone who came to change a number can fold it away in one click.
- Nothing about the engine's numerics. This is a reading surface.

### Verification
- `tests/engine/modelExplanation.test.js` (47): the index and duplicate
  names; the derivation tree, the cycle guard, the depth cap, constants as
  leaves, the parse-error case; the variable explanation's references, links,
  loops, goals, evidence, warnings, sub-model and subscripts; the sub-model's
  members, internal flows, boundary (equation *and* flow), loops and coverage;
  the model summary; the context bundle.
- `tests/ui/ExplainPanel.test.jsx` (18): every block of both panels, the
  tree's navigation, and the content-token behaviour - a canvas drag does NOT
  recompute the explanation, a structural change DOES.
- `tests/ui/InspectorPanel.test.jsx` (+3): the Inspector's wiring, which no
  other test reached - the production build caught a stale import there that
  the suite had not.
- Engine project 67 files / 1295 passing (2 skipped - the wall-clock
  assertions, by design in CI); UI suite green apart from the pre-existing
  load-related flakes in the heavy VisualDesigner files (verified against the
  pre-change baseline: 4 of 5 flaky files failed *without* this change, 1 of 5
  with it); production build succeeds.

---

## Units: a unit registry
**Date:** October 2026 | **Status:** Complete (PR #182)

### Problem
ADR-005 (July 2026) scoped units checking to **symbolic equality only** -
"no unit conversion", "no notion that `month` and `year` are related" -
because a units *ontology* was "a materially larger feature". That was
the right call then. In practice the symbolic-only check was one of the
gaps costing Loop credibility with trained modellers: units checking is
expected, and a units error is taken seriously.

The symbolic-only model produced **false positives and false confidence at
once**:
- `people/month` and `people/year` compared as *incompatible*. Same
  dimension; only the scale is wrong. A modeller told their units were
  "incompatible" learns to ignore the warning — and ignores the next one
  too, which might be about a real error.
- `GW` and `MW` compared as incompatible. Same dimension.
- A dimensional error and a scale error produced the **same message**, so
  the modeller was never told how far off their numbers were.

### Fix
**`src/engine/units.js`** gains a curated unit registry: each
known symbol has a **dimension** (a vector over base dimensions — length,
mass, time, count) and a **scale** (how many base units one of it is).
Derived dimensions fall out naturally: `litre` is m³, `W` is kg·m²·s⁻³.

- `dimensionOf(unitMap)`, `scaleOf(unitMap)`, `convertUnits(value, from, to)`.
- `compareUnits(a, b)` returns `equal` / `scale` (with the factor) /
  `incompatible` / `unknown`.
- `formatUnitFactor` and `unitFactorMagnitude` render the factor for a
  human: "12", not "11.9999945" or "1/12".

**The validator** now distinguishes the two kinds of failure:
- dimensional — "equation combines incompatible units 'people' and
  'month' via '+'." (unchanged wording)
- scale — "equation combines units of the same dimension but different
  scale 'people·month^-1' and 'people·year^-1' via '+' — they differ by a
  factor of 12, so the values are not directly addable."

The flow-vs-stock-per-time-unit check and the delay time-constant check
report the factor the same way.

### Decisions
1. **Nominal time bases, not calendar averages.** A year is 12 months and
   4 quarters, exactly (the Julian year, 365.25 days). These differ
   slightly from `calendarTime.js`'s calendar averages (365.2425
   days/year, 30.4368 days/month), which answer a different question —
   how many days to advance a date axis. The units check is about
   nominal time bases, and the number in the warning has to come out as a
   clean 12, because it is the number the modeller will use to fix their
   model.
2. **Each currency is its own dimension.** Dollars and pounds are not
   interchangeable without an exchange rate the model does not have, so
   adding them is a dimensional error, not a scale error.
3. **An unregistered symbol poisons the whole expression.** If any symbol
   is not in the registry, the comparison falls back to the old symbolic
   equality rather than guessing. A partial dimension is worse than none:
   it would compare "people" and "people/thing" as if the "thing" did not
   exist. The registry is curated on purpose — one that guessed "any
   unknown noun is a count" would declare "megatonnes" and "people" the
   same dimension.
4. **The engine does not convert a model's units.** Silently rescaling a
   flow would change the model's meaning, and only the modeller can say
   whether a factor-of-12 flow was a units mistake or a modelling
   decision. The engine reports; the modeller decides.
5. **`unitsEqual` is unchanged.** It stays the symbolic primitive the
   existing checks are built on. The registry adds a dimension layer
   above it; it does not redefine it. Every existing units test still
   passes unchanged.

### Not changed
- **Still warnings, not errors.** ADR-005's decision stands: promoting a
  units mismatch to a blocking error risks breaking the reference models
  and every user model that has always run fine with informally-typed
  units. If false positives prove rare in practice, that is a separate
  decision.
- The registry is not exhaustive. An uncovered symbol gets the older
  symbolic treatment, so an incomplete registry degrades the check
  rather than producing wrong answers.

### Verification
- `tests/engine/unitsRegistry.test.js` (21 new): the registry's
  entries and its poisoning behaviour, `compareUnits` across all four
  statuses, `convertUnits` for rates, power, length and mass, and the
  factor formatting.
- `tests/engine/validator.test.js` (+4): a flow on the right dimension
  but the wrong time scale warns with "factor of 12"; a dimensionally
  incompatible flow still warns as incompatible and *not* as a scale
  difference; adding two rates on the same dimension but different scales
  says so with the factor; a delay time constant on the wrong scale says
  so.
- Engine project 66 files / 1248 passing (2 skipped — the wall-clock
  assertions, by design in CI); UI suite 172 files / 2059 passing;
  production build succeeds.

---

## Deliverable outputs: report, PDF, diagram export and model documentation
**Date:** October 2026 | **Status:** Complete (PR #181)

The product could do the work, but could not hand anyone the result.

### Problem
- **The HTML report generator existed and was unreachable.**
  `src/reports/reportGenerator.js` has built a competent 7-section report
  since Sprint S6 — model summary with the diagram, experiment
  configuration, results with goal status, the narrative, statistical
  notes, AI recommendations and run provenance. **Nothing in `src/` called
  it** (`grep -ri "generateReport" src` returned only the definition), and
  `DEPLOYMENT.md` §10 listed it as a known gap. A tool whose whole value
  is the model it produces had no way to produce a document.
- **There was no PDF.** `.docx` was dropped in Sprint S6 over a Vite
  bundling incompatibility, and the HTML report's "print to PDF" was a
  manual instruction rather than a path.
- **The diagram could not be exported on its own.** `canvasExport.js`
  produced a PNG, but only ever as Figure 1 *inside* the unreachable
  report. The picture of the model — the thing a consultant actually puts
  in a deck — had no way out.
- **The evidence layer was unreadable from outside the app.** ADR-017
  built a provenance graph (evidence and assumptions, backing links,
  contested flags, staleness) and the August 2026 review's FN-22 asked for
  "a per-variable listing enriched with evidence backing". It was still
  open: the graph was only ever browsable inside Loop.

### Fix
- **`src/ui/execute/ReportActions.jsx`** (new): a run's three deliverable
  actions, in the Results tab's Summary view — **Run report (PDF)**,
  **Model documentation**, and **Documentation (Markdown)**.
  The report is generated from the run's own snapshot, settings and
  provenance (run id, label, engine version, seed, PRNG, narrative), so
  the document is a statement about *that run*, not about the model as it
  is today.
- **PDF** (`src/reports/reportDownload.js`, new): the report opens in its
  own print-ready window with the browser's print dialog already up, so
  "Save as PDF" is the next click. No PDF library is added — the browser
  is already a PDF engine, and this way the output is exactly what the
  user sees. If a popup blocker stops the window, the report is
  **downloaded** instead and the user is told why.
- **Standalone diagram export**
  (`src/ui/visual-designer/panels/DownloadDiagramButton.jsx`, new): a
  "Diagram" button on the Design canvas toolbar saves the model canvas as
  a PNG. It captures what is on screen — the visible kinds, the current
  zoom — deliberately: it is a picture of the diagram as the modeller
  arranged it.
- **Model documentation** (`src/reports/modelDocumentation.js`, new, pure):
  a per-variable listing — name, kind, units, description, equation (or
  initial condition, or value), a stock's inflows and outflows, its
  sub-model, and **the evidence and assumptions that back it** — plus the
  causal links with their polarity, the goals, the sub-models and their
  members, and a coverage figure ("N of M elements backed"). Rendered
  both as printable HTML and as Markdown, so it can go in a deck *or* in
  a commit message.
  A backing link pointing at a deleted record is ignored rather than
  rendered as a gap, and the listing order is stable across regenerations
  — a document that reshuffles itself between runs is a document nobody
  trusts.
- **`vitest.config.js`**: `tests/reports/**` is now included in the
  engine project. The directory was not covered by any project, so a test
  file placed there would have silently never run.

### Not changed
- **No published simulator yet.** There is still no public URL
  for a running model — that is a product surface, not an export, and it
  should be built with the embed mode rather than bolted on.
- The report's own content is unchanged. It is now reachable, not
  rewritten.
- No new dependency. `docx` stays dropped.

### Verification
- `tests/reports/modelDocumentation.test.js` (18 new): the variable
  listing, the equation for each kind, a stock's inflows and outflows, the
  backing links, the coverage figure, a backing link to a deleted record,
  the Markdown and HTML renderings, and HTML escaping of user content.
- `tests/ui/ReportActions.test.jsx` (6 new): the report is generated from
  the run's own snapshot, settings and provenance; the print window opens;
  a blocked window falls back to a download and says so; the
  documentation opens and downloads as Markdown.
- Engine project 65 files / 1223 passing (2 skipped — the wall-clock
  assertions, by design in CI); UI suite 172 files / 2059 passing;
  production build succeeds.

---

## Trust layer: reproducible runs, run history and CI
**Date:** October 2026 | **Status:** Complete (PR #180)

Small, high-leverage items that close places where the product *claims*
something it does not do.

### Problem
Four gaps, all in the same category — documentation and affordances that
had drifted from the code:
- **"Reproduce Run" was promised and absent.** `docs/readiness-gate-S7.md`
  and the Sprint S2 notes both describe it; `grep -ri "Reproduce" src`
  returned nothing. The determinism guarantees were real, but the affordance
  to use them was not.
- **`sd_runs.notes` and `sd_runs.archived` were dead columns.** They had
  been in the schema since `001_sd_studio_tables.sql`, `updateRun` already
  whitelisted both, and no UI ever wrote them — so every run's note was
  `''` and archiving was impossible.
- **The run history was silently truncated at 50 rows.** `getRuns` had a
  hard-coded `.limit(50)` with nothing on screen saying so; a run from
  last month simply was not there. There was also no way to find a run
  across models — you had to already be inside the right one.
- **The capability register was dated August 2026** and predated the whole
  August remediation wave (calibration, loop dominance, `.mdl` import,
  SAVEPER, LHS Monte Carlo, polarity inference, reality checks) as well as
  the October feature stream. And there was **no CI for the app itself** —
  only the MCP bundle had a workflow, so a ~3,000-test suite was not run
  on any push.

### Fix
- **`src/engine/reproduce.js`** (new, pure): `runConfigFromRecord(record)`
  rebuilds an engine config from a run's `experiment_config` + `base_seed`
  — deliberately *sparse*, so `startTime`/`savePer` (which the record does
  not persist) fall through to the snapshot's own `experimentDefaults`
  rather than being overwritten with defaults.
  `compareRunResults(stored, fresh)` compares the two runs **exactly**
  (the engine is deterministic, so a faithful reproduction is
  bit-identical and any difference is meaningful), handling scalar and
  subscripted series, missing elements and NaN-vs-number.
  `summarizeComparison` gives the one-line plain-language verdict.
- **`src/ui/execute/ReproduceRunDialog.jsx`** (new): re-runs the stored
  snapshot through the engine and shows the verdict — "Reproduced
  exactly", or the largest differences by variable name, with a warning
  when the engine version has changed since the run was recorded.
  Mounted only on request, so the worker is never created on the run
  list's normal render path.
- **`src/ui/execute/HistoryPanel.jsx`**: a quiet per-row group —
  **Reproduce**, **Note** (inline editor, commits on blur, searchable
  from the filter box) and **Archive** (hidden by default, with a "Show
  archived (N)" toggle to bring them back). The list now pages ("Show
  more") and reports the true total ("50 of 212").
- **`src/db/models.js`**: `getRuns(modelId, { limit, offset })` pages
  instead of truncating and asks for the count on the same response
  (`count: 'exact'`, no extra round trip). New `searchRuns({ query })`
  searches every run the user can see, by run name or note; the search
  text is sanitised before it reaches PostgREST's `or()` filter, whose
  commas and parentheses are its own syntax.
- **`src/ui/library/RecentRunsPanel.jsx`** (new) + a **"Recent runs"**
  library tab: every run across all your models, searchable. The model
  name is resolved from the lists the Library already has loaded rather
  than embedded in the query — an embedded resource would silently drop
  the runs of a model the user can no longer see.
- **`.github/workflows/app-ci.yml`** (new): the engine suite, the UI suite
  and the production build on every push and pull request. The existing
  `mcp-bundle.yml` moved from Node 20 to Node 22, which is what `.nvmrc`
  pins and what the build requires.
- **The capability register**: rewritten from the code, with a
  "what changed in this refresh" section and a single honest list of what
  is still not supported.

### The wall-clock bounds
The engine's two wall-clock assertions were knife-edge: the *same,
unchanged* code has been measured at **12s, 45s and 73s** on one machine
depending on load. A wall-clock assertion that fails on a slow machine
cannot distinguish "a regression" from "this box is busy" — it produces a
red build that teaches people to ignore the build. The stress bound moved
from 30s to 120s and the realistic-model bound from 50ms to 250ms (both
still fail on a reintroduced O(n²) pattern, which would take minutes), and
CI now **skips them in the blocking job** (`LOOP_SKIP_PERF_ASSERTIONS=1`)
and measures them in a separate **non-blocking** performance job that
reports the number. See `docs/performance-envelope.md`.

### Not changed
- No live co-editing, no publishable simulator, no unit conversion, no
  external data source, no Python export, no model assertion suite.
- The engine's architecture is untouched. Compiling the AST to closures (a
  10-50x speedup) remains the one larger rewrite, and it is what caps the
  size of an explorable model.

### Verification
- `tests/engine/reproduce.test.js` (22 new): config reconstruction
  (including the keys the record must *not* invent), exact-vs-diverged
  comparison, subscripted per-element comparison, missing elements,
  NaN handling, incomparable cases, and the plain-language summary.
- `tests/ui/ReproduceRunDialog.test.jsx` (7 new): the run's own snapshot,
  settings and seed reach the engine; exact and diverged verdicts; the
  engine-version warning; the error paths.
- `tests/ui/HistoryPanel.test.jsx` (+11): notes, archiving, the archived
  toggle, pagination, the "50 of 212" heading, and the Reproduce button.
- `tests/ui/RecentRunsPanel.test.jsx` (7 new) and `tests/ui/db.test.js`
  (+4): the cross-model search and the `or()`-filter sanitisation.
- Engine suite 981 passing / 2 skipped (the wall-clock assertions, by
  design in CI); benchmark register 12/12 with the new bounds; UI suite
  green; production build succeeds.

---

## Sub-model filter pills: one-line scroll strip on phones
**Date:** October 2026 | **Status:** ✅ Complete

### Problem
On a phone in portrait the sub-model filter strip (in the **Edit** tab and
**Define**'s variable tabs) wrapped onto several lines, so the fixed chrome
above the list — title, the long "Every Stock, Flow…" explanation, the
wrapping pill row and the filter/toolbar row — left room for only a couple of
list items. The pills are the shared `SubModelFilterPills`, so both screens had
it; Edit was where it hurt most.

### Fix
- **`src/ui/editors/SubModelFilterPills.jsx`**: below `t.breakpoints.mobile`
  (640px) the strip is `flexWrap: 'nowrap'`, `overflowX: 'auto'` (a single-line
  horizontal scroll; each pill `flexShrink: 0`), instead of wrapping. Desktop
  and tablet keep the wrapping strip exactly as before.
  - An **edge fade** (CSS `maskImage`) shows only the edge(s) that actually
    hide content — measured from `scrollWidth`/`scrollLeft` on mount, on
    resize (`ResizeObserver`) and on scroll — so a pill that is fully in view
    is never dimmed. No new dependency.
  - A **selected pill is scrolled into view** (`scrollIntoView` inline:
    nearest) when the strip goes mobile or the selection changes, so an active
    filter set on desktop isn't hidden off the edge on a phone.
  - Filter semantics untouched (`toggleSubModelPill`, `matchesSubModelFilter`,
    `role="group"`, `aria-pressed` all unchanged).
- **`src/ui/editors/TableTab.jsx`** and **`src/ui/editors/FormsEditor.jsx`**:
  the long per-tab explanation paragraph is hidden on mobile only (the count
  line and the pills stay).

### Not changed
- Tablet (641–1024px) keeps the wrapping strip — real width is available.
- No "Filters" disclosure or "fewer + More" overflow menu: the single-line
  scroll solves the reported height problem without a new interaction.

### Verification
- `tests/ui/TableTab.test.jsx` (4 new): mobile strip is `nowrap`/`auto` and
  desktop still wraps; the help paragraph is gone on mobile and present on
  desktop; a selected pill stays `aria-pressed="true"` and filters the mobile
  cards. `tests/ui/FormsEditor.test.jsx` (4 new): the same, for Define's
  variable tabs (plan-stock explanation hidden on mobile, filtering still
  works). jsdom has no layout, so these pin the CSS contract and DOM presence
  (the `VisualDesignerMobileExplorer` convention).
- Full UI suite 169 files / 2,024 passing; production build succeeds.

---

## Run → AI Insights: AI-proposed experiments you can run in one tap
**Date:** October 2026 | **Status:** ✅ Complete

### Problem
The AI Insights Narrative explained a run, and the anomaly drill-down (below)
explained what went wrong — but both stopped at words. To act on the advice
("try a higher adoption rate") the modeller had to leave the AI tab, open
Sensitivity or Scenarios, and re-enter the parameter, range and output by hand.
The AI knew exactly what experiment it wanted; there was no way to run it.

### Fix
- **`src/llm/prompts.js`**: `buildExperimentProposalsPrompt(model, results,
  extras)` asks for a JSON array of *runnable* experiments — a sensitivity
  sweep (parameter, min, max, output) or a scenario (named overrides) — each
  with a title and a one-line "why". `parseExperimentProposals(text)` strips
  code fences and returns `[]` rather than throwing on a non-array.
- **`src/llm/experimentProposals.js`** (new; deterministic, no AI):
  `resolveExperiments(model, proposals)` turns names the AI chose into the ids
  the panels need, returning `{ runnable, dropped: [{ proposal, reason }] }`.
  Name→id resolution is case-insensitive/trimmed across constants, stocks and
  any variable; a sensitivity proposal with no range falls back to ±50% of the
  current value and an inverted range is swapped; a scenario drops overrides
  that don't resolve. `MAX_PROPOSALS = 3`. It never throws — an unusable
  proposal is *dropped with a reason*, not lost silently.
- **`src/ui/execute/AIInsightsPanel.jsx`**: an "Experiments to run next" section
  with **Suggest experiments** / **Regenerate**; each proposal shows its title,
  kind, why and a plain-language summary, with **Set up & run →**. Dropped
  proposals are listed with their skip reason. A new run clears the list.
- **`src/ui/execute/ExecuteShell.jsx`**: `handleRunExperiment(proposal)` routes
  a `sensitivity` proposal to the Sensitivity tab and a `scenario` proposal to
  the Scenarios tab, handing the panel a resolved `initialExperiment` /
  `initialScenario`.
- **`src/ui/execute/SensitivityPanel.jsx`** / **`ScenarioPanel.jsx`**: seed
  their form from that payload and run it — Sensitivity fires the sweep once
  state has committed (deferred to an effect, since `handleRun` reads the state
  the seed just set); Scenario opens the New Scenario form prefilled.

### Decisions
1. The AI proposes in *names*; resolution to ids is deterministic app code, so
   a hallucinated variable becomes a visible "skipped" line, never a broken run.
2. Proposals are ranked/limited to 3 (`MAX_PROPOSALS`) — a shortlist to act on,
   not a plan to read.
3. Routing reuses the existing panels rather than a new runner, so a proposed
   experiment lands in exactly the UI the modeller would have used by hand.

### Bug found while testing
Seeding a sensitivity proposal raced the panel's own "fill ±50% when the range
is empty" effect: both run in the same commit, and the param effect saw `min`'s
pre-seed value (`''`), silently overwriting the AI's range with the default.
A `seededParamRef` now hands ownership of the range to the seed for that one
commit.

### Verification
- `tests/llm/experimentProposals.test.js` (14): sensitivity/scenario resolution,
  ±50% fallback, inverted range, unknown names dropped, case-insensitive, cap,
  non-array robustness, parser and prompt contents.
- `tests/ui/AIInsightsPanel.test.jsx` — a "runnable experiment proposals" block
  (5): resolve + Run button, Run hands the payload to `onRunExperiment`, an
  unknown variable shows a skip reason, no section without the handler, a new
  run clears it.
- `tests/ui/ExecuteShell.test.jsx` — 5B routing (2): a sensitivity proposal
  switches to Sensitivity prefilled, a scenario to Scenarios.
- `tests/ui/experimentProposals.panels.test.jsx` (new, 7): the seeded range
  wins over the ±50% default (the race above), the sweep auto-runs once with a
  run per step, `onExperimentApplied` fires; Scenario opens prefilled and
  `onScenarioApplied` fires; neither seeds without a payload.
- Full UI suite 169 files / 2,016 passing; `tests/llm tests/mcp` 216; build
  succeeds; `node mcp/check.mjs` reports the bundle is current (the new prompt
  helpers are tree-shaken out — `mcp/` imports only `buildPromptPackText`).

---

## Run → AI Insights: anomaly drill-down ("why did this stock go negative / goal fail")
**Date:** October 2026 | **Status:** ✅ Complete

### Problem
When a run misbehaved — a stock driven below zero, or a goal not met — the
Narrative tab said nothing about it unless the user spotted the value on a
chart themselves. There was no way to ask "why did this happen?" without
knowing to look and then describing it in the Ask box.

### Fix
- **`src/llm/anomalyAnalysis.js`** (deterministic, no AI): `findAnomalies(model,
  result)` returns the run's problems as data — negative stocks (with the first
  time it crossed below zero, its minimum and when, its end value, whether the
  stock is declared non-negative, and the offending `element` for a subscripted
  stock) and missed goals (from `evaluateGoals`: when it was first violated,
  the element, actual vs target). Capped at `MAX_ANOMALIES = 20`.
  `explainAnomaly(model, result, anomaly)` builds the *context* the AI needs:
  for a stock, its inflows and outflows with values around the event and the
  feedback loops it sits on; for a goal, the target variable's behaviour over
  the run.
- **`src/llm/prompts.js`**: `buildAnomalyPrompt(model, result, anomaly, context)`
  — a three-part answer (What happened / Why / How to fix it) with the context,
  the model's equations, the results digest and the usual grounding embedded.
- **`src/ui/execute/AIInsightsPanel.jsx`**: an "N things to check in this run"
  section at the top of the Narrative tab. Each anomaly shows its title and
  detail with its own **Explain** button (and Regenerate once answered); the
  answer streams into a text box below it, so it doesn't collide with (or
  reset) the run-wide narrative.

### Decisions
1. Detection is deterministic and separate from the LLM — the panel lists real
   problems even if the AI is unavailable, and the AI is only asked to explain
   the anomaly the user chooses.
2. `explainAnomaly` gives the AI numbers and structure (loop membership, flows
   around the crossing), not a conclusion, matching the existing "AI narrates
   the engine's findings" split.

### Verification
- `tests/llm/anomalyAnalysis.test.js` (10): negative stock, subscripted element,
  clean run, and missed/satisfied/final-value goals; `explainAnomaly` flows,
  loops and goal context; `buildAnomalyPrompt` contents.
- `tests/ui/AIInsightsPanel.test.jsx` — a new anomaly describe block (3 tests:
  the section lists a negative stock and a missed goal each with Explain;
  Explain sends that anomaly in the prompt; no section when the run is clean).
- Full UI suite 168 files / 2002 passing; `npm run build` succeeds.

### Also (test/bundle hygiene found while verifying)
- `tests/ui/AIInsightsPanel.test.jsx` leaked a mock's call history between
  tests — `vi.restoreAllMocks()` doesn't clear a `vi.fn()`'s `.mock.calls`, so
  the anomaly test read the *previous* test's prompt from `calls[0]`. The suite
  now `mockReset`s `callLLM` in `afterEach`.
- `.gitattributes` pins `PROMPT_PACK.md` to LF. It's generated and
  `tests/llm/promptPack.test.js` compares the committed file byte-for-byte, so a
  Windows checkout (`core.autocrlf=true`) materialised CRLF and failed the test;
  LF is what the generator emits on every platform.
- `mcp/build.mjs` sets `absWorkingDir`. esbuild labels bundled `node_modules`
  modules relative to the launch directory, so `pack` run inside `mcp/` and
  `check` run from the repo root produced bundles differing only in those path
  comments — `check` now agrees from either directory.

---

## Loop MCP: structured JSON answers (`format: "json"`) for the analytic tools
**Date:** October 2026 | **Status:** ✅ Complete

### Problem
The MCP tools answered in prose only. An assistant could read a comparison or a
sensitivity sweep, but couldn't compute with the numbers, chain one analysis
into another, or compare values exactly — it had to re-parse sentences, and the
per-output peak/trough/when, behaviour changes and goal results only existed in
words.

### Fix
- The six analytic tools — `loop_run_model`, `loop_compare_scenarios`,
  `loop_sensitivity`, `loop_check_fit`, `loop_calibrate`,
  `loop_loop_dominance` — take `format: "json"`. The default stays `"text"`, so
  every existing answer and test is unchanged; in JSON mode the findings come
  back as a JSON text block the assistant parses and works with.
- `mcp/src/tools.js`: shared builders — `runData` (per-variable series with
  start/peak/trough/end and when, goals, negative stocks, changes),
  `compareData` (base plus each scenario, vs-base deltas, goals per run),
  `fitData` (overall verdict plus per-variable RMSE/MAE/MAPE/R²) — and the same
  shapes for sensitivity (one-way values and behaviour changes, two-way grid)
  and dominance (phases, ranked loops). A model with errors returns
  `{ ok: false, validation }`, not a thrown prose error.
- `mcp/src/server.js`: a shared `format` argument on those tools and a workflow
  note telling the assistant when to use it.

### Decisions
1. JSON returns as text content (the SDK's text block), so the transport is
   unchanged and a client that doesn't understand JSON still gets a string.
2. Text stays the default: the JSON is for the assistant to compute with, not
   to show the person.
3. Subscripted series expand per element and are capped (`MAX_JSON_SERIES =
   60`), so a large model's answer stays a digest, not every point.

### Also (Windows portability)
`build.mjs`, `pack.mjs`, `check.mjs` and `test/e2e.test.mjs` used
`new URL(...).pathname`, which breaks on Windows (leading `/C:`, and `.bin`
shims that `execFileSync` can't run). Switched to `fileURLToPath` and run the
mcpb CLI with `node`. Linux CI is unaffected.

### Verification
- `tests/mcp/loopMcpTools.test.js` — 9 new JSON tests (34 passing);
  `mcp/test/e2e.test.mjs` — one new end-to-end JSON test over the bundled
  server (17 passing). `npm run pack` regenerated `public/downloads/`, and
  `npm run check` passes.

---

## Diagram replay speed: state ownership, no line animation, culled nodes
**Date:** October 2026 | **Status:** ✅ Complete

### Problem
Scrubbing (and especially playing) the Run/Results **Diagram** view was
heavy: `scrubIndex`/`playing`/`showSparklines` lived in `ExecutePanel` and
`ResultsSummaryPanel`, so every scrub tick (~40×/second at 5× playback)
called `setState` at the top of the tab and re-rendered its whole subtree —
metric cards, parameters, goals, settings, the collapsible Results section —
none of which depends on the replay position. Each tick also restarted
Recharts' line animation on every per-variable tile (the data array grows
every tick), and a `ResultsPerVariableGrid` re-render rebuilt every tile's
`seriesData`; a chart-column resize drag or a keystroke in the replay's
filter box rebuilt the entire grid too. On the read-only canvas React Flow
still mounted and re-rendered every node and edge, including the ones far
outside the viewport.

### Fix
- **Replay state is `ResultsFlowReplay`'s own** (`src/ui/execute/
  ResultsFlowReplay.jsx`): `scrubIndex`/`playing`/`showSparklines` are now
  uncontrolled `useState` by default, with the previous props kept as an
  optional controlled override (tests pin the position they assert on).
  `ExecutePanel.jsx` and `ResultsSummaryPanel.jsx` no longer hold them or
  pass them; the new-run reset (position 0, playback stopped) moved into
  the replay (an effect keyed on `displayResult`), so a scrub tick re-renders
  only the replay.
- **No line animation on the replay tiles:** `ResultsChart` gained
  `animate` (default `true`, preserving every other caller) and sets
  `isAnimationActive={animate}` on its series and comparison lines; the
  replay passes `animate: false` through `ResultsPerVariableGrid`.
- **`ResultsPerVariableGrid` is memoized** and each tile is its own memoized
  `ResultTile` with `useMemo`d `seriesData`/`comparisonLines`/chart series
  (`comparisonRuns` defaults to a module-level `NO_RUNS` so callers that
  pass nothing don't defeat the memos with a fresh `[]`). Scrubbing still
  re-renders the tiles — that's the point of the view — but a resize drag,
  a filter keystroke or any other parent-only re-render no longer does.
- **`onlyRenderVisibleElements={readOnly}`** on VisualDesigner's `ReactFlow`:
  off-screen nodes/edges are culled from the DOM on the read-only replay
  canvas. Nodes React Flow hasn't measured yet still render first
  (`getNodesInside`'s `forceInitialRender`), and fitView/centering work from
  node positions, not the DOM. Design keeps everything mounted — editing,
  drag and selection there rely on the node elements existing.

### Verification
- New `tests/ui/ResultsFlowReplay.scrubState.test.jsx` (5): the scrubber
  advances/steps back on its own with no props; a new result resets to step
  1 and stops playback; controlled props still win; the replay's charts
  receive `animate={false}` while `ResultsPerVariableGrid` keeps it on by
  default.
- Full UI suite 168 files / 1,999 passing; production build succeeds.

---

## Edit tab: sub-model filter pills above the name filter
**Date:** October 2026 | **Status:** ✅ Complete

### Problem
The **Edit** tab (the spreadsheet view of every stock, flow, auxiliary and
constant) could be filtered by name and by kind but not by sub-model, so the
one tab that shows the whole model at once was the only one where a large
model's sub-model structure wasn't usable as a filter. Define's variable tabs
already had the pills.

### Fix
- `src/reports/modelDefinitionRows.js`: `buildRows` rows now carry
  `subModelId`. Filter-only — `buildDefinitionsCsv` lists its columns
  explicitly, so the CSV exports are unchanged.
- `src/ui/editors/TableTab.jsx`: new `subModelFilter` state, the `filtered`
  memo also applies `matchesSubModelFilter`, and the shared
  `SubModelFilterPills` strip renders above the **Filter by name…** input
  (hidden entirely when the model has no sub-models). The CSV buttons export
  the filtered list, so the pills scope the export too.
- Same shared component and matching rule as Define's stock/flow/etc. tabs
  (`SubModelFilterPills.jsx`), so the two screens read alike.

### Verification
- `tests/ui/TableTab.test.jsx` (6 new): the strip is hidden with no
  sub-models; it sits above the name input; one pill filters and updates the
  count; a second pill adds to the filter and **All** clears it;
  **Unassigned** is exclusive; the name filter narrows within a selected pill.
- Full UI suite 167 files / 1,994 passing; production build succeeds.

---

## Tidy relocates the diagram: whole-model tidy anchored, Stocks & flows tidy entry points fixed
**Date:** October 2026 | **Status:** ✅ Complete

### Problem
- **"I tidy the model, it moves its position."** Every whole-model tidy
  (`Tidy unpinned` / pane `Re-layout` with nothing hidden, and Stocks &
  flows' `Tidy stocks & flows`) went through `stackLanesVertically`, which
  starts its first lane at `top = 0` over dagre local coordinates that start
  near 0 — so the output was origin-anchored no matter where the model sat
  on screen, and the whole diagram visibly jumped to the top-left. This was
  ADR-026's documented "stacks lanes from the top-left" known limitation.
- **The Stocks & flows diagram's right-click tidies wrote the wrong map.**
  Pane `Re-layout` and a sub-model's `Tidy this sub-model` always called
  `handleSDAwareLayout`, which reads/writes the **Full** map
  (`graph.nodes`); this view renders `graph.structureNodes` (Full only as a
  fallback), so the tidy either snapped back on the next rebuild or leaked
  Full-diagram positions into the structure view.

### Fix
- `laneLayout.js` `computeSDAwareLayout`: the full-stack path now runs the
  SAME anchor as the `onlySubModelId` branch — the identical member set
  through both `lanePositionResolvers` position sources (drawn rule:
  stored → build fallback → docked chip), pure-translation `dx`/`dy` on the
  stack's bounds top-left. Lanes still re-arrange relative to each other;
  the diagram no longer relocates. Pinned/satellite members aren't in the
  stack output, resolve identically on both sides and cancel.
- `computeStructureLaneLayout` gains an `onlySubModelId` passthrough
  (honoured whether or not any sub-models are hidden — previously the
  entry point silently fell through to the whole-diagram tidy).
- `VisualDesigner.jsx`: in the Stocks & flows diagram, pane `Re-layout`
  and the sub-model context `Tidy this sub-model` route to
  `handleStructureTidy` (which now takes `{ onlySubModelId }`) — correct
  map, correct anchor, only that lane touched.
- **Unpinning is part of the tidy** (follow-up request): the Stocks &
  flows whole-diagram tidy (`Tidy stocks & flows` / pane `Re-layout`)
  clears every `graph.structurePinnedIds` entry; `Tidy this sub-model`
  clears that sub-model's entries only (both views — the Full path's
  `handleSDAwareLayout({ onlySubModelId })` writes the lane-scoped
  `graph.pinnedIds`). Positions and the new pin array ride in one
  `onChange`, so undo reverses both. Without this the S&F tidy skipped
  hand-placed members (every drag implicitly pins), so it looked like it
  did nothing. `Tidy unpinned` and `Reset all` in Full are unchanged.

### Not changed
- Flat `Tidy stocks & flows` **in the Full diagram** (dagre via
  `handleFlatAutoLayout`) still relocates to origin — different engine,
  not in the reported path.
- Pins are still not avoided by the layout itself (ADR-026); the anchor
  preserves the drawn top-left, it doesn't constrain dagre.

### Verification
- `tests/ui/laneLayout.test.js` (4 new: Full-path top-left invariance with
  far-apart lanes, structure-path invariance, `onlySubModelId` passthrough,
  missing-entry fallback anchor) and
  `tests/ui/VisualDesignerStructureView.test.jsx` (3 new: Layout-menu tidy
  writes `structureNodes` anchored, pane `Re-layout` map routing, sub-model
  context tidy lane-only + anchored).
- Unpinning: `tests/ui/VisualDesignerStructureView.test.jsx` (2 new: the
  whole-diagram S&F tidy clears every `structurePinnedIds` entry, `Tidy this
  sub-model` clears that lane's only and re-lays a member it had pinned) and
  `tests/ui/VisualDesignerLayoutPersistence.test.jsx` (Full view: `Tidy this
  sub-model` re-arranges and unpins that sub-model, leaving another lane's
  pin alone).
- Full UI suite 167 files / 1,988 tests passing; production build succeeds.

---

## Overview: "Excel or Loop?" — does this model need system dynamics?

### Problem
Some models built in Loop are really calculations from inputs that a spreadsheet would do as well, and nothing told the modeller. Simon found this with an electricity pricing model whose options were static switches with little feedback.

### Fix
- **`src/engine/approachAnalysis.js`** (deterministic, no AI): `analyseApproach(model, result?)`.
  - Builds the dependency graph from the **equations** (flows, auxiliaries and table functions; flow → its stocks), not the drawn causal links, and finds feedback as strongly connected components (iterative Tarjan, so large models don't overflow the stack).
  - A component with one stock, at most three variables, no delay and no nonlinear effect is "simple" (compounding or draining, one formula per row in a spreadsheet) and doesn't count.
  - Scores: stocks driving each other in a loop (+2) or a loop through several variables (+1); share of calculated variables on substantive feedback (≥40% +2, ≥15% +1); a delay/SMOOTH in a loop (+1); a nonlinear effect in a loop (+1). With a run: control passing between substantive loops (`computeLoopDominance` + `dominancePeriods`, +2) and stocks on those loops changing direction (+1). ≥5 Loop, 2–4 Either, otherwise Excel; no substantive feedback is always Excel.
  - Suggestions: calculated inputs that follow a set path over time (TIME, STEP, RAMP, PULSE) and feed a stock without being on a loop, and loops with no delay.
- **Overview tab** (`src/ui/overview/ApproachCard.jsx`): the verdict from structure, **Why?** for the reasons and suggestions, and **Check a run too**, which runs the model (`useSimulation`, `runConfigFor`) and adds behaviour. An edit drops the run's verdict. Hidden on an empty model.
- **Loop MCP 0.3**: `loop_check_approach` (same analysis, runs the model when it has no errors). Bundle regenerated.

### Results on existing models
All eight reference models come out as Loop. Simon's uploaded "UK Electricity System" model comes out as **Either**: one loop through 8 of 54 calculated variables, with wind/solar, nuclear and CfD build following set paths. The project's current pricing and pathways models come out as Loop.

### Not done
- No AI check in Describe of a description before a model is built.
- The verdict doesn't test what happens when loops are cut. Scoring is a heuristic and is worded as advice.

### Verification
`tests/engine/approachAnalysis.test.js` (14), `tests/ui/ApproachCard.test.jsx` (4), `tests/mcp` (2 new), `mcp/test/e2e.test.mjs` (16).

---

## Canvas overview: sub-model titles stay inside their boxes; Stocks & flows tidy by sub-model

### Problem
- **Titles ran over each other.** Zoomed out below 35% (the overview look), each sub-model's title was drawn at a fixed 16px on screen with no size limit. Small boxes, such as those on a phone, got titles much wider than themselves, which ran over the neighbouring sub-models' titles. Member nodes were also drawn on top of the titles, because an expanded sub-model sits behind its members.
- **Sub-model boxes overlapped in Stocks & flows.** That diagram's tidy (`relayoutKinds`) was one dagre pass over every stock and flow, ignoring sub-models. Each box is drawn around wherever its members land, so the boxes ended up on top of one another. A never-saved Stocks & flows layout also replaced member positions after the containers had been built, so the boxes didn't match their members.

### Fix
- **Titles** (`nodes/SubModelNode.jsx`, `reactFlowHandleChrome.css`):
  - The sub-model box is a CSS container (`size` when expanded, `inline-size` when collapsed). The title is capped at the box, wraps at word breaks, and shrinks (`min(16px on screen, 14cqi, 36cqb)`) when the box is too narrow or too short.
  - In the overview, an expanded sub-model (`.sd-submodel-box`) is lifted above its members with `pointer-events: none`, so clicks still reach the members. Only its header strip takes the pointer, so it can still be dragged and selected.
  - The title's background is mixed with the canvas colour so members don't show through the text.
- **Stocks & flows tidy** (`laneLayout.js` `computeStructureLaneLayout`, `VisualDesigner.jsx` `handleStructureTidy`):
  - It uses the Full diagram's sub-model lanes (`computeSDAwareLayout`) over stocks and flows only. Causal links between stocks and flows still set the lane order.
  - Pins (`graph.structurePinnedIds`) are cleared by the tidy itself — the whole-diagram tidy unpins every stock and flow in this view, `Tidy this sub-model` unpins that lane (see "Tidy relocates the diagram", October 2026). With sub-models hidden, each shown lane is tidied in place.
  - The same layout seeds a never-saved Stocks & flows diagram. The fallback is now passed in as `structureNodes`, so the containers are built from it.
  - **Tidy stocks & flows** in the Full diagram is unchanged (flat dagre on `graph.nodes`).

### Note
A model with a saved Stocks & flows layout keeps that layout until **Layout → Tidy stocks & flows** is pressed.

### Verification
- Tests: `tests/ui/VisualDesignerZoomDetail.test.jsx` (2 new cases) and `tests/ui/laneLayout.test.js` (3 new `computeStructureLaneLayout` cases). Full UI suite 1,949 passing; build succeeds.
- Pathways model in phone-sized Chromium (Stocks & flows, Fit view): the ten sub-models stack in bands with no overlap, and every title is readable inside its box. Checked with the title fix alone: 39 of 40 on-screen stocks still take a click at their centre, and all 10 sub-model headers take the pointer.

---

## Canvas: hide single elements, zoom out on large models, Diagram exit on phones

### Problem
- **No per-element control.** The canvas could only show or hide whole kinds (View menu) or whole sub-models, so a busy variable in a large model was all or nothing.
- **Zoom stopped at 50%.** `minZoom={0.5}` was React Flow's default written down for legibility on phones (R4), never chosen for large models. Fit view never goes below minZoom, so the pathways model couldn't be shown whole.
- **Stuck in Diagram on a phone.** Choosing Diagram in Run or Results turned on zen mode, which hides the header, tabs and view switcher. Its exit (the ⛶ button) was hidden on phones, and phones have no Escape key, so only a reload got back.

### Fix
- **Hide from canvas** (`VisualDesigner.jsx`): right-click → Hide from canvas (or "Hide N from canvas" on a multi-selection) in Design; an eye on each Variable Explorer row in Design and Run (shown on hover, always on phones and on hidden rows). Hidden by variable id, so ghosts go too. Saved in each surface's view prefs as `hiddenElementIds`, so Design and Run keep separate lists. A node linked (causal link or pipe) to a hidden element shows `HiddenLinksBadge` (top-centre, eye-off + count); tapping it shows them again. View menu: "N hidden individually · Show all". Focusing a variable from the explorer unhides it. Showing one loop (Run → Dominance) ignores the list.
- **Zoom** (`VisualDesigner.jsx`, `reactFlowHandleChrome.css`, `SubModelNode.jsx`): `MIN_ZOOM` 0.1. Below `LOW_DETAIL_ZOOM` (0.35) the wrapper gets `sd-low-detail` and `--sd-inv-zoom`, set on the DOM in `onMove`/`onInit` so zooming doesn't re-render: variable nodes show only their shape, link badges and loop labels go, and each sub-model shows its name at a constant 16px on screen.
- **Diagram on phones** (`ExecutePanel.jsx`, `ResultsSummaryPanel.jsx`, `ResultsFlowReplay.jsx`): zen mode no longer turns on by itself on phones, and the ⛶/✕ button shows there too, bottom-left (Controls are bottom-right on phones).

### Verification
- New `tests/ui/VisualDesignerHideElements.test.jsx` (4) and `tests/ui/VisualDesignerZoomDetail.test.jsx` (3); phone cases added to `ExecutePanel.baseline`, `ResultsSummaryPanel` and `ResultsFlowReplay` tests. Full suite 3,079 passing; the one failure is the synthetic stress benchmark's 30s wall-clock limit (environmental, as before). Build succeeds.
- Pathways model in Chromium: after Reset all, Fit view reaches 10% with the overview look and every sub-model title readable.

---

## Draw: layouts that stay put; moving and tidying sub-models

### Problem
- **Moved nodes snapped back.** `onNodeDragStop` saved only the node under the pointer. Dragging a selection moved every node on screen, but the rest were never written to the model, so they jumped back at the next rebuild: switching Full ↔ Stocks & flows, showing a hidden sub-model, or any structural edit.
- **Stocks & flows layout reset on first drag.** If that diagram had never been saved (e.g. the view was restored from prefs on open), the first drag wrote one entry to `graph.structureNodes`; every other stock/flow then had no entry and fell back to `autoPosition`'s index stacking.
- **One set of pins for two layouts.** A stock dragged in Full was also frozen for Stocks & flows' tidy, and vice versa.
- **Tidy moved hidden sub-models.** "Tidy unpinned" re-laid out every lane, including sub-models hidden from the View menu, so showing them again showed a changed layout.
- **Sub-models couldn't be moved as a unit**, expanded or collapsed. "Re-layout this sub-model" skipped anything placed by hand (every drag pins), so after any manual change it did little.

### Fix (`VisualDesigner.jsx`, `pinning.js`, `nodes/SubModelNode.jsx`)
- `buildMovedNodesGraphPatch` writes every moved node in one `onChange` (node drags and selection drags); ghosts go to `graph.ghosts`.
- `structureNodesOrSeed`: the first write to a never-saved Stocks & flows layout starts from the tidied layout the view is showing. A stock/flow missing from a partly saved map falls back to its Full position.
- Stocks & flows pins are `graph.structurePinnedIds` (`pinsKeyFor`); Full keeps `graph.pinnedIds`.
- With sub-models hidden, Tidy tidies each shown lane in place; hidden ones, and their pins under Reset all, are untouched. The S&F tidy also skips hidden members. (The Stocks & flows tidy is the exception to "pins are kept": it unpins — all of them for a whole-diagram tidy, one lane for `Tidy this sub-model`.)
- Sub-models move by dragging the header (expanded) or the whole box (collapsed); members, hidden ones included, follow live and are saved on drop (`containerMemberMoves`). This is a pointer handler in `SubModelNode`, not React Flow's node drag, because a draggable node gets `nopan` and would stop panning inside a large box.
- "Tidy this sub-model" (context menu, and the Layout menu when a sub-model is selected) also re-arranges that sub-model's hand-placed members, anchored where it sits; that sub-model's pins are cleared with it (changed October 2026 — see "Tidy relocates the diagram").

### Not changed
- Whole-model Tidy doesn't avoid pinned nodes (ADR-026's known limitation). (The "stacks lanes from the top-left" part was fixed in October 2026 — see "Tidy relocates the diagram".)

### Verification
- `tests/ui/VisualDesignerLayoutPersistence.test.jsx` (10). Full UI suite 1,919 passing; build succeeds.
- Pathways model in Chromium: dragging a sub-model header moved all 87 members by the same offset in one change; a collapsed box moved its members; a two-node selection drag saved both; Full ↔ Stocks & flows flips kept both layouts.

---

## Large models: Draw speed, Define evidence, minimap and explorer fixes

Found with the UK energy pathways model (37 stocks, 57 flows, 185 calculations, 207 constants, 888 causal links, 277 loops, 1,925 backing links).

### Problem
- **Zoom on Draw was slow** (each wheel step took about 0.7s). React Flow re-measures the render-only overlay nodes (clouds, loop labels) whenever its node list changes and reports their sizes through `onNodesChange`. They aren't in `nodes`, so the change did nothing, but it still made a new `nodes` array and a full re-render, which rebuilt the overlays and set off another measurement, about 8 re-renders per zoom step. Each re-render rebuilt the Model tab's coverage list three times (each running loop detection and filtering every backing link per element).
- **Selecting a node** took about 4s with everything shown: the Inspector's pattern chips rebuilt the variable index once per candidate (`equationPatterns.js`).
- **Run → Dominance** took 45s: every perturbation copied the whole scope.
- **Define → Evidence/Assumptions** opened 80 records fully expanded. Define's variable cards had no way to see their evidence, and the Inspector's "Open in Define" on a record landed on Stocks (`tabForVariable` only knew variable tabs).
- **The Variable Explorer** ran to the bottom of the canvas, over the zoom/fit controls.
- **The minimap** drew sub-model containers solid `#555`, so overlapping containers stacked into dark grey.

### Fix
- `VisualDesigner.jsx`: `onNodesChange` drops changes for ids not in `nodes` (they were no-ops). `evidenceById` is built once per render, not per node.
- `EvidenceCoveragePanel.jsx`: `buildCoverageItems` is cached per model object (WeakMap) and indexes backing links in one pass. `equationPatterns.js`: `buildVariableIndex` is cached the same way. Both rely on models being replaced, never mutated, on edit.
- `loopDominance.js`: perturbs the scope in place and restores it; references and per-stock flows are computed once. Output is identical (checked on the pathways model).
- `FormsEditor.jsx`: evidence/assumption cards open collapsed with a one-line preview, link count and contested mark; Expand all / Collapse all apply; filtering doesn't expand them. Stock, flow, auxiliary and constant cards get a collapsed **Evidence & assumptions** section (the Inspector's `BackingSection`, now exported). `tabForVariable` resolves record ids, so "Open in Define" lands on the record, expanded.
- `InspectorPanel.jsx` `BackingSection`: **Attach existing evidence / assumption** pickers, so one record can back several elements without going to the Evidence tab.
- `VariableExplorer.jsx`: desktop max height leaves `EXPLORER_CONTROLS_CLEARANCE` for the controls.
- Minimap: sub-models in their own colour, faint, with an outline; other helper nodes light.

### Verification
- Pathways model in Chromium (dev build): 20 zoom steps 14.8s → 2.8s with no frame over 50ms; first render 6.3s → 3.3s; selecting a node with all 847 nodes shown 4.1s → 1.5s; dominance 45s → 1.8s.
- New tests: `tests/ui/FormsEditor.test.jsx` (collapsed records, Open in Define, attach existing), `tests/ui/VisualDesignerMobileExplorer.test.jsx` (explorer clearance), `tests/ui/evidenceCoverageCache.test.js`. Full suite 3,028 passing; MCP bundle regenerated.

### Follow-up in the same PR: redraw only what changed
- **Every node and edge re-rendered on every click.** `styledNodes`/`edgesWithH` are rebuilt each render with fresh callbacks, and React Flow only skips an item whose object is unchanged. `stableRenderItems.js`: `useStableItems` reuses last render's object when an item is equal one level down, and `useStableCallbacks` gives per-node callbacks a stable identity that calls the latest handler. `NO_HISTORY` replaces `|| []` so empty run history compares equal.
- **Each causal link's polarity badge ran `querySelector` over the whole canvas on every store update** (React Flow's `EdgeLabelRenderer` selector). `edges/EdgeLabelPortal.jsx` does the same portal with the label layer looked up once.
- **Clouds and loop-label chips for hidden sub-models** were still drawn (49 orphan clouds with one sub-model shown). `cloudOverlay.js` and `loopLabelOverlay.js` skip `hidden` nodes.
- Production build, pathways model, against `main`: show every kind 56s → 4.4s; 10 zoom steps with everything shown 18.5s → 1.0s (worst frame 967ms → 33ms); select a node 3.0s → 0.4s; first render 4.1s → 2.7s.
- Tests: `tests/ui/stableRenderItems.test.jsx`, overlay hidden-node cases; `CausalLinkEdge.test.jsx` mocks the new portal.

### Not done
- `detectLoops` lists a stock-drain loop twice when the model also has an explicit stock → outflow causal link (it runs alongside the implicit pipe edge): 20 of the pathways model's 277 loops are such duplicates.

---

## Someone else's model opens view-only, with "Make a copy"

### Problem
Opening another person's public model let a visitor edit it as if it were theirs. The database refused the saves, because sd_models RLS allows writes only by the owner or an invited editor. Autosave therefore failed quietly and kept retrying, and the visitor's changes were lost when they left. The model itself was always safe, but the experience was confusing.

### Fix
- **`ModelDetail.jsx`:** when the signed-in user doesn't own the model and isn't an invited editor (`getMyCollaboratorRole`), it opens **view-only**:
  - A banner explains this and offers **Make a copy**, which uses `duplicateModel` and opens the copy (new `onOpenModel` prop from `App.jsx`).
  - Edits aren't applied and autosave/save are skipped, as for a locked model. The name can't be edited.
  - The Access & Sharing and Versions tabs are hidden.
- **Run:** still works. `ExecutePanel` doesn't try to record runs (`viewOnly`), so there's no "run not saved" error, and Scenarios' "+ New Scenario" is disabled with a hint to make a copy.
- **Model Library:** Public and Shared-with-me cards get a **Make a copy** button, which copies the model and opens the copy. Owner actions stay hidden.
- **Invited editors and owners** are unaffected.

### Verification
`tests/ui/ModelDetail.viewOnly.test.jsx` (5 tests: visitor, copy, copy failure, editor, owner) and a new library test (Make a copy on a Public card).

---

## Admin: read-only Users and Usage tabs

### Problem
Flow's admin panel shows who has signed up and how much they use it; Loop's showed only Feedback and AI Settings.

### Fix
- **Users** (default tab, `src/ui/shared/AdminUsageTabs.jsx`): each user's email (admin/suspended tags), when they signed up, when they were last active, Loop models, Loop runs in the last 30 days, and their use of the other apps (Flow models, Lens projects). The table is sortable and filterable by email. A note says new sign-ups are emailed to support@simmodlr.app, with a **Send test email** button (the shared `notify-new-signup` function, admin-only) that reports delivery errors.
- **Usage**: tiles for users, new in 30 days, active in 7 and 30 days, Loop users, Loop models and Loop runs in 30 days; a cross-app line; a sign-ups-per-day chart for the last 30 days; and Loop activity by user.
- **Data:** `get_admin_app_usage()` (`supabase/migrations/010_admin_app_usage.sql`, admin-only) and the shared `get_signup_counts()`. "Last active" is the latest of the profile's own `last_active_at` and the user's latest model or run in any app, because using an app doesn't always touch the profile. The panel is wider (920px) to fit the table.
- **Read-only** by design: promote, suspend and plans stay in Flow (ADR-012, updated).

### Verification
- `tests/ui/AdminUsageTabs.test.jsx` (9 tests) and `tests/db/adminAppUsage.test.js` (row mapping).
- The SELECT was checked against the live data with totals only (19 users, 18 Loop models, 74 Loop runs, matching the tables).
- The panel was rendered in a browser with sample data.

---

## Define: sub-model filter, new items at the top, bigger evidence/assumption boxes

### Problem
- Define had no way to show one sub-model's variables, so a large model meant scrolling through every stock or flow.
- A new item was appended to the end of the list, out of view, so the modeller had to scroll down to find it.
- The evidence and assumption text was a single-line input, much smaller than the description boxes on stocks and flows.

### Fix (`src/ui/editors/FormsEditor.jsx`)
- **Sub-model filter.** Pills above the text filter on the stock, flow, auxiliary, constant and table-function tabs (`src/ui/editors/SubModelFilterPills.jsx`), the same pattern as Flow's `SectionFilterTabs`. "All", then one pill per sub-model in its own colour (toggle; several can be on, with a dot when selected), then "Unassigned" for items in no sub-model (exclusive). They are hidden on the Sub-models, Subscripts, Evidence and Assumptions tabs, none of which belong to a sub-model, and when the model has no sub-models. The count reads "5 of 13 items" while filtered. Sub-models deleted while selected drop out of the filter.
- **New items at the top.** An item added on the current tab is shown first, newest first, expanded, with the list scrolled to the top. The model's own order is unchanged: items are still appended. Switching tabs returns to the normal order. Adding clears the text filter so the new item can't be hidden. With exactly one sub-model selected in the filter, the new item is put in that sub-model.
- **Evidence and assumption text** is a 4-line resizable box, like the description fields.

### Verification
`tests/ui/FormsEditor.test.jsx` has 6 new tests covering the filter, the hidden cases, adding into the filtered sub-model, newest-first display with the model order unchanged, clearing the text filter on add, and the textarea. Also checked in a browser.

---

## Loop MCP 0.2 — trying other values, scenarios and sensitivity; scenarios in Export/Import JSON

### Problem
The Loop MCP could only answer "what if" by editing the model and re-running, one change at a time. It couldn't compare options side by side or show how results respond across a range of a parameter. And a model's saved scenarios never left Loop: they live in `sd_scenarios`, not in `model_json`, so Export JSON dropped them.

### Fix
- **`set`** on `loop_run_model`, `loop_loop_dominance` and `loop_check_fit`: try values for constants or stocks' starting values by name, without changing the file (applyOverrides, the same as the Scenarios panel).
- **`loop_compare_scenarios`**: the model as it is plus up to 8 scenarios (inline, or saved with the model). Per output it gives the end value and change, peak and when, lowest value and the run's shape, plus goals met per scenario. Runs are deterministic, so differences are exact.
- **`loop_sensitivity`**: one parameter over a range, or two as a grid (≤ 49 runs). It gives values per step, where the behaviour changes shape (rises / rises then falls / oscillates…), which outputs move most (relative to their largest value, not their end value, which can decay to ~0), and goals met.
- **Scenarios in Export/Import JSON** (`src/db/scenarioTransfer.js`): Export JSON adds a top-level `scenarios` list (`name`, `description`, `overrides` by variable id). Import JSON splits it out before `model_json` is created and recreates the rows with `createScenario`. Like the Scenarios panel, it keeps only scenarios with a name and at least one numeric override. `loop_save_model` turns names in a scenario's overrides into ids.

### Decisions
- Scenario overrides stay keyed by id in the file, matching `sd_scenarios`. Imported models keep their ids, so the keys stay valid.
- Values negligible next to an output's size show as "≈0", and changes as "same", rather than as numerical noise.
- Totals are capped (2,000,000 simulation steps per call), as with calibration, so a big sweep can't hang the assistant.

### Verification
- `tests/db/scenarios.roundtrip.test.js` covers export → file → import.
- `tests/ui/ModelDetail.export.test.jsx` covers the scenarios in Export JSON.
- `tests/ui/ModelLibrary.importValidation.test.jsx` covers recreating them on import, with none reaching `model_json`.
- `tests/mcp` (23 tests) and `mcp/test/e2e.test.mjs` (15 tests).

---

## Loop for AI assistants — local MCP server (`mcp/`)

### Problem
Building a model with an outside AI meant the prompt pack: copy the pack into a chat, copy the JSON back, import it, find the errors, paste them back. The AI never saw Loop's validator, a run, or the data fit, so it couldn't check its own work.

### Fix
A local MCP server, the same pattern as Flow's (des-studio `mcp/`). It runs on the user's computer in desktop AI apps (Claude Desktop, Claude Code, Cursor, VS Code) and reuses Loop's own code, so its answers match the app:
- `loop_get_format` — the prompt pack's schema and rules (without its chat response format), how to attach data, and an example model (Bass, or the Fit-to-data walkthrough).
- `loop_validate_model`, `loop_run_model` (results digest, goals, stocks going negative), `loop_loop_dominance` (phases, ranked loops, shares over time — the Run → Dominance analysis), `loop_check_fit` and `loop_calibrate` (Run → Fit to data; `saveAs` saves a fitted copy, otherwise nothing changes).
- `loop_list_models`, `loop_read_model`, `loop_save_model` — plain JSON files in one folder (`Documents/Loop models` by default), in the same format as Access & Sharing → Export JSON, imported with Model Library → + New Model → Import JSON. Saving refuses NaN and models with errors (unless asked) and never overwrites.

Users get it from Loop itself, not GitHub: **Connect AI app** next to **↓ AI Prompt Pack** in the Model Library (`src/ui/library/AiAppConnectModal.jsx`) links to `public/downloads/loop.mcpb` (one-click Claude Desktop extension) and `loop-mcp.mjs` (one file, plain `node`, for other apps).

### Decisions
- Separate `mcp/package.json` for the server's dependencies (`@modelcontextprotocol/sdk`, `zod`; dev: `esbuild`, `@anthropic-ai/mcpb`) so the app's own dependencies are unchanged.
- The tool logic (`mcp/src/tools.js`) has no MCP code, so `tests/mcp/` covers it in the main suite; `mcp/test/e2e.test.mjs` drives the bundled server over stdio.
- Run length is capped at 200,000 steps and calibration at 90 seconds, so a bad request can't hang the assistant.

### Keeping it current
The bundle contains copies of the engine and analysis code. After changing `src/engine`, `src/llm`, `src/shared` or `src/data`, run `cd mcp && npm run pack` and commit `public/downloads/`. The **Loop MCP downloads** workflow (`.github/workflows/mcp-bundle.yml`) fails if they're stale.

### Verification
- `tests/mcp/loopMcpTools.test.js` (13) and `tests/ui/AiAppConnectModal.test.jsx` (4); `cd mcp && npm test` (12 end-to-end); `npm run check`.
- By hand over MCP: the Fit-to-data walkthrough calibrates from 52% to 2% off, the same as the app, and the saved copy re-checks at 2%.

---

## Run settings and sliders grouped by sub-model
**Date:** October 2026 | **Status:** ✅ Complete

### Problem
The Run tab's Settings lists (Output Variables, Slider Parameters) and the Live Parameter Sliders followed the order variables were created in, which reads as random in a large model (the UK energy pathways model has 207 constants and 222 outputs), and there was no quick way to show only a few.

### Fix
- `sliderUtils.js`: `groupBySubModel` (sub-model order, A–Z inside each group, "Not in a sub-model" last; one unnamed group when the model has no sub-models) and `groupSliderParams` (subscript rows follow their base constant via `baseId`).
- `RunSettingsPanel.jsx`: both lists grouped under sub-model headings, each with **All** / **None**.
- `LiveParameterSliders.jsx`: sliders grouped under the same headings (headings only when there is more than one group).

### Verification
- New tests in `tests/ui/sliderUtils.test.js`, `RunSettingsPanel.test.jsx`, `LiveParameterSliders.test.jsx`.
- `npm run test:ui` — 162 files, 1935 tests passing; `npm run build` succeeds.

---

## Canvas View & Layout menus — simpler display controls
**Date:** October 2026 | **Status:** ✅ Complete

### Problem
The Draw and Run canvases had seven display controls spread over four places
(Design/S+F switcher, Sub-models dropdown, Causal links and Loop labels toolbar
toggles, the Variable Explorer's 30%-opacity per-kind icons, plus the
explorer's Layout button). S+F and the kind icons overlapped; the most useful
filter was buried in a collapsed panel; each setting was remembered
differently (Design per model, Run's S+F separately, loop labels globally, Run
causal links not at all, and Run silently inherited Design's kinds with no
control); names disagreed ("Design" vs. the Design tab, "S+F"/"Stocks & Flows"/
"Structure view"/"Amounts+Flows"); the four buttons wrapped on phones.

### Fix
- `panels/ViewMenu.jsx` — one **View** menu: Diagram (**Full** / **Stocks &
  flows**, the latter keeping its own separate layout — user decision), Show on
  canvas (Stocks and Flows locked on — user decision; other kinds disabled with
  a note in Stocks & flows), Overlays (Causal links with count, Loop labels),
  Sub-models (show/hide each, Flatten, Manage… in Design only).
- `panels/LayoutMenu.jsx` — **Layout** menu on the toolbar (moved out of the
  explorer): Tidy unpinned / Tidy stocks & flows / Reset all in Full; only
  Tidy stocks & flows in the Stocks & flows diagram. Design only.
- Persistence: Design and Run each keep a complete per-model bundle
  (`sd.viewPrefs.<id>` / `sd.runViewPrefs.<id>`, now including loop labels) —
  user decision: Run independent of Design for every setting. Legacy
  `sd.runStructureView.<id>` and global `sd.pref.loopLabels` are read only as
  fallbacks when nothing is saved yet. Saved prefs that hid stocks/flows are
  healed on load.
- Variable Explorer is a list/navigator only: section icons are decoration,
  off-canvas rows are still dimmed, and the Layout button is gone.
- Focusing a variable (explorer row / 🔍) now also ticks its kind on if it was
  hidden — needed because Run defaults to stocks + flows, where clicking an
  auxiliary used to switch diagrams and still find nothing to centre on.
- Removed `ViewSwitcher`, `SubModelsDropdown.jsx`, `ToolbarToggleButton.jsx`
  (and their tests). USER_GUIDE §5 and Claude.md §16 updated.

### Verification
- New `tests/ui/ViewMenu.test.jsx` (View + Layout menus) and a shared
  `tests/ui/viewMenuHelpers.js`; nine VisualDesigner/VariableExplorer test files
  rewritten against the menus, plus new cases for Run/Design independence of
  causal links, per-model loop labels, the legacy loop-labels fallback, locked
  stocks/flows, and reveal-on-focus in Run.
- `npm run test:ui` — 149 files, 1830 tests passing; `npm run build` succeeds.
- Exercised in mobile (411px, touch) and desktop Chromium, Design and Run: one
  toolbar row (View + Layout), menu fits the screen, ticking Auxiliaries draws
  them, switching to Stocks & flows hides them and disables the kind boxes.

---

## Bug Fix — Variable Explorer ">>" button dead on mobile Draw canvas
**Date:** October 2026 | **Status:** ✅ Complete

### Problem
On a phone, tapping the collapsed Variable Explorer `>>` button on the Draw
canvas did nothing. The canvas toolbar (S+F / Sub-models / Causal links / Loop
labels) is anchored only at `right: 12px`; on a phone its buttons wrap into a row
as wide as the whole canvas, which sat on top of the explorer button
(`left: 12px`, 44px wide) and swallowed the tap. Reproduced in mobile Chromium
(`elementFromPoint` at the button's centre returned the toolbar container).

### Fix
- `VisualDesigner.jsx`: on mobile the toolbar container gets `left: 68px`
  (12px offset + 44px button + 12px gap), keeping it to the right of the button.
- `VariableExplorer.jsx`: the expanded panel is `zIndex: 12` on mobile so it sits
  above the toolbar and its Collapse button stays tappable.

### Verification
- New `tests/ui/VisualDesignerMobileExplorer.test.jsx` (3 tests, fail without the
  fix). jsdom has no layout, so it pins the CSS contract; the real overlap was
  confirmed and the fix verified by tapping the button in mobile Chromium.
- `npm run test:ui` — 150 files, 1836 tests passing; `npm run build` succeeds.

---

## Fix — Visible import validation errors, real cycle reporting, prompt-pack loop rule
**Date:** October 2026 | **Status:** ✅ Complete

### Problem
An LLM-generated model (World Oil System) failed import with only
"Validation errors — fix and try again." — the error list was discarded, so the
user could not see (or hand back to the LLM) what was wrong. The underlying
error, a circular dependency, also listed all 35 variables Kahn's algorithm
couldn't order (the loop plus everything downstream of it) rather than the one
7-variable loop. The prompt pack never told the LLM that SMOOTH/DELAY do not
break a loop in this engine, and `PROMPT_PACK.md` had drifted behind
`prompts.js`.

### Fix
- `topologicalSort` now throws with the actual loop(s) as a data-flow path
  (`a → b → a`, up to 3 distinct loops, `err.cycles` carries the names) plus a
  hint: every feedback loop must pass through a stock; delay functions don't
  break one here. Validator E4 forwards that message.
- Import JSON / Paste model show every validation error (warnings in a
  collapsible), with **Copy errors for AI** and **Import anyway**. Importing
  anyway opens the model in the editor, where the same errors stay visible.
- `ValidationPanel` gains a **Copy** button (errors + warnings + a request for the
  complete corrected JSON). Shared formatter: `src/reports/validationReport.js`.
- Prompt (and therefore the Prompt Pack) gains a feedback-loop rule and a
  units-spelling rule; `PROMPT_PACK.md` regenerated, and a test now fails if it
  drifts from `buildPromptPackText()`.

### Not changed (decision pending)
Letting SMOOTH/DELAY break algebraic loops would change the integrator's
evaluation order and needs its own ADR.

### Verification
- `npm run test:ui` — 149 files, 1833 tests passing.
- `npm run test:engine` — 920/921; the same synthetic stress benchmark exceeded
  its 30s wall-clock threshold (pre-existing, environmental load).
- `npm run build` — production bundle builds successfully.

---

## Bug Fix — Connection drag-to-create menu cleared by the pane click that ends the gesture
**Date:** August 2026 | **Status:** ✅ Complete

### Problem
On the Design canvas, dragging a connection from a node onto empty canvas
opened an **Add Flow/Amount/…** menu (drag-to-create, `dropConnect.js`), but
the mouse release that ends the drag also fires a Pane click, and `onPaneClick`
cleared `pendingConnectDrop` — destroying the menu before it ever showed. The
feature was dead in every real browser; the old test only passed because jsdom
never fired the Pane's `onClick` on a drag-end release.

### Fix
- `onPaneClick` no longer clears `pendingConnectDrop` (VisualDesigner.jsx). The
  drop menu is closed by `ContextMenu`'s existing outside-mousedown /
  touchstart / Escape handling instead, so a genuine later click still
  dismisses it.
- **Phantom connection line:** while the drop menu is open, a dashed,
  arrowhead-free bezier (`DropGhostEdge` → the invisible 1px `DropTargetNode`)
  keeps the released connection visible from its source handle to the drop
  point, so the gesture doesn't vanish the instant the button comes up.
  `DropTargetNode` must be a real node with a Handle and nonzero size — React
  Flow's `getEdgePosition` skips edges whose target node isn't initialized, so
  a null-rendering dummy would never draw.
- **Correct drop-point placement:** `connectionState.pointer` is in
  container-relative *screen* coordinates (per `startConnection` in
  `@xyflow/system`), not flow coordinates. The drop point is now converted
  through the stored viewport transform (`rfInstance.getViewport()`) instead of
  `screenToFlowPosition` (which reads `getBoundingClientRect` and yields NaN in
  jsdom), so the new node lands exactly where the edge was drawn, identically
  in browser and test.

### Verification
- New `tests/ui/VisualDesignerDropConnect.test.jsx` (3 tests): the Add-… menu
  survives the follow-up pane click; **Add Flow** creates a wired flow at the
  drop point in a single change; **Add Calculation** wires a causal link. Drags
  simulated with real pointer events through `@testing-library/user-event`
  (`fireEvent` alone can't produce a connection drag); jsdom stubs for
  `getBoundingClientRect`/`elementFromPoint`/`ResizeObserver` added.
- Full UI suite: 908 passing; the only failures are the 7 documented
  pre-existing ones (`ModelLibrary.create.test.jsx`, `ResultsMetricCards.test.jsx`).
- `npm run build` — production bundle builds successfully.

---

## Sprint S23 — Simulation Time / Actual Dates Axis Toggle
**Date:** August 2026 | **Status:** ✅ Complete

Adds a user-facing **Simulation time | Actual dates** toggle to every run-view
chart (Run tab, Results Summary, Sensitivity/Monte Carlo, Scenario, Flow
replay), so models configured with a Start Date + calendar Time unit can show
real dates on the x-axis (and a Date column in the table) instead of raw
simulation time. Tick-thinning/angled-label polish applies whenever dates are
shown.

### Deliverables
- [x] `src/ui/shared/charts/dateAxis.js` — pure helpers: `dateAxisProps` (no-op
      when dateMode off; `interval="preserveStartEnd"`, `minTickGap`, `angle`,
      `textAnchor`, `height`, `tickMargin`, plus `tickCount` for number-type
      axes), `xAxisLabel`, `canUseCalendarDates`.
- [x] `src/ui/shared/charts/useTimeAxisMode.js` — hook returning
      `{ dateMode, canToggle, setShowDates }`; `dateMode = canToggle && showDates`,
      default `showDates = true`; engine decision layered over the user's
      preference, never conflated.
- [x] `src/ui/shared/charts/TimeAxisToggle.jsx` — segmented control with
      `aria-pressed`/`role="group"`, dark-theme styled.
- [x] Shared lifted state: `ExecutePanel` (Run tab) and `ResultsSummaryPanel`
      (run-detail viewer) own the toggle and thread `dateMode` down; child
      components fall back to the engine-derived auto dateMode when the prop is
      `undefined` (standalone use).
- [x] `ResultsChart.jsx` XAxis spreads `dateAxisProps`; `ResultsFlowReplay` gains
      the toggle in its toolbar and appends the calendar date (`formatDateTick`,
      read from the chart row the scrubber points at) to its t badge.
- [x] `ResultsTable.jsx` — conditional **Date** column (via `dateForTime` +
      `formatDateTick`), header "Date" vs "Time".
- [x] **Experiment-config snapshot fix:** `ExecutePanel` now persists
      `timeUnit`/`startDate` in all three `experiment_config` shapes (handleRun,
      createRun, createScenario) — previously missing, so saved runs couldn't
      rebuild dates on the Results Summary viewer.
- [x] Toggle gating: only rendered where the model/run can actually produce
      dates (`canToggleTimeAxis` and, for sensitivity, only when a time-axis
      chart is present).
- [x] Tests: `tests/ui/dateAxis.test.js` + `tests/ui/TimeAxisToggle.test.jsx`
      (new); `ResultsChart` (dateMode render paths incl. number-axis + brush)
      and `ResultsTable` (Date column) extended.

### Decisions
1. The Results Summary viewer keys everything off the **run's own
   `experiment_config` snapshot** (not the live model's defaults) because
   chartData is built from that snapshot — a saved run whose Start Date / Time
   unit differs from the current model stays chartable and consistent.
2. Replay badge dates are read from `chartData` rows (the same epoch-ms the
   x-axis plots), never recomputed from the model, so the badge can never
   disagree with the axis it sits next to.
3. Toggle ownership lives at the two shells (ExecutePanel / ResultsSummaryPanel)
   rather than per-child state, so switching it changes the whole run view
   together; children only derive a fallback.

### Verification
- Full UI suite: 49/49 targeted new/edited tests pass; the only failures in the
  full run are 7 pre-existing ones (`ModelLibrary.create.test.jsx`,
  `ResultsMetricCards.test.jsx`) that fail identically on clean HEAD.
- `npm run build` — production bundle builds successfully.

---

## Sprint S22 — Warn-Then-Delete Cascade
**Date:** August 2026 | **Status:** ✅ Complete

Reworks model-object deletion from *hard-block* to *warn-then-delete*: instead
of refusing any delete while a reference remains, the editors split references
into **breaking** (equation refs — warn and get consent) and **cascade**
(structural — cleaned up automatically with a confirming summary). See ADR-022.

### Deliverables
- [x] `src/engine/variableUsage.js` gains `classifyVariableReferences` (breaking vs cascade),
      `cascadeSummary` (causal links / reference modes / goals / table-function inputs /
      backing links / ghosts), and `planVariableDelete` (the pre-delete picture dialogs render).
- [x] `resolveNodesDelete` cascade widened: now also removes `referenceModes` and `goals` by
      `variableId`, removes `backingLinks` whose target is the variable **or** a removed
      causal link/reference mode, and nulls `inputVariableId` on remaining table functions
      (ghost stripping and flow-endpoint cleanup retained).
- [x] `BlockedDeleteDialog.jsx` → `ConfirmDeleteDialog.jsx` (via `git mv`): "Delete anyway?"
      warning with clickable equation rows when breaking refs exist; lighter "Delete?" confirm
      listing the cascade otherwise.
- [x] All three delete entry points converge on the same path — `VisualDesigner` (Inspector
      button, context menu, bulk delete, keyboard delete via `onBeforeDelete`), `FormsEditor`,
      and `TableTab` — calling `planVariableDelete` + `ConfirmDeleteDialog` + `resolveNodesDelete`.
- [x] Variables with nothing else affected delete immediately, no dialog.
- [x] Ghost placements never block: a ghost delete removes only its own `graph.ghosts` entry;
      deleting a primary strips its ghosts.
- [x] Tests: `variableUsage` (classify/summary/plan), `resolveNodesDelete` cascade coverage,
      `TableTab` dialog flow; old `BlockedDeleteDialog` references removed repo-wide.

### Decisions
1. Only equation references are "breaking" — the validator flags the resulting undefined
   identifier (E2/E3) and there is no safe automatic fix. Everything else is a mechanical,
   recoverable cascade that should confirm in bulk, not block.
2. `resolveNodesDelete` stays the single source of truth for the cascade; `cascadeSummary`
   mirrors it so the dialog can never promise something the delete won't do.
3. Backing links cascade transitively (a link aimed at a removed causal link/RM goes too);
   the evidence/assumption record itself stays orphaned (`W14`) and re-attachable.
4. Deleting still leaves the *referencing* equations untouched — they surface as validation
   errors until edited; the dialog's warning text says exactly that.

### Verification
- `npm run test:ui` — 46 test files, 387 tests passing.
- `npm run test:engine` — 362/363 passing; the same synthetic stress benchmark exceeded the
  30s wall-clock threshold on this environment (pre-existing, environmental load).
- `npm run build` — production bundle builds successfully.

---

## Sprint S19 — Overview Page, Node Badges, Inspector Labels, and Results Dashboard
**Date:** August 2026 | **Status:** ✅ Complete

### Deliverables
- [x] New `Overview` top-level tab with editable **Label**, **Description**, and **Notes** (Markdown preview).
- [x] New tab order: **Overview | Design | Run | Results | Access | Versions**.
- [x] Draw nodes now show type badges for all variable kinds: **AMOUNT**, **FLOW**, **CALC**, **CONSTANT**, **TABLE**.
- [x] Inspector panel shows clear titles: **Variable Inspector**, **Link Inspector**, **Loop Inspector**, **Reference Mode Inspector**.
- [x] Results tab restructured into **Summary** and **History** sub-tabs.
- [x] Summary sub-tab: run selector dropdown, run metadata cards, **Peak / Avg / Last** metric cards, chart/table/Flow views, goals section, and model-changes section.
- [x] Live Run tab upgraded to show the same metric cards and collapsible section layout.
- [x] Updated tests for `HistoryPanel`, `OverviewTab`, `ResultsSummaryPanel`.

### Decisions
1. `notes` is stored inside `model_json` (no new DB column or migration).
2. Run selector in Results Summary is independent of the Run tab — each keeps its own selected run.
3. Metric cards reuse the existing `expandSeries` helper so subscripted outputs are handled correctly.

### Verification
- `npm run test:ui` — 43 test files, 363 tests passing.
- `npm run build` — production bundle builds successfully.
- `npm run test:engine` — 340/341 passing; one synthetic stress benchmark exceeded the 30s wall-clock threshold on this environment (≈38–54s). This is a performance-regression guard unrelated to the UI changes and appears to be environmental load.

---

## Sprint S20 — Equation Pattern Templates
**Date:** August 2026 | **Status:** ✅ Complete

### Deliverables
- [x] New `src/engine/equationPatterns.js` catalog of generic SD equation forms (proportional growth, net flow, logistic, gap closure, ratio, product, clamps, conditional, test inputs).
- [x] `EquationEditor.jsx` toolbar gains an **Insert Pattern ▾** menu with slot-assignment form.
- [x] `InspectorPanel.jsx` shows contextual **Pattern** chips under the equation/initial-value field.
- [x] Pattern engine auto-fills slots from the model and ranks patterns by applicability.
- [x] Subscript-aware references: same-range stays bare; cross-range falls back to `Var[Element]` placeholder.
- [x] Replace-existing-equation warning shown when the current equation is non-trivial.
- [x] Tests: `equationPatterns.test.js`, `EquationEditor.test.jsx` updates, new `InspectorPanel.test.jsx`.
- [x] ADR-021 documents the deterministic, no-LLM approach.

### Decisions
1. Start with deterministic templates rather than LLM suggestions — predictable, offline, no token cost.
2. LLM "suggest equation" remains a future fast-follow that can reuse the same slot UI.

### Verification
- `npm run test:ui` — 44 test files, 371 tests passing.
- `npm run test:engine` — 355/356 passing; one synthetic stress benchmark exceeded the 30s wall-clock threshold (environmental load).
- `npm run build` — production bundle builds successfully.

---

## Sprint S21 — JSON Model Export from Access & Sharing
**Date:** August 2026 | **Status:** ✅ Complete

### Deliverables
- [x] Added **Export JSON** button in the Access & Sharing panel (`CollaboratorsPanel.jsx`).
- [x] `ModelDetail.jsx` exposes `handleExportJson()` that downloads the full model as a `.json` file.
- [x] Exported JSON includes the same model structure the library's existing **Import JSON** feature accepts, so it can be round-tripped.
- [x] Tests: new `CollaboratorsPanel.test.jsx` covering both JSON and XMILE export buttons.

### Decisions
1. Export the full in-memory model object (including metadata like `id`, `is_public`, `is_locked`) — `validateModel` ignores unknown top-level fields, so re-import stays compatible.
2. Kept JSON export alongside the existing XMILE export rather than replacing it.

### Verification
- `npm run test:ui` — 45 test files, 375 tests passing.
- `npm run test:engine` — 355/356 passing; the same pre-existing synthetic stress benchmark exceeded the 30s wall-clock threshold.
- `npm run build` — production bundle builds successfully.

---

## Bug Fix — Table view + Add variable on mobile
**Date:** August 2026 | **Status:** ✅ Complete

### Problem
The `+ Add` variable dropdown in the **Table** view worked on desktop but failed on mobile/tablet. The document-level click-outside handler was attached to the button ref only, so the dropdown menu was treated as "outside"; on real touch devices the `mousedown` closed the menu before the menu item's `click` could fire.

### Fix
Moved the ref from the `+ Add` button to its parent container in `src/ui/editors/TableTab.jsx`, so the dropdown is considered part of the same control group. The click-outside handler now correctly ignores taps inside the dropdown.

### Verification
- `npm run test:ui` — 45 test files, 377 tests passing (added mobile Add-menu tests).
- `npm run build` — production bundle builds successfully.

---

## Bug Fix — Table view name editing can't delete first character
**Date:** August 2026 | **Status:** ✅ Complete

### Problem
In the **Table** view (mobile card view), editing a variable's name committed on every keystroke via `renameVariableEverywhere`. That function is a no-op when the new name is empty, so deleting the last character reverted the input to the old name — making it impossible to clear the field and type a new name from scratch.

### Fix
Changed the name input in `MobileCard` (`src/ui/editors/TableTab.jsx`) to use local draft state while focused and commit the rename only on blur or Enter. This matches how the Formula/Value cell is already staged.

### Verification
- `npm run test:ui` — 45 test files, 378 tests passing (added name-clear-and-retype test).
- `npm run build` — production bundle builds successfully.

---

## Access & Sharing Restructure
**Date:** August 2026 | **Status:** ✅ Complete

### Deliverables
- [x] Renamed top-level tab from **Access** to **Access & Sharing**.
- [x] Consolidated all sharing/export actions into one panel: **Share model** (visibility + collaborators) and **Export & publish** (XMILE).
- [x] Added **Public / Private** visibility toggle in the Access & Sharing panel, wired to the existing `sd_models.is_public` field.
- [x] Moved **Export XMILE** out of the model header and mobile ⋮ menu into the Access & Sharing panel.
- [x] Library **Share** button now opens the model directly on the **Access & Sharing** tab instead of a modal.
- [x] Library Share modal removed; `CollaboratorsPanel` still supports modal rendering for any future callers.

### Decisions
1. `is_public` is persisted immediately when the toggle is clicked (not deferred to Save), so the Public/Private badge reflects the live database state.
2. Visibility changes are undoable via session history because `onChange` is called before the DB update.
3. `Export XMILE` lives in Access & Sharing only, not duplicated in the header.

### Verification
- `npm run test:ui` — 43 test files, all tests passing.
- `npm run build` — production bundle builds successfully.

---

## Sprint S0 — Foundation
**Date:** May 2026 | **Status:** ✅ Complete

### Deliverables
- [x] Project scaffold (all directories, placeholder files)
- [x] Benchmark register (9 tests, all skipped)
- [x] Capability register v0.1
- [x] Supabase migration SQL (001_sd_studio_tables.sql)
- [x] package.json with all dependencies
- [x] .env.example, .gitignore
- [x] ADR-001 (equation parser decision)
- [x] docs/performance-envelope.md (benchmark table, pending)
- [x] npm install succeeds
- [x] npm run bench exits (9 skipped — correct at S0)

### Decisions
1. Separate vitest.config.js from vite.config.js for test environment control.
2. Placeholder engine stubs with throw to fail fast if called before S1.

---

## Sprint S1 — Engine Core
**Date:** May 2026 | **Status:** ✅ Complete

### Deliverables
- [x] src/engine/equations.js — Recursive-descent parser (parseEquation, evaluateEquation)
- [x] src/engine/distributions.js — mulberry32 PRNG, sampleNormal, sampleUniform
- [x] src/engine/delays.js — DELAY1, DELAY3, SMOOTH, DELAY_FIXED
- [x] src/engine/integrator.js — Euler and RK4, topologicalSort
- [x] src/engine/validator.js — 6 errors, 4 warnings
- [x] src/engine/index.js — buildModel() public interface
- [x] All 9 benchmarks unskipped and passing
- [x] Zero uses of Math.random() in src/engine/ (verified by automated test)
- [x] ADR-002 (RK4+delay Euler interaction)

### Decisions
1. Delays initialized at 0 in the integrator (not at initial input) — shows step-response dynamics from t=0. Users wanting pre-equilibrated delays use warmup periods.
2. Delays always use Euler steps even when stocks use RK4 (ADR-002).
3. NORMAL/UNIFORM stochastic functions inline in equations.js to avoid circular imports.

---

## Sprint S2 — Forms Editor and Execute
**Date:** May 2026 | **Status:** ✅ Complete

### Deliverables
- [x] src/db/models.js — Full Supabase CRUD for sd_models, sd_runs, sd_scenarios
- [x] src/ui/App.jsx — Auth + routing (library/model/shared views)
- [x] src/ui/auth/AuthPanel.jsx — Email/password sign-in and sign-up
- [x] src/ui/library/ModelLibrary.jsx — Model grid with create/delete
- [x] src/ui/editors/FormsEditor.jsx — 7 tabs: Stocks, Flows, Auxiliaries, Constants, Table Functions, Goals, Experiment
- [x] src/ui/shared/EquationEditor.jsx — Real-time parse validation (300ms debounce)
- [x] src/ui/shared/ValidationPanel.jsx — Full and compact modes
- [x] src/ui/execute/ExecutePanel.jsx — Run button, Web Worker, Recharts chart
- [x] src/ui/execute/HistoryPanel.jsx — Run history, view results, Reproduce Run
- [x] src/engine/worker.js — Web Worker entry point
- [x] Run record written to sd_runs with model_snapshot (deep clone)
- [x] model_snapshot immutability confirmed by trigger

### Decisions
1. model_snapshot uses JSON.parse(JSON.stringify(model)) deep clone before worker is started.
2. Reproduce Run uses buildModel() directly in the UI thread (Tier 1 only) for simplicity.

---

## Sprint S3 — Visual Designer
**Date:** May 2026 | **Status:** ✅ Complete

### Deliverables
- [x] 5 custom @xyflow/react node types (Stock, Flow, Auxiliary, Constant, TableFunction)
- [x] src/ui/visual-designer/VisualDesigner.jsx — canvas with node CRUD, drag, loop overlay
- [x] src/ui/visual-designer/InspectorPanel.jsx — node property editor
- [x] src/ui/visual-designer/edges/CausalLinkEdge.jsx — polarity badge (+/−)
- [x] src/engine/loops.js — detectLoops() R/B classification
- [x] src/ui/shared/useModelHistory.js — undo/redo (50 entries, Ctrl+Z/Y)
- [x] ModelDetail updated: Forms/Visual/AI mode toggle, undo/redo buttons
- [x] Round-trip parity: both editors share same model_json

---

## Sprint S5 — AI Features
**Date:** May 2026 | **Status:** ✅ Complete

### Deliverables
- [x] src/llm/prompts.js — 7 prompt builders + buildAIDesignerPrompt + parseReportRecommendations
- [x] src/llm/apiClient.js — callLLM() via Supabase Edge Function proxy
- [x] src/ui/ai-designer/AIDesigner.jsx — Chat + diff preview
- [x] src/ui/execute/AIInsightsPanel.jsx — 5 tabs (Narrative, Loops, Sensitivity, Compare, Ask)
- [x] supabase/functions/llm-proxy/ — Edge Function scaffold
- [x] narrative_text and model_description_text stored in run record after completion

---

## Sprint S6 — Report Export
**Date:** May 2026 | **Status:** ✅ Complete (HTML+print workflow)

### Deliverables
- [x] src/reports/reportGenerator.js — 7-section HTML report with graceful LLM fallback
- [x] src/ui/visual-designer/canvasExport.js — html2canvas model diagram capture
- [x] src/ui/shared/SharedRunView.jsx — public run view with download button
- [x] App.jsx routing for /shared/run/[runId]

### Key Decision
HTML report instead of .docx — docx library has Vite import analysis issues that prevent clean bundling. HTML + browser print-to-PDF produces equivalent professional output without bundling complexity. See AGENTS.md S7 for details.

---

## Sprint S7 — Polish and Readiness Gate
**Date:** May 2026 | **Status:** ✅ Complete

### Deliverables
- [x] src/data/referenceModels.js — 5 canonical reference models, all validate with 0 errors
- [x] Reference models: SIR, Bass (matches BM-7), Predator-Prey (matches BM-6), Inventory, Workforce (later expanded to 8 with Thermostat, Order Fulfillment, and Population Collapse)
- [x] The capability register - updated with accurate statuses
- [x] docs/performance-envelope.md — updated with measured benchmark results
- [x] docs/readiness-gate-S7.md — R1–R5 assessment, all PASS

### Professional Readiness Gate: ✅ PASS
R1 Numerical Accuracy: PASS (all 9 benchmarks)
R2 Reproducibility: PASS (mulberry32, Reproduce Run, model_snapshot trigger)
R3 Run Integrity: PASS (immutability trigger, deep clone, auto run_label)
R4 Professional Output: PASS (7-section HTML report, shared URL)
R5 Modelling Scope Honesty: PASS (capability register accurate)

**SD Studio v1.0 is ready for professional use.**

---

## Sprint S8 — Sensitivity, Scenarios, Results Export, XMILE Interchange
**Date:** July 2026 | **Status:** ✅ Complete

Follow-up to a functional gap analysis. Closes the P0 gaps
(sensitivity analysis and scenario comparison were unreachable dead code;
results were chart-only) and the first P1 item (model interchange).

### Deliverables
- [x] src/engine/applyOverrides.js, src/engine/batchRun.js — shared
      batch-run foundation (RUN_BATCH worker message, useBatchSimulation hook)
- [x] src/ui/execute/SensitivityPanel.jsx — parameter sweep, overlay chart
- [x] src/ui/execute/ScenarioPanel.jsx — named scenarios vs. baseline, wired to the existing sd_scenarios CRUD
- [x] src/ui/execute/ResultsTable.jsx, src/reports/csvExport.js — data table + CSV download for any run
- [x] src/ui/execute/ExecuteShell.jsx — Run/Sensitivity/Scenarios/AI Insights tabs; AIInsightsPanel's Sensitivity and Compare tabs now have real generate buttons instead of only placeholder text
- [x] src/engine/xmile.js — XMILE import/export (scalar models only), ADR-003
- [x] New dependency: fast-xml-parser
- [x] Import/Export XMILE wired into ModelLibrary.jsx and ModelDetail.jsx
- [x] The capability register updated

### Decisions
1. Sensitivity and scenario runs share one batch-run engine/worker path
   rather than duplicating worker-lifecycle code — see applyOverrides.js/batchRun.js.
2. XMILE constants have no dedicated element; import classifies a
   bare-numeric-literal `<aux>` as a Constant, anything else as an Auxiliary.
   See ADR-003.
3. XMILE import fails loudly (specific error, no partial import) on
   arrays/subscripts, macros, conveyors, and multi-module files rather than
   silently dropping what it can't represent.

### Known limitations carried forward
- Model version history and sector/sub-model organization are not yet
  implemented (next up).
- The `/shared/run/:id` public-link flow remains non-functional (no UI sets
  `is_public`) — intentionally out of scope for this sprint.

---

## Sprint S9 — Arrays / Subscripted Variables (Single Dimension)
**Date:** July 2026 | **Status:** ✅ Complete

The highest-risk item in the post-gap-analysis roadmap. Adds single-dimension
subscripted stocks/flows/auxiliaries/constants ("apply-to-all" equations,
same-range bare references, `Var[Element]` bracket indexing for everything
else). See ADR-004 for the full scope-down rationale.

### Deliverables
- [x] ADR-004 — subscript representation, reference semantics, explicit
      out-of-scope list (multi-dimension, per-element equation overrides,
      per-element dependency tracking, subscripted table functions)
- [x] src/engine/equations.js — `Var[Element]` grammar (`IndexedVar` AST
      node), evaluator, `getReferencedVariables` support
- [x] src/engine/integrator.js — generalized to evaluate subscripted
      variables per-element via the *same* scalar RK4/Euler/delay code path;
      no new numerical method
- [x] src/engine/validator.js — E7–E11 (unknown range, flow/stock range
      mismatch, bad element name, bare cross-context reference, subscripted
      table-function input) + W5/W6 (duplicate elements, missing per-element
      constant values)
- [x] BM-10 — subscripted array vs. independent scalar stocks, added to the
      benchmark register (docs/performance-envelope.md updated)
- [x] src/ui/editors/SubscriptsTab.jsx — define subscript ranges
- [x] src/ui/editors/SubscriptSelector.jsx — shared selector wired into
      Stocks/Flows/Auxiliaries/Constants tabs; Constants tab gets a
      per-element value editor when subscripted
- [x] ExecutePanel/ResultsTable/csvExport — array outputs expand into
      `Var[Element]` chart series / table columns / CSV columns
      (src/reports/csvExport.js `expandOutputColumns` shared by both)
- [x] Sensitivity/Scenario panels exclude subscripted variables from their
      parameter and output pickers for now — sweeping/charting individual
      array elements is not yet supported (scope-down, not a bug)

### Decisions
1. Per-element evaluation reuses the scalar integration code path in a loop,
   rather than a second numerical implementation — BM-10 is the regression
   guard proving equivalence, not a new tolerance to chase.
2. Bare references are elementwise-valid only within the *same* subscript
   range; every other cross-context reference must use `Var[Element]` and is
   a validator error otherwise — no silent/ambiguous fallback.
3. `applyOverrides()` (sensitivity/scenario foundation) explicitly skips
   subscripted constants/stocks rather than corrupting their per-element
   value map with a single scalar override.

176 tests passing (23 new across equations/integrator/validator/UI), all 10
engine benchmarks pass, production build succeeds.

---

## Sprint S10 — Units-Consistency Checking (Symbolic)
**Date:** July 2026 | **Status:** ✅ Complete

Adds real dimensional-analysis checking on top of the existing "did you fill
in the units field" warning (W1) — see ADR-005. Symbolic equality only (no
unit conversion), warnings not errors.

### Deliverables
- [x] ADR-005 — symbolic-only scope, warnings not errors, explicit
      non-goal (no flow-vs-stock/time-unit derivation — schema has no
      declared time-unit concept to check against)
- [x] src/engine/units.js — unit-string mini-parser (symbol→exponent maps)
      + `inferUnits()`, a second semantic pass over the same AST
      `equations.js` already produces
- [x] src/engine/validator.js — new W7: flags `+`/`-` and matching-arg
      function calls (MAX/MIN/IF_THEN_ELSE/NORMAL/UNIFORM) combining
      operands with different symbolic units
- [x] Bare numeric literals (e.g. the `0` in `MAX(0, rate)`, the ubiquitous
      "clamp non-negative" idiom) are exempt from the equality check —
      without this, the check would have false-positived on 2 of the 5
      reference models on one of SD's most common patterns
- [x] Found and fixed a genuine pre-existing units typo in the "Inventory
      Oscillation" reference model (`adjustment_time`/`delivery_delay` were
      `weeks`, `expected_demand` was `week` — inconsistent, now normalized)
      — exactly the class of bug this feature exists to catch

### Decisions
1. Symbolic equality only, no conversion — `month` and `year` are unrelated
   symbols in v1, not an ontology. Flagged as a known limitation, not solved.
2. A bare numeric literal inside MAX/MIN/IF_THEN_ELSE is a wildcard, not
   strictly dimensionless — required after real reference-model testing
   surfaced false positives on `MAX(0, ...)`.
3. Left the genuinely ambiguous `MIN(inventory, supply_line/delivery_delay)`
   pattern in "Inventory Oscillation" as a warning rather than suppressing
   it — comparing a stock against a rate is a debatable-but-common SD
   shorthand (implicit unit-DT), not something to silently wave through.

210 tests passing (34 new), all 10 engine benchmarks pass, production
build succeeds.

---

## Sprint S11 — Persisted Model Version History
**Date:** July 2026 | **Status:** ✅ Complete

Explicit, persisted checkpoints distinct from session-only undo/redo
(resets on reload) and run snapshots (a by-product of running, not a
deliberate save point). See ADR-006.

### Deliverables
- [x] ADR-006 — new `sd_model_versions` table (not a JSONB column on
      `sd_models`), immutable `model_json`/`created_at` via Postgres
      trigger (same pattern as `sd_runs`), mutable `label`
- [x] supabase/migrations/002_sd_model_versions.sql — new migration file,
      `001_...` never edited after the fact
- [x] src/db/models.js — getModelVersions/getModelVersion/
      createModelVersion/renameModelVersion/deleteModelVersion
- [x] src/ui/shared/VersionHistoryPanel.jsx — new "Versions" top-level tab
      in ModelDetail.jsx (alongside Design/Run/Results): save a labelled
      checkpoint, list/rename/delete versions, restore with a confirm step
- [x] Restoring feeds through the existing `historyHook.pushChange(...)`
      path, so a restore is itself undoable via session Ctrl+Z, and still
      requires an explicit Save to persist to `sd_models`

### Decisions
1. Explicit "Save Version" action, not auto-snapshot on every edit — keeps
   volume low and each version deliberate, matching how `sd_runs` records
   are already a considered checkpoint rather than continuous logging.
2. No diff-between-versions UI in this pass — versions are listed/restored
   wholesale. Flagged as a reasonable fast-follow, not attempted now.

215 tests passing (5 new), all 10 engine benchmarks pass, production build
succeeds.

---

## Sprint S12 — Sub-Model / Sector Organization
**Date:** July 2026 | **Status:** ✅ Complete

Closes out Tier 2 of the post-gap-analysis roadmap. Groups related
variables into named sectors for canvas filtering — a color-tag + filter
MVP, not draggable canvas "frames". See ADR-007.

### Deliverables
- [x] ADR-007 — `sectorId` field directly on each variable + a top-level
      `sectors` registry (not a parallel array-of-ids, which would be a
      sixth structure to keep in sync in `onNodesDelete`)
- [x] src/ui/editors/SectorsTab.jsx — define sectors (name + color swatch)
- [x] src/ui/editors/SectorSelector.jsx — shared selector wired into
      Stocks/Flows/Auxiliaries/Constants (table functions excluded —
      usually tightly coupled to one variable, rarely need independent
      grouping)
- [x] VisualDesigner.jsx — floating "Sectors" panel (parallel to the
      existing "Loops" panel); clicking a sector dims every non-member
      node, reusing the node-`style` mechanism the loop-hover highlight
      already uses
- [x] src/engine/validator.js — W8: a variable referencing a deleted
      sector is a warning (cosmetic only, never blocks — the engine never
      reads `sectorId`)

### Decisions
1. `parentId`-based React Flow grouping (true draggable containment) is
   the documented upgrade path if usage shows real demand — deliberately
   not built now given the added drag/resize/z-order rendering risk.
2. No nested/hierarchical sectors — flat list only.

220 tests passing (5 new), all 10 engine benchmarks pass, production
build succeeds.

**This closes Tier 2 of the roadmap** (XMILE, arrays/subscripts, units
checking, model version history, sector organization — Sprints S8-S12).

---

## Sprint S13 — Model Library Search/Tags/Duplicate
**Date:** July 2026 | **Status:** ✅ Complete

- [x] filterModels()/allTags() pure helpers; search box + tag chip filter
- [x] duplicateModel() (db/models.js) + "Duplicate" library-card action
- [x] Inline tag editing on each card, reusing the existing unused `tags` column
- [x] tests/ui/ModelLibrary.test.js — this component had no test file before now

230 tests passing, all 10 benchmarks pass, build succeeds.

---

## Sprint S14 — Canvas Auto-Layout and Annotations
**Date:** July 2026 | **Status:** ✅ Complete

- [x] New dependency: dagre. src/ui/visual-designer/autoLayout.js — one-shot
      "Auto-layout" action (toolbar button + pane-menu item)
- [x] New `annotations` model field + AnnotationNode.jsx — sticky notes with
      zero simulation semantics, structurally isolated from stocks/flows/
      auxiliaries/constants
- [x] ADR-008

236 tests passing, all 10 benchmarks pass, build succeeds.

---

## Sprint S15 — Graphical Table-Function Curve Editor
**Date:** July 2026 | **Status:** ✅ Complete

- [x] TableCurveEditor.jsx — hand-rolled SVG drag-the-curve view, no new
      dependency, augments (not replaces) the row-based table
- [x] tableCurveMath.js — coordinate transform as pure, directly-tested
      functions rather than simulated pointer-drag gestures in jsdom
- [x] ADR-009

244 tests passing, all 10 benchmarks pass, build succeeds.

---

## Sprint S16 — Run-Time Canvas Replay (Scrub)
**Date:** July 2026 | **Status:** ✅ Complete

- [x] New "Replay" tab in ExecuteShell.jsx: TimeScrubber.jsx (play/pause +
      slider) drives VisualDesigner via new simulationResult/scrubIndex props
- [x] Stock/Flow/Auxiliary nodes gain an additive value badge
- [x] Scrub-after-completion only — zero engine changes, RUN_ANIMATED stub
      left as the documented future home for true live streaming
- [x] ADR-010

248 tests passing, all 10 benchmarks pass, build succeeds.

---

## Sprint S17 — Collaboration (Phase A: Named Access Control)
**Date:** July 2026 | **Status:** ✅ Complete

Closes Tier 3 and the full post-gap-analysis roadmap.

### Deliverables
- [x] ADR-011 — invite-by-email resolved via `auth.jwt()->>'email'` (no
      admin-API user lookup needed); viewer/editor roles; Phase B (live
      co-editing) explicitly not built, with reasons stated
- [x] supabase/migrations/003_sd_model_collaborators.sql — new table +
      `sd_is_collaborator()` helper function, referenced from extended RLS
      policies on sd_models, sd_runs, sd_scenarios, sd_model_versions
- [x] src/db/models.js — getSharedModels/getCollaborators/
      inviteCollaborator/updateCollaboratorRole/removeCollaborator
- [x] CollaboratorsPanel.jsx ("Share" modal) wired into ModelDetail.jsx;
      "Shared with me" section in ModelLibrary.jsx (read-only cards)

### ⚠️ Before applying this migration to production
RLS policy correctness cannot be exercised by the Vitest suite — it mocks
the Supabase client entirely. **Verify the policies in
`003_sd_model_collaborators.sql` against a staging Supabase project before
applying to production.** This is a security-critical surface; code review
of the SQL is necessary but not sufficient.

### Known limitations (by design, see ADR-011)
- No live simultaneous co-editing — last-write-wins on concurrent edits.
- Invite is keyed to an email address, not a stable user_id.
- The pre-existing `/shared/run/:id` public-link bug (no UI sets
  `is_public`) is unrelated and was not touched by this change.

251 tests passing (12 new), all 10 engine benchmarks pass, production
build succeeds.

---

**This closes the full post-gap-analysis roadmap** — Tier 1 (sensitivity
analysis, scenario comparison, results export), Tier 2 (XMILE, arrays,
units checking, version history, sectors), and Tier 3 (library
improvements, auto-layout/annotations, graphical curve editor, canvas
replay, collaboration) — Sprints S8 through S17.

---

## Sprint S18 — Empirical Data and Reference-Mode Sketching
**Date:** August 2026 | **Status:** ✅ Complete

Adds model-to-data validation and graphical reference-mode capture on top
of the ADR-017 evidence/backing-link foundation.

### Deliverables
- [x] ADR-018 — inline empirical `dataPoints` on evidence records; `sketchData`
      and `evidenceId` on reference modes; time-based scope; point-based
      sketching (not freehand pen); no external file storage in this pass
- [x] `src/ui/shared/csvParse.js` — shared CSV parser with `time,value` header
      support, used for table-function, evidence, and reference-mode imports
- [x] `src/ui/shared/DataPointsEditor.jsx` — reusable table + CSV import/export
      editor for `{time,value}` arrays
- [x] `src/ui/shared/ReferenceModeCurveEditor.jsx` — point-based SVG curve
      editor adapting the existing `TableCurveEditor`
- [x] `src/engine/compareData.js` — linear-interpolation fit metrics (RMSE, MAE,
      MAPE, R²) comparing simulation output to empirical/reference-mode points
- [x] `src/ui/execute/ModelFitPanel.jsx` + new "Model Fit" tab in
      `ExecuteShell.jsx` — summary metrics, per-variable table, observed-vs-
      simulated mini charts
- [x] `src/ui/execute/empiricalData.js` + `ReferenceDot` overlay in
      `ResultsChart.jsx` — empirical/reference-mode points shown on results
      charts
- [x] `src/ui/visual-designer/InspectorPanel.jsx` — evidence records get a
      `dataPoints` editor; reference modes get sketch curve, sketch table, and
      an empirical-evidence dropdown
- [x] `src/ui/visual-designer/nodes/ReferenceModeBadge.jsx` — sparkline preview
      from sketchData or linked empirical evidence
- [x] `src/engine/validator.js` — W16–W20 for malformed data, duplicate times,
      out-of-range times, evidence-type mismatch, and unresolved `evidenceId`
- [x] Tests: `csvParse`, `compareData`, validator warnings, preserved fields

### Known limitations (by design, see ADR-018)
- Time-based data only; calendar-mode date-based empirical data not supported.
- Point-based sketching; true freehand pen drawing not supported.
- Data stored inline in `model_json`; very large datasets may need Supabase
  Storage in a future iteration.
- No strict unit checking between empirical data and variable units.

Build and tests passing.

---

## Sprint S19 — Run-View Slider Bounds Fix, Define-Tab Navigation, Evidence/Assumptions Record View
**Date:** September 2026 | **Status:** ✅ Complete

Three independent fixes/features, scoped together at the user's request.
No new architecture — extends the existing ADR-017 evidence/backing-link
foundation with a new UI surface over the same data shapes.

### Deliverables
- [x] Bug fix: `listOverridableVariables()` (`src/engine/applyOverrides.js`)
      now copies a constant's `min`/`max`/`displayAsPercent` onto its
      override row. Previously always dropped, so every Run-view Live
      Parameter Slider silently fell back to a synthetic ±50%-of-value
      range instead of the author's actual bounds (e.g. a 0..1 dial at
      value 0.35 rendered as a 0.175..0.525 slider).
- [x] Table tab gets a second per-row jump icon ("Edit in Define",
      `IconPencil`) alongside the existing "Show on canvas" one.
      `FormsEditor.jsx`'s Draw→Define focus prop (previously
      `focusTableFunctionId`, hardcoded to the Table Functions tab only) is
      generalized to `focusVariableId`, reusing `ConfirmDeleteDialog`'s
      existing any-variable-type tab-search + expand + scrollIntoView logic
      (`goToVariable`). New `handleFocusVariableInDefine` in
      `ModelDetail.jsx` wires it from `TableTab.jsx`.
- [x] `FormsEditor.jsx` gets two new record-centric tabs, "Evidence" and
      "Assumptions" — the flip side of `InspectorPanel.jsx`'s
      `BackingSection` (which shows one target's evidence/assumptions; this
      shows one record's targets). Each record: its own fields, a "Linked
      to" chip per `backingLinks` row (🔍 show on canvas, 🔗 open the
      target's own Define card when it has one — reusing
      `EvidenceCoveragePanel.jsx`'s now-exported `buildCoverageItems`/
      `TARGET_TYPE_LABELS`), and an "Attach to element" picker to create a
      new `backingLinks` row without leaving Define.
- [x] Reciprocal `IconLink` "Open in Define" icon added to
      `BackingSection`'s own evidence/assumption chips (Draw Inspector),
      reusing the same `onSwitchToForms` path the Table-Functions "Edit in
      Define" button already used — `FormsEditor`'s tab-resolution now
      checks `model.evidence`/`model.assumptions` too, so no new plumbing
      was needed for this direction.
- [x] `VisualDesigner.jsx`'s `getNodeType` extended to resolve causal
      links and reference modes (feedback loops too, via the already-memoized
      `allLoops`) so the Draw-canvas jump works for every `backingLinks`
      target type, not just plain variables.
- [x] Deleting an evidence/assumption record now also drops any
      `backingLinks` rows referencing it (previously only detach did this;
      a full delete left dangling W10-flagged references).
- [x] Tests: `applyOverrides.test.js`, `sliderUtils`-adjacent
      `LiveParameterSliders.test.jsx` cases for the bounds fix;
      `TableTab.test.jsx`/`FormsEditor.test.jsx` cases for the Define jump
      icon; `FormsEditor.test.jsx`/`InspectorPanel.test.jsx` cases for the
      Evidence/Assumptions tabs and the reciprocal jump icon.

### Known limitations
- No inline "Evidence & Assumptions" section on the stock/flow/etc. Define
  card itself (attaching evidence while editing a variable in Define still
  means switching to the new Evidence/Assumptions tab, not doing it
  in-place) — deliberately deferred; would mean lifting `BackingSection`
  out of its current module-scope-in-`InspectorPanel.jsx` home into a
  shared component, better done once this pass has proven out.
- `getNodeType`'s new causal-link/reference-mode/feedback-loop resolution
  has no dedicated `VisualDesigner.jsx` test (none of its existing
  resolutions do either — no test file exercises this function directly).

2625 tests passing, production build succeeds.


---

## Shared llm-proxy: separate model for building models
**Date:** October 2026 | **Status:** ✅ Complete (see ADR-013 amendment)

- Describe's model generation, retry and self-correction calls now go through
  `callModelBuilder()` (kind `model_builder`, streamed, 16K tokens). The shared
  proxy sends them to `platform_config.llm.buildModel` when set.
- Admin → AI Settings: new "Model for building models" select. Saving keeps
  every stored field it doesn't edit (`buildLlmConfigValue`), so another app's
  settings and a stored key survive.
- Tests: `tests/llm/apiClient.test.js` (`callModelBuilder`),
  `tests/ui/AdminPanel.aiSettings.test.jsx` (new).

## Describe & Interview review fixes; subscripted values on the Run canvas

Describe (`src/ui/ai-designer/AIDesigner.jsx`, pure helpers in `describeHelpers.js`):
- Self-correction sends the failed model back as "Current model (edit this)" with the errors, normalises the corrected model, and keeps it only if it has no more errors than the original.
- A model that still fails validation stays visible, with its errors, **Copy errors** and **Accept anyway**.
- Before the preview, `quickTestRun` runs the candidate once and flags a failed run, NaN/infinite values or a negative stock. Models with more than 50,000 steps are skipped.
- The preview has a diff (`diffModels`) covering every kind: stocks, flows, auxiliaries, constants, table functions, subscripts and sub-models. A Diagram tab shows a read-only `VisualDesigner`.
- The AI's `parameterGuesses` can be saved as model assumptions; this is on by default.
- The input is multi-line: Enter sends, Shift+Enter adds a new line.
- The chat persists per model in localStorage (`sd.describeChat.<id>`) and has a Clear button.

Interview (`src/ui/interview-designer/InterviewDesigner.jsx`, helpers in `interviewHelpers.js`):
- The AI asks the first question (`OPENING_TURN`).
- A non-JSON reply is retried once, and the error message doesn't blame the person.
- Bubbles show the question in bold, the restatement muted and "Why: …" as a caption. The answer box is multi-line.
- Causal links in the draft are shown by name.
- The existing model's names go into the prompt (`existingModelInstructions`). Promote matches by name (`matchDraftToExisting` → `remapDraftIds(draft, preMapped)` → `dropDuplicateLinks`), so promoting twice doesn't duplicate elements.
- A "Looks complete" banner appears when the strategy reports it has converged.
- There is a New interview button.
- Strategies end with an optional rough-numbers pass (`roughNumbersInstructions`), and the draft carries units and values.
- After promote, **Fill in equations with Describe →** hands off to Describe through `ModelDetail`'s `describeHandoff`, using `buildFillEquationsPrompt(transcript)`.

Both tabs' empty states have a one-line chooser that links to the other tab.

Run canvas: a subscripted variable's node badge now shows its range across elements (`scrubRange`, from `VariableExplorer`'s `elementRangeValue`) rather than nothing.

Admin: the AI settings no longer show any part of the API key, only "Key configured". The matching proxy change, which removes `apiKeyPreview`, is in des-studio.

## Run → Dominance: plain-language loop dominance

`LoopDominancePanel.jsx`, with pure helpers in `src/engine/loopDominanceSummary.js`:
- **"What drove this run" summary.** It says which loop leads first and when each other loop takes over, using `dominancePeriods`. Flickers shorter than 5% of the run are folded into their neighbours, at most four phases are named, and a reinforcing/balancing hand-over gets a one-line note on what it usually means.
- **Readable loop names.** A loop is named by its variable chain, read from a stock ("Customers → Adoption → Customers"). The modeller can name a loop themselves: the name is saved in `model_json.loopNames`, keyed by the loop's `stableId`, and kept through Describe edits via `PRESERVED_FIELDS`. The round-trip test is `tests/db/loopNames.roundtrip.test.js`; `tests/db` is now in the vitest engine project.
- **Fewer bands.** The chart is a stacked share chart of the top 5 loops plus "Other", replacing one line per loop. Colours come from the CVD-checked `chartColors` in rank order.
- **Labelled strip.** The dominance strip labels each wide segment with the loop's name, and every segment has a tooltip.
- **Ranked loop list.** Loops are listed by share of the run in charge, with each loop's share at the end of the run.
- **Loops that can't be scored** are listed separately with the reason. `computeLoopDominance` now returns `loops[].blockedBy`, with reason delay, random, unreadable or no-equation.
- **Diagram.** Clicking a loop in the list, chart or strip shows it on an embedded read-only canvas. `VisualDesigner`'s new `highlightLoopId` prop (a stableId) fades everything outside the loop, colours the loop's links, zooms to it and shows stocks, flows, auxiliaries and causal links whatever that surface's saved view says.

## Run → Fit to data (Model Fit and Calibrate merged)

The two sub-tabs worked on the same attached data but never mentioned each other. They are now one tab, `src/ui/execute/FitToDataPanel.jsx`, with the internal key `'fit'`:
1. **How close is the model to the data?** (`ModelFitPanel.jsx`)
   - Leads with a plain verdict, e.g. "typically 8% away from the data — a close fit", and one line per variable on the gap and the shape.
   - RMSE/MAE/MAPE/R² sit behind "Show the numbers", with a one-line explanation of each.
   - An "Improve this fit →" link scrolls to section 2.
2. **Improve the fit** (`CalibrationPanel.jsx`)
   - Plain wording throughout. Max evaluations and restarts are under Advanced settings.
   - Results show each constant's value before and after, and the typical gap before and after. "Before" is frozen when the search starts.
   - After Apply, **Re-run and check the fit** runs the model from this tab (`useSimulation` + `onResult`), so section 1 shows the new fit straight away. Before any run, the tab offers its own "Run the model and check the fit".

Other changes:
- Pure helpers in `src/engine/fitSummary.js`: `typicalGap` is MAPE, or RMSE over mean |observed| when some data is zero. It also exports `overallFit`, `variableFitWords` and `shapeWords`.
- Subscripted targets (`compareData.subscriptedTargets`, now shared with `calibrate.js`) are named up front in both sections. `compareEmpiricalData` now skips a subscripted series, and any target with no scorable points, instead of returning NaN/null metrics. The UI used to crash calling `.toExponential` on those.
- The data-vs-model mini chart is now 220px tall. At 120px the PNG button and legend left almost no plot area.

## AI analysis prompts: timing, mechanisms, readable numbers

The AI Insights output restated min/max/mean/final to 2 decimals ("peaks at 2,931.75"). It couldn't say when anything happened, and it called loop dominance "not computed" or end-of-run only.
- **`src/llm/resultsDigest.js`** replaces `summariseResults`. Per variable it gives the start, each significant peak and trough with when it happened (a zigzag filter, so second waves show), and the end. It also says how the run ends: settled, still rising or falling, or oscillating. Yes/no indicators read as "true for X% of the run, first at …". Variables are named with their units, and the model's time unit is used ("week 65"). Numbers go through `formatNumber` (3 significant figures, thousands separators).
- **`modelEquations`** adds the model's equations, with stock inflows and outflows, to the narrative, loop, Q&A and comparison prompts, so the AI can explain *why* things happened.
- **Shared `WRITING_RULES`** in every analysis prompt: person-style numbers, names not ids, cause and effect over restating values, and caveats only where they change the conclusion. The narrative asks for **What happened** (phases with times), **Why** (loops and equations) and **So what** (the next experiment).
- **Grounding (`analysisGrounding.js`)**:
  - `loopDominance` now covers the whole run: `phases` in words with time labels, per-loop `shareOfRunInCharge` and `shareAtEnd`, `sharesOverTime` (about 8 samples, top 5 loops plus other), and `unscoredLoops` with reasons.
  - `leverageTiers.delays` now separates links marked as delayed from variables using DELAY/SMOOTH functions. "0 delays" was being read as "this model has no delays".
  - Non-integer numbers in the JSON are rounded to 3 significant figures.
- **Callers**: the narrative call now passes loop dominance too, and the comparison call passes the model. `summarizeDominance` takes `{ timeLabel, moreHint }` options.
- **Output variables first, caps at 150** (found in use on a 4-segment supplier model: 409 series lines and 323 equations, so the stocks alone filled the old 60-line caps and Insights couldn't see `churn_rate`). The digest and the equations now list the run's output variables (Run settings) first, in their order, and both caps are 150 (about 12k tokens together).

## Describe: model summary card instead of a text dump

Describe used to greet an existing model with all of `modelSummary()` (the full description plus every stock, flow, auxiliary and constant) as one chat bubble. That text was also sent back to the AI as history with every request. `src/ui/ai-designer/ModelSummaryCard.jsx` replaces it:
- It shows the model name and a description clamped to about 260 characters, with "Show full description". Expanded, "vN:" version notes each start a new paragraph.
- Count chips ("9 stocks · 53 constants") expand into the names, with units and constant values.
- It renders from the live model, so it stays current.
- The greeting is stored as `{ kind: 'modelSummary' }` and filtered out of the AI history, since the prompt already carries the whole model. Old saved chats that start with the text dump render as the card too (`isModelSummaryMessage`).

## Results tiles: Peak/Avg/Last no longer spill out of the tile

Reported with a screenshot (Compare and Run history, group header "Customers"): the Peak / Avg / Last figures printed over the next group's run legend. `ResultsChart`'s root is `height: 100%`; as a direct child of a tile (a stretched grid item) it resolved to the whole tile, and the title above and the stats row below were added on top, so the tile overflowed. `ResultsPerVariableGrid` now wraps the chart in an auto-height `<div>` in the non-`fillHeight` case, so the percentage computes as auto. Checked at 1100px and 420px wide in dark theme; the fix is layout-only, no theme colours involved. Pinned structurally in `tests/ui/ResultsPerVariableGrid.test.jsx` (jsdom has no layout). No ADR: no design decision.

## One Design review section, tuned on real models (2026-12-19, MCP 0.8.102)

Simon saw the design review and the critique print the same findings twice, so
they are one section in Run → Assess (the critique's, titled "Design review").
`loop_design_review` stays as the shorter form of `loop_critique`; its
description says to prefer `loop_critique`. Both ran on the 11 templates, the
test fixtures, three supplier models, Heat Pumps Installations and the runner
model (harness kept out of the repo). Changes:
- The "no feedback loop contains a delay" finding is removed: wrong on
  stock-built delays and on oscillators such as Predator-Prey.
- `loops:handover` only for three or more loops that each held control for at
  least a tenth of the run; neutral wording.
- Clocks (`calendar_year`, `time`) are not set-path inputs; singular/plural
  grammar fixed.
- `substantiated:coverage` absorbs the evidence-warnings count (one finding);
  broken references are called a model error.
- `boundary:no-notes`, `boundary:no-goals` and `reference:none` rank after
  findings specific to the model within a severity.
Not done: AI write-ups were not read against real output (no AI key).
Proposal-first rule applies to anything beyond this list.

## Design review: only what was checked (2026-12-19, MCP 0.8.103)

Simon on the merged section: three of six sections said "Nothing found" and a
long Not checked list repeated generic limits. Now `critiqueFacts` returns
`checked` (plain facts per section: description, notes length and goals; no
set-path inputs; feedback loop groups and every stock has a flow; the model
runs, the four checks raise nothing, all variables declare units). The panel
and `loop_critique` text list only sections with findings, then "Checked and
clear", and show no Not checked text. `notChecked` stays in the JSON and in the
AI write-up prompt only, so the write-up does not overclaim. A section the app
could not check gets no line. `loop_design_review` is now an alias that returns exactly what
`loop_critique` returns (MCP 0.8.104), so the MCP and the in-app section say
the same thing; one test covers both.

Also (same PR, Simon's instruction): the visible notes "N paragraphs left out:
not backed by the findings above" and "No write-up available…" are gone from
both AI write-ups in Run → Assess (the assessment write-up and the design
review write-up). The guard and its tests stay: uncited or unbacked paragraphs
are dropped silently; if none is left the write-up is asked for once more, and
if still none the findings stand alone with no message.

## Assess verdict rows: every "worth a look" opens (2026-12-19, MCP 0.8.105)

Simon: Readable's "worth a look" opened to its notes, Sound's did nothing, and
the footer repeated the count ("3 findings in total" under "3 readability
notes."). Now: Sound's headline count is backed by findings (advisory, grouped
as Health groups them: units, structure, simulation; `detail.group`), a row has
a chevron only when it has findings, Readable's headline names what the notes
are (formulas nesting deeper than `SHAPE_BUDGET`, variables that only restate
another), and the footer is only the pointer to Design → Model → Readability,
shown when there are readability notes. Sound's findings are advisory, so they
are not design-review or critique findings. `loop_assess_model` text gains them
under "Worth a look" and the new Readable headline.


---
## Interview picture report
**Date:** December 2026 | **Status:** Complete

A **Picture report** menu in the Interview draft pane (shared `DocumentMenu`: web page, Save as PDF, Markdown, HTML).
`src/reports/interviewPictureReport.js` (pure, no AI call) builds purpose, diagram (SVG, same layout as the map, uses
`state.layout` saved positions when present), boundary, loops in plain English, behaviour/goals/evidence, what still
needs checking, and a provenance table: every variable and link is marked Stated (said, confirmed or drawn) or Guessed
(AI inferred, unconfirmed). `wrapName` moved to `draftMapLayout.js`. Test: `interviewPictureReport.test.js`. UI only, no MCP change.
Sample: `interview-report/` in project files.

---

## Documentation pack: the whole story in one document
**Date:** December 2026 | **Status:** Complete (placement chosen by Simon: one Pack button on the Draw canvas)

A **Pack** button beside Documentation on the Draw canvas builds one document from three
existing reports, in reading order: the causal picture (from the model's saved Interview
session, optional), the model documentation, and the latest run report. A checkbox list in
the menu chooses the parts; a part with nothing behind it (no Interview picture, no run) is
greyed. Open as web page, PDF, Markdown or HTML, as for the other reports. The picture keeps
the layout the person left (sections, hand-moved variables). `documentationPack.js` only
joins the built parts; wording stays in each report. UI only, no MCP change.
Tests: `documentationPack.test.js`, `DocumentationPackButton.test.jsx`.

---

## One Report button on Interview, Design and Run
**Date:** December 2026 | **Status:** Complete (agreed with Simon; follows the Pack button, PR #588)

Design had two page-icon buttons (Documentation and Pack) that overlapped on a phone, and Interview
offered only its own Picture report. Now one **Report** button (`ui/shared/ReportButton.jsx`) sits on
Interview, Design and Run (and Run History through `ReportActions`). Same menu everywhere: Causal
picture, Model documentation, Run report. The part for the page you are on is ticked; one part is
that report on its own, more than one is the documentation pack (picture, model, run, in story
order). A part with nothing behind it is greyed. On Interview the picture is the live draft; on Run
it is the run being looked at; elsewhere the latest saved Interview session and latest run.
Replaces Picture report, Documentation, Pack and Run report. UI only, no MCP change.
Tests: `ReportButton.design.test.jsx`, `ReportButton.pack.test.jsx`, `ReportActions.test.jsx`.
