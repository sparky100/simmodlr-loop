# Native Loop JSON interchange

Loop JSON is the full model exchange format. Optional content stays optional:
models do **not** need Overview notes, scenarios, goals, tests or reference modes.
When supplied, these fields must travel with the model. This is a description of
the existing extensible format, not a new strict JSON Schema or import gate.

The generated [prompt pack](../PROMPT_PACK.md) and MCP `loop_get_format` share
their schema and equation rules from `src/llm/prompts.js`, including the optional
content contract in `src/engine/modelInterchange.js`. Regenerate the committed
pack with `npm run prompt-pack`. MCP downloads must also be rebuilt when that
guidance changes.

## Field inventory

| Content | Fields and references | Exchange rule |
| --- | --- | --- |
| Identity and explanation | `name`, `description`, optional Markdown `notes`, `tags` | Notes appear on Overview; preserve Markdown and line breaks. |
| Stocks | `id`, `name`, `units`, `initialEquation`, `nonNegative`, `description` | Initial equations use names; scenario starting-value overrides use IDs. |
| Flows | `id`, `name`, `units`, `equation`, `description`, `sourceStockId`, `destStockId`, `biflow` | Endpoints use stock IDs or null for clouds. |
| Auxiliaries | `id`, `name`, `units`, `equation`, `description` | Equation references use names. |
| Constants | `id`, `name`, `units`, `value`, `description`, `min`, `max`, `isBoolean`, `displayAsPercent`, `elementBounds`, `elementDescriptions` | `value` is numeric or an element-keyed numeric map. Display flags do not change its mathematical value. |
| Subscripts | `subscriptRanges` with `id`, `name`, `description`, `elements`; variables' `subscripts`, `exceptEquations` | Dimension references use range IDs; multidimensional stored keys join element names with `\|` in declared order. |
| Tables | `tableFunctions`: `id`, `name`, `inputVariableId`, `outputUnits`, `description`, `interpolation`, `extrapolation`, `xyData`, `subscripts`, `exceptTables` | Points are `{x,y}`; preserve per-element tables. LOOKUP uses table names; auto-input references use IDs. |
| Dependencies | `causalLinks`: `id`, `fromId`, `toId`, `polarity` | Endpoints use IDs. Import can backfill equation dependencies. |
| Named mechanisms | `loopNames`; authoring-only `loopNameChanges` | Saved names use verified stable loop IDs. Proposals are checked and consumed into `loopNames`; run-local R1/B2 labels are not stable IDs. |
| Sub-models | `subModels`: `id`, `name`, `description`, `color`, `headlineVariableId`, `interface`, isolation-test metadata; member variables' `subModelId`, `port` | Keep interface and test metadata. Headline/member references use IDs. |
| Run configuration | `experimentDefaults`: `startTime`, `stopTime`, `dt`, `savePer`, `integrationMethod`, `timeUnit`, `startDate`, `warmupPeriod`, `seed`, `stochasticTerms`, `outputVariables`, `hiddenSliderParams` | Preserve settings and output IDs. No scenario automatically changes DT. |
| Output presentation | `outputGroups`: `id`, `name`, `variableIds`; `layoutHints.subModelOrder` | Keep section/lane ordering. Sections arrange outputs; they do not define calculations. |
| Scenarios | optional `scenarios`: `name`, `description`, `overrides` | File overrides use constant/stock IDs; one element uses `id::East` or `id::East\|Widget`. Numeric values only. Names and nonempty overrides are required **within a supplied scenario**. |
| Goals | optional `goals`: `id`, `label`, `variableId`, `element`, `metric`, `operator`, `target` | Evaluated conditions, not constraints that alter the equations. See shared guidance for metric/operator enums. |
| Tests | optional `tests`: recorded, balance and stock-balance specifications; optional `subModelId`, `drivers` | Keep expected values, tolerance modes, scope and drivers. Test success is not real-world evidence. |
| Reference behaviour | optional `referenceModes`: `id`, `variableId`, `description`, `trendSketch`, `sketchData`, `evidenceId` | Points are `{time,value}` in model time; preserve supplied observations. |
| Evidence | `evidence`: `id`, `name`, `type`, `description`, `source`, `strength`, `dateCaptured`, optional `lastVerified`, `dataPoints`, units metadata | A real external source or attributable expert judgment is required for an evidence claim; never invent observations or citations. |
| Assumptions | `assumptions`: `id`, `name`, `text`, `contested`, `confidence` | Record unsupported inputs and important structural premises, explaining basis and uncertainty. Give each a short, readable `name` (not an internal id). A chat guess list is not a saved assumption register. |
| Backing links | `backingLinks`: `id`, `recordType`, `recordId`, `targetType`, `targetId`, optional `element`, `aggregate`; `backingLinkSettings` | Supported targets: stock, flow, variable, causal_link, reference_mode, feedback_loop. Link records to actual IDs; feedback loops use stable IDs. |
| Questions | `openQuestions` | Preserve supplied questions and their metadata. |
| AI provenance | optional `provenance`: `{ elements: { [id]: { feature, basis, review } }, causalLinks: { [id]: { feature, basis, review } } }` | Id-keyed; absence means no AI provenance recorded. `feature` is `describe`/`interview`/`mcp`/`external-ai`; `basis` is `stated`/`inferred`/`unknown`; `review` is `accepted`/`unreviewed`/`verified`. Top-level, so it is preserved by older tools and excluded from the published simulator payload's fixed key list. |
| Canvas | `annotations` (`id`, `text`, `color`); `graph` including `nodes`, `structureNodes`, `edges`, `ghosts`, `pinnedIds`, `structurePinnedIds` and saved settings | Preserve both diagram layouts, pins, aliases and compatible graph extensions. Missing layouts may be filled on import. |
| Compatible extensions | Other JSON properties on the model and its records | Preserve through exchange; do not whitelist only the equation arrays. Older tools can preserve content without understanding it. |
| Transport metadata | `loopFormat`, `sourceModelId` | File-only compatibility/update routing; removed when creating a new model. |
| Database metadata | Row IDs, ownership, visibility, locks, versions, timestamps | Not portable model identity; excluded from app export. Scenario rows get new IDs on import. |

## Round-trip contract

`Export JSON → MCP read/edit/save → Import JSON → Export JSON` must preserve
the meaning and content of a valid native model, including optional fields and
compatible extensions. It need not produce byte-identical JSON: normalization
can add empty collections, migrate legacy `sectors` to `subModels`, backfill
causal dependencies, validate naming proposals and fill missing layout positions.
Existing complete layouts are retained. Format stamps and database identity can
change. Scenario names are trimmed; missing descriptions normalize to `""`.

Scenarios live in `sd_scenarios`, separately from `model_json`. App import splits
the file collection into scenario rows; export reassembles it. A failed scenario
fetch now stops export with a visible retry message instead of silently creating
a file without those scenarios. The existing import normalizer drops invalid
scenarios/invalid override values; this is not a lossless repair format for
malformed input. MCP saving rejects invalid scenarios. Import creates the model
and scenario rows with separate database calls, so transactional rollback on a
database failure is not guaranteed by this format contract.

XMILE carries the supported simulation structure, but is not a full-fidelity
format for Loop's notes, scenarios, evidence, tests and presentation metadata.
Use JSON for those round trips. Downloads and compressed import links use the
same native content; neither should reconstruct the model from an equation-only
whitelist.

## Authoring policy

Overview notes and scenarios are useful when they explain a model or comparison;
their absence is not a validation error. Evidence and assumptions explain **why**
a value or relationship is justified or provisional. They should not duplicate
the description of **what** an element is. Where evidence is absent, save a
linked assumption explaining the choice and uncertainty. Genuine evidence should
identify a dataset, publication or attributable expert judgment, with a URL and
date when available.

The in-app Describe workflow remains a separate reviewed editing workflow: it
preserves curated backing records and offers to save guesses as assumptions.
The external prompt pack and MCP can author the native registers directly.
They must not mistake missing sources for a reason to block a provisional model.

Element names are the human-readable identifiers modellers see on the canvas,
in the Inspector, in equations and in documentation. For a new model use short
sentence-case names with ordinary words separated by single spaces (for example
`Injury status`, `Base loss fraction`, `Population`, `Birth rate`), never
snake_case, camelCase, underscores or type prefixes. A name with spaces is
written in double quotes in equations exactly as defined (`"Base loss fraction"`).
`id` is an internal key and may remain slug-like. Existing models keep their
names verbatim; a new element added to an existing model matches that model's
prevailing style so the model stays consistent.

## Validation

`tests/mcp/modelInterchange.roundtrip.test.js` exercises app preparation and
export, actual MCP file saving, JSON serialization, and app reimport/export with
optional content and extensions. Existing scenario, loop-name, import-link,
subscript, model-format and export UI suites cover specialized paths. These
checks do not claim a live Supabase transaction or arbitrary third-party XMILE
round-trip guarantee.
