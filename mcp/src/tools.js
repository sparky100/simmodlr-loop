// The Loop MCP server's tools, as plain functions (no MCP SDK here), so the
// repo's own test suite can exercise them directly. server.js wires them to
// MCP. Everything runs on the user's computer: models are JSON files in one
// folder, in the same format Loop exports and imports.
//
// Every answer comes from Loop's own code — the engine, validator, prompt
// pack, results digest, loop dominance, fit summary and calibration — so the
// numbers here match the app.

import { readdir, readFile, writeFile, stat, mkdir, copyFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { consumeLoopNameChanges } from '../../src/engine/loopPaths.js';
import { buildModel } from '../../src/engine/index.js';
import { buildOutputSections, hasAuthoredSections } from '../../src/engine/outputGroups.js';
import { buildStatement } from '../../src/engine/statementTable.js';
import { validateModel } from '../../src/engine/validator.js';
import { parseEquation, getHardCodedNumbers } from '../../src/engine/equations.js';
import { buildPromptPackText } from '../../src/llm/prompts.js';
import { promptExampleModel } from '../../src/data/promptExampleModel.js';
import { assessModel } from '../../src/engine/assessModel.js';
import { critiqueFacts, critiqueDominance } from '../../src/engine/modelCritique.js';
import { conclusionFlipCandidates } from '../../src/engine/conclusionFlip.js';
import { studyModelConvergence, stockComparison, DT_STUDY_BUDGET } from '../../src/engine/studyModelConvergence.js';
import { CONVERGENCE_REASON_TEXT, halvingDifferences, formatPercentChange } from '../../src/engine/convergenceStudy.js';
import { digestResults, formatNumber, timeLabel } from '../../src/llm/resultsDigest.js';
import { buildAnalysisGrounding } from '../../src/llm/analysisGrounding.js';
import { computeLoopDominance } from '../../src/engine/loopDominance.js';
import { runFullLoopAnalysis } from '../../src/engine/fullLoopAnalysis.js';
import { analyseApproach } from '../../src/engine/approachAnalysis.js';
import { explainVariable, explainSubModel } from '../../src/engine/modelExplanation.js';
import { compareEmpiricalData, gatherTargets, subscriptedTargets } from '../../src/engine/compareData.js';
import { overallFit, variableFitWords, typicalGap, formatGap, gapVerdict } from '../../src/engine/fitSummary.js';
import { calibrateModel, defaultSearchBounds, listFittableParameters } from '../../src/engine/calibrate.js';
import { applyOverrides, listOverridableVariables } from '../../src/engine/applyOverrides.js';
import { seriesByElement } from '../../src/engine/elementSeries.js';
import { elementVariableName } from '../../src/engine/subscriptUtils.js';
import { shapeOf } from '../../src/engine/runShape.js';
import { evaluateGoals } from '../../src/engine/goalsEvaluation.js';
import { checkModelTests, testSummary, toleranceOf, testVariableName, TEST_REASON_LABEL } from '../../src/engine/modelTests.js';
import { isInterfaceDeclared } from '../../src/engine/subModelInterface.js';
import { runSubModelTests, subModelTestStatus, scopedTests } from '../../src/engine/subModelTests.js';
import { referenceModels } from '../../src/data/referenceModels.js';
import { applyEdits, EditError, whatWouldBeLost } from './edit.js';
import { MODEL_FORMAT_VERSION, FORMAT_FIELD, fileFormatVersion, isNewerFormat } from '../../src/engine/modelFormat.js';
import { SOURCE_MODEL_FIELD } from '../../src/db/scenarioTransfer.js';
import { buildImportLink } from '../../src/shared/importLink.js';
import { withChangeProvenance } from '../../src/engine/provenance.js';

export const VERSION = '0.8.129';
const MAX_FILE_BYTES = 5 * 1024 * 1024;
export const MAX_STEPS = 200_000;
const CALIBRATION_BUDGET_MS = 90_000;
export const MAX_SCENARIOS = 8;
export const MAX_SWEEP_RUNS = 49;
// Total simulation steps one compare or sensitivity call may take (runs ×
// steps per run), so a big sweep can't hang the assistant.
const MAX_TOTAL_STEPS = 2_000_000;

export class ToolError extends Error {}

// Notes to pass to the assistant alongside a tool's answer (server.js adds
// them as their own text block, so a JSON answer still parses). Collected
// while a tool runs; server.js takes them after each call.
const pendingNotices = [];
export function takeNotices() { return pendingNotices.splice(0); }

// A model saved by a newer Loop than this server can use something the
// server does not know — a new function, chiefly — and would otherwise be
// reported as invalid. Say what is really going on.
export function noteNewerFormat(model) {
  if (!isNewerFormat(model)) return model;
  const note = `This model was saved by a newer version of Loop (file format ${fileFormatVersion(model)}; this server reads up to ${MODEL_FORMAT_VERSION}). Anything reported as unknown or invalid (a function, say) may simply be newer than this server. Tell the person to update it: open Loop → Model Library → Connect AI app and download it again.`;
  if (!pendingNotices.includes(note)) pendingNotices.push(note);
  return model;
}

const fmt = formatNumber;

// JSON goes out as a text content block: every MCP client can read one, and
// an assistant parses it with JSON.parse. This keeps the protocol contract
// in server.js unchanged (handler() wraps whatever a tool returns in text).
export function asJson(data) {
  return JSON.stringify(data, null, 2);
}

// The answer for a model that can't run: in JSON mode the validation lists
// travel as data (so the assistant can show or fix them), not as prose.
export function notRun(args, model, validation) {
  if (args.format === 'json') {
    return asJson({
      ok: false,
      model: { name: model.name || 'model' },
      validation: { errors: validation.errors, warnings: validation.warnings },
    });
  }
  return `Not run — fix these first.\n${validation.text}`;
}

// ── Models and files ───────────────────────────────────────────────────────

const ARRAY_FIELDS = [
  'stocks', 'flows', 'auxiliaries', 'constants', 'tableFunctions', 'causalLinks', 'goals',
  'subscriptRanges', 'subModels', 'referenceModes', 'evidence', 'assumptions', 'backingLinks',
  'tests',
];

// Accepts a Loop model object (or a { model_json } envelope), or either as a
// JSON string (some assistants send arguments stringified). Missing list
// fields become [] so the validator and engine never meet undefined.
export function normaliseModelInput(input) {
  let payload = input;
  if (typeof payload === 'string') {
    try { payload = JSON.parse(payload); }
    catch (e) { throw new ToolError(`The model isn't valid JSON: ${e.message}`); }
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new ToolError('The model must be a Loop model JSON object.');
  }
  const source = payload.model_json && typeof payload.model_json === 'object'
    ? { name: payload.name, description: payload.description, ...payload.model_json }
    : payload;
  // Database-only fields — never part of a portable model (Loop's own
  // Export JSON drops them too).
  const { id: _id, is_public: _p, is_locked: _l, user_id: _u, row_version: _r, ...model } = source;
  for (const f of ARRAY_FIELDS) if (!Array.isArray(model[f])) model[f] = [];
  if (!model.experimentDefaults || typeof model.experimentDefaults !== 'object') model.experimentDefaults = {};
  try { return consumeLoopNameChanges(model); }
  catch (error) { throw new ToolError(`Invalid loop naming proposal: ${error.message}`); }
}

export function resolveInFolder(folder, file) {
  if (!file || typeof file !== 'string') throw new ToolError('Give the file name of a model in your Loop models folder.');
  const base = path.resolve(folder);
  const full = path.resolve(base, file.endsWith('.json') ? file : `${file}.json`);
  if (full !== base && !full.startsWith(base + path.sep)) {
    throw new ToolError('Only files inside your Loop models folder can be used.');
  }
  return full;
}

async function readModelFile(folder, file) {
  const full = resolveInFolder(folder, file);
  let info;
  try { info = await stat(full); } catch { throw new ToolError(`There's no model called "${file}" in ${folder}. Use loop_list_models to see what's there.`); }
  if (info.size > MAX_FILE_BYTES) throw new ToolError(`"${file}" is larger than 5 MB, too big to load here.`);
  return noteNewerFormat(normaliseModelInput(await readFile(full, 'utf8')));
}

// A model given inline or by file name — every tool that takes a model
// accepts either.
export async function modelFrom(args, folder) {
  if (args.model != null) return noteNewerFormat(normaliseModelInput(args.model));
  if (args.file) return readModelFile(folder, args.file);
  throw new ToolError('Pass either `model` (the model JSON) or `file` (a model in your Loop models folder).');
}

export async function listModels(folder) {
  await mkdir(folder, { recursive: true });
  const entries = (await readdir(folder)).filter(f => f.toLowerCase().endsWith('.json')).sort();
  if (entries.length === 0) return `No models yet in ${folder}. Models saved with loop_save_model, or exported from Loop (Access & Sharing → Export JSON) into this folder, will appear here.`;
  const rows = [];
  for (const file of entries) {
    const info = await stat(path.join(folder, file));
    let name = '';
    if (info.size <= MAX_FILE_BYTES) {
      try { name = normaliseModelInput(await readFile(path.join(folder, file), 'utf8')).name || ''; } catch { name = '(not a readable Loop model)'; }
    }
    rows.push(`- ${file}${name ? ` — "${name}"` : ''} (modified ${info.mtime.toISOString().slice(0, 16).replace('T', ' ')})`);
  }
  return `Models in ${folder}:\n${rows.join('\n')}`;
}

export async function readModel(folder, file) {
  const model = await readModelFile(folder, file);
  const counts = ['stocks', 'flows', 'auxiliaries', 'constants', 'tableFunctions', 'goals', 'evidence']
    .map(k => `${model[k].length} ${k}`).join(', ');
  const { graph: _g, ...body } = model;
  const origin = model[SOURCE_MODEL_FIELD] ? ['Exported from a model in Loop: loop_open_in_app can update that model.'] : [];
  return [`"${model.name || file}"`, counts, ...origin, ...savedScenarioLines(model), '', JSON.stringify(body, null, 2)].join('\n');
}

// ── The model format ───────────────────────────────────────────────────────

// The prompt pack's schema, equation grammar and rules — the same text Loop's
// own AI Designer uses — without its copy-and-paste instructions and the
// chat response format, which don't apply when building through tools.
export function formatGuide(example = 'basic') {
  const pack = buildPromptPackText();
  const start = pack.indexOf('Required schema:');
  const end = pack.indexOf('RESPONSE FORMAT:');
  const rules = start >= 0 && end > start ? pack.slice(start, end).trim() : pack;
  const parts = [
    'Loop model format. Build the model as one JSON object following the schema and rules below, then check it with loop_validate_model and loop_run_model before saving. Ids are referenced across the model (flows\' sourceStockId/destStockId, causalLinks, backingLinks); equations refer to variables by NAME.',
    '',
    rules,
    '',
    'NAMED MECHANISMS: use loop_edit_model with { op: "name_loop", path: ["inventory", "shipping"], name: "Inventory depletion" } when that ordered path closes. Or supply a verified stableId from analysis (never R1/B2). Use name: null to remove one name. Curate meaningful mechanisms, not every structural cycle; unrelated names and model structure are preserved. New JSON drafts can submit loopNameChanges; these are validated and converted into the saved loopNames map.',
    '',
    'ATTACHING DATA (so loop_check_fit and loop_calibrate can use it): add an "evidence" record with type "data" and "dataPoints": [{ "time": <model time>, "value": <observed value> }, …], and a "backingLinks" entry { "recordType": "evidence", "recordId": <evidence id>, "targetType": "stock" | "flow" | "variable", "targetId": <variable id> } pointing at the variable the data measures.',
    '',
    'DRIVING THE MODEL FROM DATA: give a data evidence record a "seriesName" (letters, digits, underscores), a "unit" and, optionally, "between": "step" (hold each value until the next point; the default joins points with a line), then an equation can read it at the current time with DATA(seriesName). DATA(seriesName, formula) uses the formula where the data does not reach, so history can drive the model up to today and its own feedback structure take over; with no formula the nearest value is held and Model Health warns. Data is an input from outside the model: it adds no causal link and no loop, and nothing is fetched during a run. A variable that reads a series is backed by its record automatically. Use "asOf" and "expectedUpdate" so Loop can say when the data is due an update.',
    '',
    'SUB-MODEL PORTS (optional): a sub-model with "interface": "declared" names what crosses its boundary. A variable\'s "port" is "in" (an input-port auxiliary inside it, named "<sub-model> <variable>", whose equation reads the outside variable), "out" (a member outside variables may read) or "flow" (a member flow or stock that crosses the boundary). Don\'t write these by hand: use loop_edit_model\'s declare_interface op, which adds the input ports, rewrites the inside equations to read them, and leaves the run unchanged. loop_validate_model then warns about any crossing that skips a port.',
    '',
    'MCP SCENARIO CONVENIENCE: the file schema above uses variable IDs. loop_save_model additionally accepts names in scenario overrides and resolves them to IDs before writing the file. loop_compare_scenarios can run saved scenarios (saved: "all"). To try values without saving them, use set on loop_run_model instead.',
    '',
    'OUTPUT SECTIONS (optional): "outputGroups": [{ "id", "name", "variableIds": [ids] }]. Which variables are outputs is the experimentDefaults.outputVariables list; sections only arrange those outputs, as a named, ordered layout for the Data table, the CSV and the run report. Without sections the layout follows the sub-models, which is usually enough. Add sections only when the reading order should differ from the sub-models, e.g. for a financial model "Profit & loss", "Cash & funding", "Customers". Each variableId is a stock, flow or auxiliary id, and a variable belongs to one section. loop_edit_model can set them afterwards with set_output_sections, which also ticks any variable it names as an output.',
  ];
  const exampleModel = example === 'with-data'
    ? referenceModels.find(m => m.id === 'ref-fit-to-data-walkthrough')
    : example === 'none' ? null : promptExampleModel;
  if (exampleModel) {
    const { id: _i, graph: _g, ...ex } = exampleModel;
    // An example that carries its own sections keeps them; one that does not
    // gets them derived, so a model built from the guide starts with a
    // readable Results table rather than one flat "Outputs" wall.
    const outputIds = ex.experimentDefaults?.outputVariables || [];
    const split = Math.ceil(outputIds.length / 2);
    const withSections = outputIds.length > 1 && (ex.outputGroups || []).length === 0
      ? {
        ...ex,
        outputGroups: [
          { id: 'grp_stocks', name: 'Adoption', variableIds: outputIds.slice(0, split) },
          { id: 'grp_flows', name: 'Flows', variableIds: outputIds.slice(split) },
        ].filter(section => section.variableIds.length > 0),
      }
      : ex;
    parts.push('', `EXAMPLE — a complete, valid model ("${ex.name}"):`, JSON.stringify(withSections, null, 2));
  }
  return parts.join('\n');
}

// ── Validation ─────────────────────────────────────────────────────────────

export function validationReport(model) {
  const { errors, warnings } = validateModel(model);
  const head = errors.length
    ? `${errors.length} error${errors.length === 1 ? '' : 's'} — Loop won't run this model until they're fixed.`
    : `No errors.${warnings.length ? '' : ' No warnings.'}`;
  const parts = [head];
  if (errors.length) parts.push('Errors:', ...errors.map(e => `- ${e}`));
  if (warnings.length) parts.push(`Warnings (${warnings.length}) — worth checking, but the model will run:`, ...warnings.slice(0, 30).map(w => `- ${w}`));
  if (warnings.length > 30) parts.push(`…and ${warnings.length - 30} more warnings`);
  return { errors, warnings, text: parts.join('\n') };
}

// Loop's build rule: no meaningful number hard-coded in an equation (see
// the prompt pack's CRITICAL RULES). An equation that is only a number is
// the variable's own value, so it is left alone; so are 0 and 1.
const EQUATION_FIELDS = [['stocks', 'Stock', 'initialEquation'], ['flows', 'Flow', 'equation'], ['auxiliaries', 'Auxiliary', 'equation']];
export function hardCodedNumbers(model) {
  const found = [];
  const names = new Set(['TIME']);
  for (const key of ['stocks', 'flows', 'auxiliaries', 'constants', 'tableFunctions']) {
    for (const v of model?.[key] || []) if (v?.name) names.add(v.name);
  }
  for (const [key, label, field] of EQUATION_FIELDS) {
    for (const v of model?.[key] || []) {
      const equations = [[null, v[field]], ...Object.entries(v.exceptEquations || {})];
      for (const [element, text] of equations) {
        if (text == null || String(text).trim() === '') continue;
        const parsed = parseEquation(String(text), names);
        if (!parsed.ok) continue;
        const { ast } = parsed;
        if (ast.type === 'Num' || (ast.type === 'Unary' && ast.operand?.type === 'Num')) continue;
        const numbers = getHardCodedNumbers(ast);
        if (numbers.length) found.push({ label, name: v.name, element, equation: String(text), numbers });
      }
    }
  }
  return found;
}

export async function validate(args, folder) {
  const model = await modelFrom(args, folder);
  const { text } = validationReport(model);
  const found = hardCodedNumbers(model);
  if (!found.length) return text;
  const lines = [
    `Hard-coded numbers (${found.length}) — make each meaningful value a named constant (with units) and reference it, so it can be seen, documented and changed; only trivial numbers such as 0 and 1 belong in an equation:`,
    ...found.slice(0, 30).map(f => `- ${f.label} '${f.name}'${f.element ? ` [${f.element}]` : ''}: ${[...new Set(f.numbers)].join(', ')} in "${f.equation}"`),
  ];
  if (found.length > 30) lines.push(`…and ${found.length - 30} more`);
  return [text, ...lines].join('\n');
}

// ── Running ────────────────────────────────────────────────────────────────

function num(v, fallback) {
  const n = Number(v);
  return v != null && v !== '' && Number.isFinite(n) ? n : fallback;
}

// The settings a run uses: the call's overrides, else the model's own
// experiment defaults (which the engine falls back to anyway).
export function runConfig(model, args = {}) {
  const ed = model.experimentDefaults || {};
  const config = {};
  // An unreadable value is an error, not a silent fall-back to the model's own
  // setting (the answer would then describe a different run from the one asked for).
  for (const key of ['stopTime', 'dt']) {
    if (args[key] == null) continue;
    const n = num(args[key], undefined);
    if (n === undefined) throw new ToolError(`${key} must be a number (got ${JSON.stringify(args[key])}).`);
    config[key] = n;
  }
  const start = num(config.startTime ?? ed.startTime, 0);
  const stop = num(config.stopTime ?? ed.stopTime, 100);
  const dt = num(config.dt ?? ed.dt, 0.25);
  if (!(dt > 0)) throw new ToolError('The time step (dt) must be greater than 0.');
  const steps = (stop - start) / dt;
  if (steps > MAX_STEPS) throw new ToolError(`That run is ${Math.round(steps).toLocaleString('en-US')} steps (from ${start} to ${stop} with dt ${dt}) — over the ${MAX_STEPS.toLocaleString('en-US')}-step limit here. Use a larger dt or a shorter run.`);
  return config;
}

// Runs the model once; a model that blows up (division by zero, NaN) is a
// readable tool error, not a crash.
export function runOnce(model, config = {}) {
  try {
    return buildModel(model, config).run();
  } catch (e) {
    throw new ToolError(`The model didn't run: ${e?.message || e}`);
  }
}

// ── Changing parameters ────────────────────────────────────────────────────

// What can be changed without editing the model: constants and stocks'
// starting values (the same set the Scenarios panel offers). Looked up by
// name, or by id as saved scenarios store them.
export function findSettable(model, key) {
  const vars = listOverridableVariables(model);
  const k = String(key).trim();
  const hit = vars.find(v => v.id === k) || vars.find(v => v.name === k)
    || vars.find(v => v.name.toLowerCase() === k.toLowerCase());
  if (hit) return hit;
  const names = vars.map(v => v.name);
  throw new ToolError(`"${k}" isn't a constant or a stock in this model, so it can't be set. You can set: ${names.slice(0, 40).join(', ')}${names.length > 40 ? ', …' : ''}.`);
}

// { name or id: number } → the engine's override map ({ id: number }) plus a
// readable list of the changes ("word_of_mouth 0.1 → 0.2").
export function resolveSet(model, set) {
  if (set == null) return { overrides: {}, changes: [] };
  if (typeof set !== 'object' || Array.isArray(set)) throw new ToolError('`set` must be an object of name → value, e.g. { "word_of_mouth": 0.2 }.');
  const overrides = {};
  const changes = [];
  for (const [key, raw] of Object.entries(set)) {
    const v = findSettable(model, key);
    const value = Number(raw);
    if (raw === null || raw === '' || !Number.isFinite(value)) throw new ToolError(`The value for "${v.name}" must be a number (got ${JSON.stringify(raw)}).`);
    overrides[v.id] = value;
    changes.push(`${v.name}${v.kind === 'stock-initial' ? ' (starting value)' : ''} ${fmt(v.value)} → ${fmt(value)}`);
  }
  return { overrides, changes };
}

function withSet(model, set) {
  const { overrides, changes } = resolveSet(model, set);
  return { model: changes.length ? applyOverrides(model, overrides).model : model, changes, overrides };
}

function changedLine(changes) {
  return changes.length ? [`With: ${changes.join(', ')} (the model file is unchanged).`] : [];
}

// The step size the run above actually used: the call's own `dt`, else the
// model's, else the engine's default. The halved-step check must halve THIS,
// or it compares the run with a different pair of step sizes (or, for a model
// that relies on the default, is skipped altogether).
export function runDt(model, config) {
  return num(config.dt ?? model.experimentDefaults?.dt, 0.25);
}

export function guardTotalSteps(model, config, runs) {
  const ed = model.experimentDefaults || {};
  const start = num(config.startTime ?? ed.startTime, 0);
  const stop = num(config.stopTime ?? ed.stopTime, 100);
  const dt = num(config.dt ?? ed.dt, 0.25);
  const total = ((stop - start) / dt) * runs;
  if (total > MAX_TOTAL_STEPS) throw new ToolError(`That is ${runs} runs of ${Math.round((stop - start) / dt).toLocaleString('en-US')} steps — more than this tool runs at once. Use fewer runs, a larger dt or a shorter run.`);
}

// ── Comparing runs ─────────────────────────────────────────────────────────

const NAMEABLE_KINDS = [['stocks', 'stock'], ['flows', 'flow'], ['auxiliaries', 'variable']];

// The variables to report: the ones asked for (by name), else every scalar
// stock (up to 6) — the quantities a modeller usually reads first.
export function pickOutputs(model, names) {
  const all = NAMEABLE_KINDS.flatMap(([k]) => (model[k] || []).map(v => ({ id: v.id, name: v.name, units: v.units })));
  if (Array.isArray(names) && names.length) {
    return names.map(n => {
      const hit = all.find(v => v.name === n || v.id === n) || all.find(v => v.name.toLowerCase() === String(n).toLowerCase());
      if (!hit) throw new ToolError(`No stock, flow or variable called "${n}". Choose from: ${all.map(v => v.name).slice(0, 40).join(', ')}.`);
      return hit;
    });
  }
  return (model.stocks || []).filter(s => !s.subscripts?.length).slice(0, 6).map(s => ({ id: s.id, name: s.name, units: s.units }));
}

// One output across several runs, split per element — the shape both the text
// answer and the JSON answer report from, so the two cannot disagree. A
// scalar output gives one entry with `element: null` (its label is then the
// plain name), so callers never branch on "is it subscripted"; a variable no
// run recorded gives [], which is what "failed" means. A subscripted output
// used to be flattened by a scalar-only reader (`seriesOf`), which returned
// null for its per-step objects, so a sweep or comparison printed "failed" for
// numbers it had.
export function outputElements(model, runs, id) {
  const results = runs.map(r => r?.result || null);
  const first = results.find(Boolean) || null;
  const blocks = seriesByElement(first, model, id);
  if (blocks.length === 0) return [];
  // Each run's element map once: seriesByElement walks the whole series, and
  // a 49-run sweep would otherwise re-walk it for every element.
  const perRun = results.map(res => new Map(seriesByElement(res, model, id).map(s => [s.element, s.values])));
  return blocks.map(b => {
    const series = perRun.map(m => m.get(b.element) || null);
    const stats = series.map((vals, i) => (vals ? { ...seriesStats(vals, results[i].timeAxis), shape: shapeOf(vals) } : null));
    return { element: b.element, label: b.label, units: b.units, series, stats, scale: scaleOf(series) };
  });
}

// The per-element blocks a text answer shows. A 20-element variable would
// otherwise print twenty tables in one answer; the remainder is counted, and
// the JSON carries the number as `elementsNotShown`.
export const MAX_ELEMENT_BLOCKS = 12;

// "Customers[East] (people):" — a scalar keeps the plain "Customers (people):".
function elementHeading(block) {
  return `${block.label}${block.units ? ` (${block.units})` : ''}:`;
}

function moreElementsLine(total, shown, name) {
  if (total <= shown) return null;
  const rest = total - shown;
  return `(${rest} more element${rest === 1 ? '' : 's'} of ${name} not shown.)`;
}

// End, peak and lowest value of one series, with when the peak happens.
export function seriesStats(vals, timeAxis) {
  let hi = 0, lo = 0;
  for (let i = 1; i < vals.length; i++) { if (vals[i] > vals[hi]) hi = i; if (vals[i] < vals[lo]) lo = i; }
  return { end: vals.at(-1), peak: vals[hi], peakAt: timeAxis?.[hi] ?? hi, low: vals[lo], lowAt: timeAxis?.[lo] ?? lo };
}

export { shapeOf };

function goalsMet(model, result) {
  return evaluateGoals(model.goals, result, model);
}

export function goalLabel(g) { return g.label || `${g.metric} ${g.operator} ${g.target}`; }

function signed(v) { return `${v > 0 ? '+' : v < 0 ? '−' : '±'}${fmt(Math.abs(v))}`; }

// A number in a column whose values run up to `scale`: values that are
// negligible next to the rest (a flow that has died away to 1e-8) read
// "≈0" instead of noise.
export function fmtIn(v, scale) {
  if (!Number.isFinite(v)) return '—';
  return scale > 0 && v !== 0 && Math.abs(v) < scale * 1e-4 ? '≈0' : fmt(v);
}

// The change from the base run, e.g. "+120 (+3.4%)"; "same" when it is
// negligible next to the output's size.
export function changeText(a, b, scale) {
  const d = b - a;
  if (!Number.isFinite(d)) return '—';
  if (Math.abs(d) <= Math.max(scale, Math.abs(a)) * 1e-3) return 'same';
  if (a === 0 || Math.abs(a) < scale * 1e-4) return signed(d);
  const p = (d / Math.abs(a)) * 100;
  const ps = Math.abs(p) < 10 ? Math.abs(p).toFixed(1).replace(/\.0$/, '') : fmt(Math.round(Math.abs(p)));
  return `${signed(d)} (${p > 0 ? '+' : '−'}${ps}%)`;
}

function scaleOf(seriesList) {
  let m = 0;
  for (const vals of seriesList) for (const v of vals || []) if (Number.isFinite(v) && Math.abs(v) > m) m = Math.abs(v);
  return m;
}

// ── Structured (JSON) data ────────────────────────────────────────────────
// Each analytic tool can answer as readable text (default) or as the data
// behind that text. The data builders are pure and shared by both paths, so
// the numbers an assistant computes with are the numbers the text reports.

function variableIndex(model) {
  const byId = new Map();
  for (const v of [...(model.stocks || []), ...(model.flows || []), ...(model.auxiliaries || []), ...(model.constants || [])]) byId.set(v.id, v);
  return byId;
}

const MAX_JSON_SERIES = 60;

// Start, end, peak and lowest with when, plus the run's shape, for every
// series in a result. A subscripted variable is expanded per element (the
// same coverage as the results digest). Raw numbers, no display rounding.
export function seriesEntries(result, model) {
  const byId = variableIndex(model);
  const out = [];
  for (const [id, vals] of Object.entries(result?.timeSeries || {})) {
    if (!Array.isArray(vals) || vals.length === 0) continue;
    const v = byId.get(id);
    const name = v?.name || id;
    const units = v?.units || null;
    if (typeof vals[0] === 'object' && vals[0] !== null) {
      for (const element of Object.keys(vals[0])) {
        const nums = vals.map(row => (row && typeof row === 'object' ? Number(row[element]) || 0 : 0));
        const st = seriesStats(nums, result.timeAxis);
        out.push({ id, name: elementVariableName(name, element), units, element, start: nums[0], ...st, shape: shapeOf(nums) });
      }
    } else {
      const nums = vals.map(Number);
      const st = seriesStats(nums, result.timeAxis);
      out.push({ id, name, units, start: nums[0], ...st, shape: shapeOf(nums) });
    }
  }
  return out.slice(0, MAX_JSON_SERIES);
}

// Stocks that go negative, with when they first do — the data behind the
// "Things to check" lines.
export function negativeStocks(model, result) {
  const out = [];
  for (const s of model.stocks || []) {
    const series = result?.timeSeries?.[s.id];
    if (!Array.isArray(series)) continue;
    const i = series.findIndex(v => typeof v === 'number' && v < -1e-9);
    if (i > 0) out.push({ id: s.id, name: s.name, at: result.timeAxis[i] });
  }
  return out;
}

function goalEntries(model, result) {
  return evaluateGoals(model.goals, result, model).map(g => ({
    label: goalLabel(g),
    metric: g.metric, operator: g.operator, target: g.target,
    pass: g.pass, evaluated: g.evaluated, actual: g.actual ?? null,
    ...(g.violatedAt != null ? { violatedAt: g.violatedAt } : {}),
    ...(g.violatedElement != null ? { violatedElement: g.violatedElement } : {}),
    ...(g.subscripted ? { subscripted: true } : {}),
  }));
}

// One run, as data.
export function runData(model, result, changes = []) {
  return {
    ok: true,
    model: { name: model.name || 'model' },
    range: {
      start: result.timeAxis?.[0] ?? null,
      end: result.timeAxis?.at(-1) ?? null,
      timeUnit: model.experimentDefaults?.timeUnit || null,
    },
    // Set when the model's own stop rule ended the run before stopTime
    // (experimentDefaults.stopWhen). Nothing after `stopped.time` exists, so
    // an assistant must not describe or compare the rest of the horizon.
    stopped: result.meta?.stopped ?? null,
    changes,
    // The output sections, in the same order the Results table and the report
    // use. A model nobody has arranged reads by sub-model, so this is never
    // empty; outputSectionsFollow says which of the two it is.
    outputSectionsFollow: hasAuthoredSections(model) ? 'arranged' : 'sub-models',
    outputSections: outputSectionEntries(model),
    series: seriesEntries(result, model),
    goals: goalEntries(model, result),
    negativeStocks: negativeStocks(model, result),
    warnings: result.warnings || [],
  };
}

function outputSectionEntries(model) {
  const byId = new Map(
    [...(model.stocks || []), ...(model.flows || []), ...(model.auxiliaries || [])].map(v => [v.id, v]),
  );
  return buildOutputSections(model).map(section => ({
    name: section.name,
    variables: section.variableIds.map(id => byId.get(id)?.name || id),
  }));
}

// Saved scenarios carried in the model file (Export JSON includes them).
function savedScenarios(model) {
  return (Array.isArray(model.scenarios) ? model.scenarios : []).filter(s => s && s.name && s.overrides && typeof s.overrides === 'object');
}

function savedScenarioLines(model) {
  const saved = savedScenarios(model);
  if (!saved.length) return [];
  return ['', `Saved scenarios (${saved.length}):`, ...saved.map(s => {
    const parts = Object.entries(s.overrides).map(([id, v]) => {
      const hit = listOverridableVariables(model).find(o => o.id === id);
      return `${hit ? hit.name : id} = ${fmt(Number(v))}`;
    });
    return `- ${s.name}${s.description ? ` — ${s.description}` : ''}: ${parts.join(', ')}`;
  })];
}

// The runs to compare: the model as it is, then each scenario given inline
// ({ name, set }) and each saved scenario asked for by name (or "all").
function scenarioList(model, args) {
  const list = [{ name: args.baseName || 'As is', set: null }];
  const saved = savedScenarios(model);
  const wantSaved = args.saved === 'all' ? saved.map(s => s.name) : Array.isArray(args.saved) ? args.saved : args.saved ? [args.saved] : [];
  for (const n of wantSaved) {
    const s = saved.find(x => x.name === n) || saved.find(x => x.name.toLowerCase() === String(n).toLowerCase());
    if (!s) throw new ToolError(saved.length ? `No saved scenario called "${n}". Saved scenarios: ${saved.map(x => x.name).join(', ')}.` : 'This model has no saved scenarios. Scenarios saved in Loop are included when the model is exported with Export JSON; or describe the scenarios with `scenarios`.');
    list.push({ name: s.name, set: s.overrides, description: s.description });
  }
  for (const s of Array.isArray(args.scenarios) ? args.scenarios : []) {
    if (!s || typeof s !== 'object' || !s.name) throw new ToolError('Each scenario needs a `name` and a `set` of values, e.g. { "name": "Fast word of mouth", "set": { "word_of_mouth": 0.2 } }.');
    list.push({ name: String(s.name), set: s.set || {} });
  }
  if (list.length < 2) throw new ToolError('Give at least one scenario to compare with the model as it is: `scenarios` (e.g. [{ "name": "High", "set": { "rate": 0.3 } }]) and/or `saved` (names of saved scenarios, or "all").');
  if (list.length > MAX_SCENARIOS + 1) throw new ToolError(`Up to ${MAX_SCENARIOS} scenarios at a time.`);
  return list;
}

export function table(header, rows) {
  const all = [header, ...rows];
  const widths = header.map((_, c) => Math.max(...all.map(r => String(r[c] ?? '').length)));
  return all.map(r => r.map((cell, c) => (c === 0 ? String(cell ?? '').padEnd(widths[c]) : String(cell ?? '—').padStart(widths[c]))).join('  ')).join('\n');
}

// One output's runs, one block per element: the base run's summary, each
// scenario against it, and the change in that element's own scale (a small
// element must not read "same" because a large sibling sets the scale).
export function compareBlocks(model, runs, o) {
  const base = runs[0];
  return outputElements(model, runs, o.id).map(el => {
    const baseVals = el.series[0];
    const b = baseVals ? seriesStats(baseVals, base.result.timeAxis) : null;
    return {
      element: el.element,
      label: el.label,
      units: el.units,
      scale: el.scale,
      base: b ? {
        end: b.end, peak: b.peak, peakAt: b.peakAt, low: b.low, lowAt: b.lowAt,
        shape: shapeOf(baseVals),
      } : null,
      byScenario: runs.slice(1).map((r, k) => {
        const vals = el.series[k + 1];
        if (!vals) {
          return { name: r.name, end: null, vsBase: { absolute: null, percent: null, text: '—' }, peak: null, peakAt: null, low: null, lowAt: null, shape: null, failed: true };
        }
        const st = seriesStats(vals, r.result.timeAxis);
        const d = b ? st.end - b.end : null;
        return {
          name: r.name,
          end: st.end,
          vsBase: {
            absolute: Number.isFinite(d) ? d : null,
            percent: b && Number.isFinite(b.end) && b.end !== 0 ? (d / Math.abs(b.end)) * 100 : null,
            text: b ? changeText(b.end, st.end, el.scale) : '—',
          },
          peak: st.peak, peakAt: st.peakAt, low: st.low, lowAt: st.lowAt, shape: shapeOf(vals),
          failed: false,
        };
      }),
    };
  });
}

// The comparison as data: the base run, each scenario against it, the output
// summaries, and each goal across every run.
export function compareData(model, runs, outputs) {
  const unit = model.experimentDefaults?.timeUnit;
  const base = runs[0];
  return {
    ok: true,
    model: { name: model.name || 'model' },
    range: {
      start: base.result.timeAxis[0],
      end: base.result.timeAxis.at(-1),
      timeUnit: unit || null,
    },
    runs: runs.map(r => ({
      name: r.name,
      description: r.description || null,
      changes: r.changes,
      overrides: r.overrides || {},
      // A case the model ended itself has no data past the stop; its summaries
      // below are its own, not the base run's horizon.
      stopped: r.result.meta?.stopped ?? null,
    })),
    outputs: outputs.map(o => {
      const blocks = compareBlocks(model, runs, o);
      if (blocks.length === 0) {
        // The run recorded nothing for this variable: report it exactly as
        // before ("failed" per scenario) rather than as zeroes.
        return {
          id: o.id, name: o.name, units: o.units || null, scale: 0, base: null,
          byScenario: runs.slice(1).map(r => ({ name: r.name, end: null, vsBase: { absolute: null, percent: null, text: '—' }, peak: null, peakAt: null, low: null, lowAt: null, shape: null, failed: true })),
        };
      }
      const scalar = blocks.find(b => b.element === null);
      if (scalar) {
        return {
          id: o.id, name: o.name, units: o.units || null,
          scale: scalar.scale, base: scalar.base, byScenario: scalar.byScenario,
        };
      }
      const shown = blocks.slice(0, MAX_ELEMENT_BLOCKS);
      return {
        id: o.id, name: o.name, units: o.units || null, subscripted: true,
        // No single end value exists across elements, so the whole-variable
        // fields are null and the numbers live under `elements`.
        scale: null, base: null, byScenario: [],
        elements: shown.map(b => ({ element: b.element, label: b.label, scale: b.scale, base: b.base, byScenario: b.byScenario })),
        elementsNotShown: blocks.length - shown.length,
      };
    }),
    goals: (model.goals || []).map((g, i) => ({
      label: goalLabel(g),
      metric: g.metric, operator: g.operator, target: g.target,
      byRun: runs.map(r => {
        const e = goalsMet(r.model, r.result)[i] || {};
        return {
          name: r.name,
          evaluated: !!e.evaluated,
          pass: e.evaluated ? !!e.pass : null,
          actual: e.actual ?? null,
          ...(e.violatedAt != null ? { violatedAt: e.violatedAt } : {}),
          ...(e.violatedElement != null ? { violatedElement: e.violatedElement } : {}),
          ...(e.subscripted ? { subscripted: true } : {}),
        };
      }),
    })),
    summary: { totalRuns: runs.length, scenarios: runs.length - 1, baseName: base.name },
  };
}

export async function compareScenarios(args, folder) {
  const model = await modelFrom(args, folder);
  const validation = validationReport(model);
  if (validation.errors.length) return notRun(args, model, validation);
  const list = scenarioList(model, args);
  const config = runConfig(model, args);
  guardTotalSteps(model, config, list.length);
  const outputs = pickOutputs(model, args.outputs);
  const unit = model.experimentDefaults?.timeUnit;
  const runs = list.map(sc => {
    const { model: m, changes, overrides } = withSet(model, sc.set);
    return { ...sc, changes, overrides, model: m, result: runOnce(m, config) };
  });
  const chart = args.points ? scenarioChart(runs, args.outputs, args.points) : null;
  if (args.format === 'json') return asJson({ ...compareData(model, runs, outputs), ...(chart ? { timeSeries: chart } : {}) });
  const base = runs[0];
  const lines = [`Compared ${runs.length} runs of "${model.name || 'model'}" from ${timeLabel(base.result.timeAxis[0], unit)} to ${timeLabel(base.result.timeAxis.at(-1), unit)}. The model is deterministic, so every difference below is real, not chance.`, ''];
  for (const r of runs) lines.push(`- ${r.name}: ${r.changes.length ? r.changes.join(', ') : 'the model as it is'}${r.description ? ` — ${r.description}` : ''}`);
  for (const r of runs) {
    const s = r.result.meta?.stopped;
    if (s) lines.push(`- ${r.name} ended early at ${timeLabel(s.time, unit)}: ${s.variable} reached ${fmt(s.value)} (stop rule ${s.operator} ${s.threshold}). Nothing after that point is simulated.`);
  }
  for (const o of outputs) {
    const blocks = compareBlocks(model, runs, o);
    // A variable the run did not record keeps its "failed" table, unchanged.
    const shown = blocks.length
      ? blocks.slice(0, MAX_ELEMENT_BLOCKS)
      : [{ element: null, label: o.name, units: o.units, scale: 0, base: null, byScenario: [] }];
    for (const el of shown) {
      const rows = runs.map((r, i) => {
        if (i === 0) {
          return el.base
            ? [r.name, fmtIn(el.base.end, el.scale), '', `${fmtIn(el.base.peak, el.scale)} (${timeLabel(el.base.peakAt, unit)})`, fmtIn(el.base.low, el.scale), el.base.shape]
            : [r.name, '—', '', '—', '—', '—'];
        }
        const sc = el.byScenario[i - 1];
        if (!sc || sc.failed) return [r.name, '—', '', '—', '—', '—'];
        return [r.name, fmtIn(sc.end, el.scale), el.base ? changeText(el.base.end, sc.end, el.scale) : '', `${fmtIn(sc.peak, el.scale)} (${timeLabel(sc.peakAt, unit)})`, fmtIn(sc.low, el.scale), sc.shape];
      });
      lines.push('', elementHeading(el), table(['', 'End', 'vs ' + base.name, 'Peak (when)', 'Lowest', 'Shape'], rows));
    }
    const more = moreElementsLine(blocks.length, shown.length, o.name);
    if (more) lines.push(more);
  }
  if (model.goals?.length) {
    const evals = runs.map(r => goalsMet(r.model, r.result));
    lines.push('', 'Goals:', table(['', ...runs.map(r => r.name)], model.goals.map((g, i) => [goalLabel(evals[0][i] || g), ...evals.map(e => (!e[i]?.evaluated ? '?' : e[i].pass ? '✓' : '✗'))])));
  }
  if (chart) lines.push('', `Values over time (${chart.time.length} points${chart.timeUnit && chart.timeUnit !== 'unitless' ? `, time in ${chart.timeUnit}` : ''}), one column per output and scenario, as CSV for a chart:`, '```csv', chartCsv(chart), '```');
  lines.push('', 'To keep a scenario, save the model with it in `scenarios` (loop_save_model); Loop imports them as saved scenarios.');
  return lines.join('\n');
}

// Every scenario's values over time on one time axis (the runs share their
// settings, so their time axes match), each series named "Output (Scenario)".
function scenarioChart(runs, names, points) {
  const charts = runs.map(r => ({ r, c: chartData(r.model, r.result, names, points) }));
  return {
    timeUnit: charts[0].c.timeUnit,
    time: charts[0].c.time,
    series: charts.flatMap(({ r, c }) => c.series.map(s => ({ ...s, name: `${s.name} (${r.name})`, scenario: r.name }))),
  };
}

// ── Sensitivity ────────────────────────────────────────────────────────────

function sweepValues(v, model, range, steps) {
  const own = (model.constants || []).find(c => c.id === v.baseId);
  let lo, hi;
  if (Array.isArray(range) && range.length === 2) [lo, hi] = range.map(Number);
  else if (own?.min != null && own?.max != null && own.min !== '' && own.max !== '') [lo, hi] = [Number(own.min), Number(own.max)];
  else if (v.value === 0) [lo, hi] = [-1, 1];
  else [lo, hi] = [v.value * 0.5, v.value * 1.5].sort((a, b) => a - b);
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || lo >= hi) throw new ToolError(`The range for "${v.name}" must be two numbers, lowest first (got ${JSON.stringify(range)}).`);
  const n = Math.max(2, Math.min(21, Math.round(steps)));
  return Array.from({ length: n }, (_, i) => Number((lo + ((hi - lo) * i) / (n - 1)).toPrecision(10)));
}

// How much an output moves across the sweep — the larger of the spread in
// its end value and in its peak — relative to its size in the model as it
// is (its largest value in that run), so outputs on different scales can
// be ranked. Not relative to the end value: a flow that dies away to ~0
// would make any change look enormous.
function spreadOf(stats, scale) {
  const ok = stats.filter(Boolean);
  if (ok.length < 2 || !(scale > 0)) return null;
  const span = k => Math.max(...ok.map(x => x[k])) - Math.min(...ok.map(x => x[k]));
  return Math.max(span('end'), span('peak')) / scale;
}

// The one-way sweep, one block per element of each output: every value's
// statistics, where the behaviour changes, and how far the element moves
// relative to its own size in the base run (so a small element isn't called
// "same" because a large sibling sets the scale). The text table and the JSON
// answer both read this, so they cannot disagree.
function oneWayElements(model, row, base, o) {
  const blocks = outputElements(model, row, o.id);
  const baseBlocks = outputElements(model, [{ result: base }], o.id);
  const baseOf = element => baseBlocks.find(b => b.element === element) || null;
  return blocks.map(el => {
    const byValue = row.map((r, i) => (el.stats[i]
      ? { value: r.a, end: el.stats[i].end, peak: el.stats[i].peak, peakAt: el.stats[i].peakAt, low: el.stats[i].low, lowAt: el.stats[i].lowAt, shape: el.stats[i].shape, failed: false }
      : { value: r.a, end: null, peak: null, peakAt: null, low: null, lowAt: null, shape: null, failed: true }));
    const behaviourChanges = [];
    for (let i = 1; i < el.stats.length; i++) {
      if (el.stats[i] && el.stats[i - 1] && el.stats[i].shape !== el.stats[i - 1].shape) {
        behaviourChanges.push({ fromValue: row[i - 1].a, toValue: row[i].a, fromShape: el.stats[i - 1].shape, toShape: el.stats[i].shape });
      }
    }
    const spread = spreadOf(el.stats, scaleOf([baseOf(el.element)?.series?.[0] ?? null]));
    return { element: el.element, label: el.label, units: el.units, scale: el.scale, stats: el.stats, byValue, behaviourChanges, spread };
  });
}

export async function sensitivity(args, folder) {
  const model = await modelFrom(args, folder);
  const validation = validationReport(model);
  if (validation.errors.length) return notRun(args, model, validation);
  if (!args.parameter) throw new ToolError('Name the `parameter` to vary, e.g. "word_of_mouth".');
  const p1 = findSettable(model, args.parameter);
  const v1 = sweepValues(p1, model, args.range, args.steps ?? 5);
  const p2 = args.parameter2 ? findSettable(model, args.parameter2) : null;
  if (p2 && p2.id === p1.id) throw new ToolError('`parameter2` must be a different parameter.');
  const v2 = p2 ? sweepValues(p2, model, args.range2, args.steps2 ?? 5) : [null];
  const total = v1.length * v2.length;
  if (total > MAX_SWEEP_RUNS) throw new ToolError(`That's ${total} runs; up to ${MAX_SWEEP_RUNS} at a time. Use fewer steps.`);
  const config = runConfig(model, args);
  guardTotalSteps(model, config, total);
  const outputs = pickOutputs(model, args.outputs);
  const unit = model.experimentDefaults?.timeUnit;
  const base = runOnce(model, config);

  const grid = v2.map(b => v1.map(a => {
    const overrides = { [p1.id]: a, ...(p2 ? { [p2.id]: b } : {}) };
    const m = applyOverrides(model, overrides).model;
    try { const result = runOnce(m, config); return { a, b, m, result }; }
    catch (e) { return { a, b, m, error: e.message }; }
  }));

  const rangeText = (p, vals) => `${p.name}${p.kind === 'stock-initial' ? ' (starting value)' : ''} from ${fmt(vals[0])} to ${fmt(vals.at(-1))} in ${vals.length} steps (model's own value ${fmt(p.value)})`;
  const lines = [`Varied ${rangeText(p1, v1)}${p2 ? `, and ${rangeText(p2, v2)} — ${total} runs` : ''}, from ${timeLabel(base.timeAxis[0], unit)} to ${timeLabel(base.timeAxis.at(-1), unit)}.`];
  const failed = grid.flat().filter(r => r.error);
  const stoppedRuns = grid.flat().filter(r => r.result?.meta?.stopped);
  if (failed.length) lines.push(`${failed.length} run${failed.length === 1 ? '' : 's'} failed (e.g. ${p1.name} = ${fmt(failed[0].a)}: ${failed[0].error.replace(/^The model didn't run: /, '')}).`);
  if (base.meta?.stopped) {
    const s = base.meta.stopped;
    lines.push(`The model's own stop rule ended the base run early at ${timeLabel(s.time, unit)}: ${s.variable} reached ${fmt(s.value)} (${s.operator} ${s.threshold}). Nothing after that point is simulated.`);
  }
  if (stoppedRuns.length) {
    lines.push(`${stoppedRuns.length} of ${total} run${total === 1 ? '' : 's'} ended early under that rule; every summary uses that run's own end.`);
  }

  if (args.format === 'json') {
    const header = {
      ok: true,
      model: { name: model.name || 'model' },
      range: { start: base.timeAxis[0], end: base.timeAxis.at(-1), timeUnit: unit || null },
      parameter: { id: p1.id, name: p1.name, kind: p1.kind, value: p1.value, swept: v1 },
      // Per-run stop information: a run that ended early is shorter, and its
      // end value must not be read as the value at the configured stop time.
      stopped: { base: base.meta?.stopped ?? null, runs: stoppedRuns.length },
    };
    if (!p2) {
      const row = grid[0];
      const perOutput = outputs.map(o => {
        const blocks = oneWayElements(model, row, base, o);
        if (blocks.length === 0) {
          // The run recorded nothing for this variable: the previous "failed"
          // answer, unchanged.
          return {
            id: o.id, name: o.name, units: o.units || null,
            byValue: row.map(r => ({ value: r.a, end: null, peak: null, peakAt: null, low: null, lowAt: null, shape: null, failed: true })),
            behaviourChanges: [], spread: null,
          };
        }
        const scalar = blocks.find(b => b.element === null);
        if (scalar) {
          return { id: o.id, name: o.name, units: o.units || null, byValue: scalar.byValue, behaviourChanges: scalar.behaviourChanges, spread: scalar.spread };
        }
        const shown = blocks.slice(0, MAX_ELEMENT_BLOCKS);
        return {
          id: o.id, name: o.name, units: o.units || null, subscripted: true,
          // No single end value exists across elements, so the whole-variable
          // fields are empty and the numbers live under `elements`.
          byValue: [], behaviourChanges: [], spread: null,
          elements: shown.map(b => ({ element: b.element, label: b.label, byValue: b.byValue, behaviourChanges: b.behaviourChanges, spread: b.spread })),
          elementsNotShown: blocks.length - shown.length,
        };
      });
      const effects = perOutput.flatMap(o => (o.subscripted
        ? o.elements.filter(e => e.spread != null).map(e => ({ name: e.label, spread: e.spread }))
        : (o.spread != null ? [{ name: o.name, spread: o.spread }] : [])));
      return asJson({
        ...header,
        kind: 'one-way',
        outputs: perOutput,
        mostAffected: effects.sort((a, b) => b.spread - a.spread),
        goals: (model.goals || []).map((g, gi) => ({
          label: goalLabel(g),
          metric: g.metric, operator: g.operator, target: g.target,
          byValue: row.map(r => {
            if (!r.result) return { value: r.a, evaluated: false, pass: null };
            const e = goalsMet(r.m, r.result)[gi] || {};
            return { value: r.a, evaluated: !!e.evaluated, pass: e.evaluated ? !!e.pass : null };
          }),
        })),
        failedRuns: failed.length,
      });
    }
    return asJson({
      ...header,
      kind: 'two-way',
      parameter2: { id: p2.id, name: p2.name, kind: p2.kind, value: p2.value, swept: v2 },
      outputs: outputs.slice(0, 3).map(o => {
        // Each cell's element series once, so a grid of 49 runs doesn't walk
        // every series again for every element.
        const cellMaps = grid.map(row => row.map(r => (r.result ? new Map(seriesByElement(r.result, model, o.id).map(s => [s.element, s.values])) : null)));
        const first = grid.flat().find(r => r.result)?.result;
        const blocks = seriesByElement(first, model, o.id);
        const gridFor = element => grid.map((row, j) => ({
          parameter2Value: row[0].b,
          byParameter1: row.map((r, i) => {
            const vals = cellMaps[j][i]?.get(element) || null;
            return { value: r.a, end: vals ? vals.at(-1) : null, failed: !vals };
          }),
        }));
        const scalar = blocks.find(b => b.element === null);
        if (scalar || blocks.length === 0) {
          return { id: o.id, name: o.name, units: o.units || null, grid: gridFor(null) };
        }
        const shown = blocks.slice(0, MAX_ELEMENT_BLOCKS);
        return {
          id: o.id, name: o.name, units: o.units || null, subscripted: true, grid: null,
          elements: shown.map(b => ({ element: b.element, label: b.label, grid: gridFor(b.element) })),
          elementsNotShown: blocks.length - shown.length,
        };
      }),
      outputsNotShown: Math.max(0, outputs.length - 3),
      goalsMet: grid.map(row => ({
        parameter2Value: row[0].b,
        byParameter1: row.map(r => ({
          value: r.a,
          met: r.result ? goalsMet(r.m, r.result).filter(e => e.evaluated && e.pass).length : null,
        })),
      })),
      goalCount: (model.goals || []).length,
      failedRuns: failed.length,
    });
  }

  if (!p2) {
    const row = grid[0];
    const ranking = [];
    for (const o of outputs) {
      const blocks = oneWayElements(model, row, base, o);
      // A variable the run did not record keeps its single "failed" table.
      const shown = blocks.length
        ? blocks.slice(0, MAX_ELEMENT_BLOCKS)
        : [{ element: null, label: o.name, units: o.units, scale: 0, stats: row.map(() => null), behaviourChanges: [] }];
      for (const el of shown) {
        lines.push('', elementHeading(el), table([p1.name, 'End', 'Peak (when)', 'Lowest', 'Shape'],
          row.map((r, i) => (el.stats[i] ? [fmt(r.a), fmtIn(el.stats[i].end, el.scale), `${fmtIn(el.stats[i].peak, el.scale)} (${timeLabel(el.stats[i].peakAt, unit)})`, fmtIn(el.stats[i].low, el.scale), el.stats[i].shape] : [fmt(r.a), 'failed', '', '', '']))));
        for (const c of el.behaviourChanges) {
          lines.push(`${el.element === null ? '' : `${el.label}: `}Behaviour changes between ${p1.name} = ${fmt(c.fromValue)} and ${fmt(c.toValue)}: ${c.fromShape} → ${c.toShape}.`);
        }
        if (el.spread != null) ranking.push({ name: el.label, spread: el.spread });
      }
      const more = moreElementsLine(blocks.length, shown.length, o.name);
      if (more) lines.push(more);
    }
    if (ranking.length > 1) {
      ranking.sort((x, y) => y.spread - x.spread);
      lines.push('', `Most affected by ${p1.name} (how far the end value or peak moves across the range, relative to the output's largest value in the model as it is):`, ...ranking.map(r => `- ${r.name}: ${r.spread < 0.005 ? 'barely moves' : `${Math.round(r.spread * 100)}%`}`));
    }
    if (model.goals?.length) {
      lines.push('', 'Goals:', table([p1.name, ...model.goals.map(g => goalLabel(g))], row.map(r => [fmt(r.a), ...(r.result ? goalsMet(r.m, r.result).map(e => (!e.evaluated ? '?' : e.pass ? '✓' : '✗')) : model.goals.map(() => '—'))])));
    }
  } else {
    for (const o of outputs.slice(0, 3)) {
      // One grid per element, each formatted on its own scale.
      const cellMaps = grid.map(row => row.map(r => (r.result ? new Map(seriesByElement(r.result, model, o.id).map(s => [s.element, s.values])) : null)));
      const first = grid.flat().find(r => r.result)?.result;
      const blocks = seriesByElement(first, model, o.id);
      const shown = blocks.length
        ? blocks.slice(0, MAX_ELEMENT_BLOCKS)
        : [{ element: null, label: o.name, units: o.units }];
      for (const el of shown) {
        const values = grid.map((row, j) => row.map((r, i) => cellMaps[j][i]?.get(el.element) || null));
        const scale = scaleOf(values.flat());
        lines.push('', `${el.label} at the end${el.units ? ` (${el.units})` : ''} — rows ${p2.name}, columns ${p1.name}:`, table([`${p2.name} \\ ${p1.name}`, ...v1.map(fmt)], grid.map((row, j) => [fmt(row[0].b), ...row.map((r, i) => { const vals = values[j][i]; return vals ? fmtIn(vals.at(-1), scale) : 'failed'; })])));
      }
      const more = moreElementsLine(blocks.length, shown.length, o.name);
      if (more) lines.push(more);
    }
    if (outputs.length > 3) lines.push(`(${outputs.length - 3} more outputs not shown; name them in \`outputs\` to see them.)`);
    if (model.goals?.length) {
      lines.push('', `Goals met (of ${model.goals.length}) — rows ${p2.name}, columns ${p1.name}:`, table([`${p2.name} \\ ${p1.name}`, ...v1.map(fmt)], grid.map(row => [fmt(row[0].b), ...row.map(r => (r.result ? String(goalsMet(r.m, r.result).filter(e => e.evaluated && e.pass).length) : '—'))])));
    }
  }
  lines.push('', 'The model file is unchanged.');
  return lines.join('\n');
}

function goalLines(model, result) {
  const goals = evaluateGoals(model.goals, result, model);
  if (!goals.length) return [];
  return ['', 'Goals:', ...goals.map(g => {
    const label = g.label || `${g.metric} ${g.operator} ${g.target}`;
    if (!g.evaluated) return `- ? ${label}: not evaluated${g.subscripted ? ' (subscripted variable)' : ''}`;
    const actual = typeof g.actual === 'number' ? ` — actual ${fmt(g.actual)}` : '';
    const when = g.violatedAt != null ? ` (first broken at ${timeLabel(g.violatedAt, model.experimentDefaults?.timeUnit)})` : '';
    return `- ${g.pass ? '✓' : '✗'} ${label}${actual}${when}`;
  })];
}

// Stocks that go negative: often a real modelling error (an outflow that
// doesn't stop when the stock is empty).
function negativeStockLines(model, result) {
  const unit = model.experimentDefaults?.timeUnit;
  return negativeStocks(model, result).map(s => `- ${s.name} goes negative at ${timeLabel(s.at, unit)}. If it can't be negative in reality, the outflow needs to stop when it's empty (or set "nonNegative": true).`);
}

// Why a run ended before stopTime, or null. The model's own stop rule
// (experimentDefaults.stopWhen) is the reason; nothing after it was simulated.
function stoppedLine(model, result) {
  const s = result?.meta?.stopped;
  if (!s) return null;
  const unit = model.experimentDefaults?.timeUnit;
  const value = Number.isFinite(s.value) ? fmt(Number(s.value.toPrecision(4))) : '—';
  return `The run stopped at ${timeLabel(s.time, unit)}: ${s.variable} reached ${value} (stop rule ${s.operator} ${s.threshold}). Nothing after that point is simulated.`;
}

export const MAX_CHART_POINTS = 500;

// The values over time, for drawing a chart: the chosen outputs (default:
// the stocks) at `points` evenly spaced times, always including the first
// and last. A subscripted variable gives one series per element. Values
// keep 4 significant figures, enough for any chart and a fraction of the size.
export function chartData(model, result, names, points) {
  const time = result?.timeAxis || [];
  const n = Math.max(2, Math.min(MAX_CHART_POINTS, Math.round(points), time.length));
  const idx = time.length <= n ? time.map((_, i) => i) : Array.from({ length: n }, (_, k) => Math.round((k * (time.length - 1)) / (n - 1)));
  const round = v => (Number.isFinite(v) ? Number(v.toPrecision(4)) : null);
  const series = [];
  for (const o of pickOutputs(model, names)) {
    const vals = result?.timeSeries?.[o.id];
    if (!Array.isArray(vals) || !vals.length) continue;
    if (typeof vals[0] === 'object' && vals[0] !== null) {
      for (const element of Object.keys(vals[0])) {
        series.push({ name: elementVariableName(o.name, element), units: o.units || null, values: idx.map(i => round(Number(vals[i]?.[element]))) });
      }
    } else {
      series.push({ name: o.name, units: o.units || null, values: idx.map(i => round(Number(vals[i]))) });
    }
  }
  return { timeUnit: model.experimentDefaults?.timeUnit || null, time: idx.map(i => round(time[i])), series };
}

function chartCsv(data) {
  const header = ['time', ...data.series.map(s => s.name)].map(h => (/[",]/.test(h) ? `"${h.replace(/"/g, '""')}"` : h)).join(',');
  const rows = data.time.map((t, i) => [t, ...data.series.map(s => s.values[i] ?? '')].join(','));
  return [header, ...rows].join('\n');
}

export async function run(args, folder) {
  const original = await modelFrom(args, folder);
  const validation = validationReport(original);
  if (validation.errors.length) return notRun(args, original, validation);
  const { model, changes } = withSet(original, args.set);
  const result = runOnce(model, runConfig(model, args));
  const chart = args.points ? chartData(model, result, args.outputs, args.points) : null;
  if (args.format === 'json') return asJson({ ...runData(model, result, changes), ...(chart ? { timeSeries: chart } : {}) });
  const checks = negativeStockLines(model, result);
  const stopNote = stoppedLine(model, result);
  return [
    `Ran "${model.name || 'model'}".`,
    ...(stopNote ? [stopNote] : []),
    ...changedLine(changes),
    digestResults(result, model),
    ...goalLines(model, result),
    ...(checks.length ? ['', 'Things to check:', ...checks] : []),
    ...(chart ? ['', `Values over time (${chart.time.length} points${chart.timeUnit && chart.timeUnit !== 'unitless' ? `, time in ${chart.timeUnit}` : ''}), as CSV for a chart:`, '```csv', chartCsv(chart), '```'] : []),
  ].join('\n');
}

// ── The model's own test suite ───────────────────────────────────────────────

// A goal says what must be true. A test says what the model DID, and is
// checked against every run: a regression test for the model itself. If
// a change moves the number, the test goes red and the modeller knows
// why. It records what the model produced, not just that it is well formed.
function assertionLines(model, result) {
  const outcomes = checkModelTests(model, result);
  const goalAssertions = evaluateGoals(
    (model.goals || []).filter(g => g.metric === 'always' || g.metric === 'never'),
    result,
    model,
  );
  const lines = [];
  for (const o of outcomes) {
    const label = o.label || testVariableName(model, o.variableId);
    if (o.kind === 'balance' || o.kind === 'stock_balance') {
      if (!o.evaluated) {
        lines.push(`- ? ${label}: not evaluated (${TEST_REASON_LABEL[o.reason] || 'the run did not record it'})`);
        continue;
      }
      if (o.kind === 'stock_balance') {
        lines.push(`- ${o.passed ? '✓' : '✗'} ${label}: ${o.passed ? 'flows balance (no clamp)' : 'a stock outflow was clamped'}`);
        continue;
      }
      const when = o.time !== null && o.time !== undefined ? ` at ${timeLabel(o.time, model.experimentDefaults?.timeUnit)}` : '';
      lines.push(`- ${o.passed ? '✓' : '✗'} ${label}: ${o.passed ? 'balanced' : `largest gap ${fmt(o.deviation)}${when}`}`);
      continue;
    }
    if (!o.evaluated) {
      lines.push(`- ? ${label}: not evaluated (${TEST_REASON_LABEL[o.reason] || 'the run did not record a single value for it'})`);
      continue;
    }
    if (o.reason === 'non-finite') {
      lines.push(`- ✗ ${label}: expected ${fmt(o.expected)}, but ${TEST_REASON_LABEL['non-finite']}`);
      continue;
    }
    const tolerance = toleranceOf(o);
    const deviation = o.deviationPct !== null ? `${o.deviationPct > 0 ? '+' : ''}${o.deviationPct.toFixed(1)}%` : fmt(o.deviation);
    lines.push(`- ${o.passed ? '✓' : '✗'} ${label}: expected ${fmt(o.expected)}, got ${fmt(o.actual)} (${deviation}, tolerance ${o.toleranceMode === 'absolute' ? fmt(tolerance) : `${o.tolerance}%`})`);
  }
  for (const g of goalAssertions) {
    const label = g.label || g.variableId;
    if (!g.evaluated) { lines.push(`- ? ${label}: not evaluated`); continue; }
    const when = g.violatedAt != null ? ` (first broken at ${timeLabel(g.violatedAt, model.experimentDefaults?.timeUnit)})` : '';
    lines.push(`- ${g.pass ? '✓' : '✗'} ${label}: ${g.metric} ${g.operator} ${g.target}${when}`);
  }
  return lines;
}

// A sub-model by name or id, for the tools that take `subModelId`. It must
// have declared its interface: the harness drives its input ports.
export function resolveSubModel(model, ref) {
  const subs = model.subModels || [];
  const wanted = String(ref).trim().toLowerCase();
  const hit = subs.find(sm => sm.id === ref) || subs.find(sm => String(sm.name || '').toLowerCase() === wanted);
  if (!hit) {
    const names = subs.map(sm => sm.name);
    throw new ToolError(`There is no sub-model called "${ref}".${names.length ? ` Sub-models: ${names.join(', ')}.` : ' This model has no sub-models.'}`);
  }
  if (!isInterfaceDeclared(hit)) {
    throw new ToolError(`${hit.name} has not declared its interface, so it can't be run on its own. Use loop_edit_model with { "op": "declare_interface", "subModel": "${hit.name}" } first.`);
  }
  return hit;
}

// A run for the sub-model harness: blocking errors are a readable message.
export function runHarness(m) {
  const engine = buildModel(m, {});
  const errors = engine.errors();
  if (errors.length) throw new Error(errors.join('; '));
  return engine.run();
}

// loop_assert_model with `subModelId`: the sub-model's own tests, run on its
// own (ADR-042), plus the check that its inputs reproduce the full run.
async function assertSubModel(args, original) {
  const sm = resolveSubModel(original, args.subModelId);
  const tests = scopedTests(original, sm.id);
  const report = runSubModelTests(original, sm.id, runHarness);
  const status = subModelTestStatus(original, sm.id);
  if (args.format === 'json') {
    return asJson({
      ok: true,
      model: { name: original.name || 'model' },
      subModel: sm.name,
      status: { state: status.state, label: status.label },
      passing: report.passing,
      passed: report.summary.passed,
      failed: report.summary.failed,
      unevaluated: report.summary.unevaluated,
      total: report.summary.total,
      tests: report.outcomes.map(o => ({
        id: o.id, label: o.label, variableId: o.variableId, metric: o.metric,
        passed: o.passed, evaluated: o.evaluated, reason: o.reason ?? null,
        expected: o.expected, actual: o.actual, deviation: o.deviation,
      })),
      inputsReproduceFullRun: report.consistency ? report.consistency.ok : null,
      unbound: report.consistency?.unbound ?? [],
      mismatches: (report.consistency?.mismatches ?? []).map(m => m.name),
      errors: report.errors,
    });
  }
  if (tests.length === 0) {
    return `${sm.name} has no tests of its own yet. Record some in Loop (the sub-model's Inspector → Test on its own), or add entries to "tests" with a "subModelId" and "drivers".`;
  }
  const lines = [`Ran ${sm.name} on its own with its inputs driven. ${report.summary.failed === 0 && report.summary.unevaluated === 0 ? `All ${report.summary.total} tests passed.` : `${report.summary.failed} failed, ${report.summary.unevaluated} could not be checked, of ${report.summary.total}.`}`, ''];
  for (const o of report.outcomes) {
    const name = o.label || testVariableName(original, o.variableId);
    if (!o.evaluated) lines.push(`- ? ${name}: could not be checked${o.reason && TEST_REASON_LABEL[o.reason] ? ` (${TEST_REASON_LABEL[o.reason]})` : ''}`);
    else lines.push(`- ${o.passed ? '✓' : '✗'} ${name}: expected ${formatNumber(o.expected)}${o.reason === 'non-finite' ? ', the model produced NaN or Infinity' : `, got ${formatNumber(o.actual)}`}`);
  }
  const c = report.consistency;
  lines.push('');
  if (!c) lines.push('Inputs: not checked, because the full model would not run.');
  else if (c.unbound.length) lines.push(`Interface incomplete: it still reads ${c.unbound.join(', ')} from outside without an input port.`);
  else if (!c.ok) lines.push(`Interface incomplete: driven by what its inputs saw in the full model, ${c.mismatches.map(m => m.name).join(', ')} does not reproduce the full run.`);
  else lines.push('Inputs: driven by what they saw in the full model, it reproduces the full run.');
  for (const e of report.errors) lines.push(`Note: ${e}`);
  lines.push('', 'Passing on its own does not make the whole model right: connections back into the sub-model are not exercised, so run loop_assert_model without subModelId as well.');
  return lines.join('\n');
}

// ── The numbers by period ────────────────────────────────────────────────────
// The same table Loop's Data table builds: output sections as rows,
// periods as columns, each row carrying its aggregation rule. Pure data, so an
// assistant answers "what was revenue in 2027" from the model's own arithmetic
// rather than re-deriving it.

const STATEMENT_MAX_ROWS = 80;
const STATEMENT_MAX_COLUMNS = 24;

function statementNumber(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  const abs = Math.abs(value);
  if (abs >= 1000) return Number(Math.round(value)).toLocaleString('en-GB');
  if (abs >= 1) return Number(value.toFixed(1)).toString();
  return Number(value.toPrecision(2)).toString();
}

export async function statement(args, folder) {
  const original = await modelFrom(args, folder);
  const validation = validationReport(original);
  if (validation.errors.length) return notRun(args, original, validation);
  const { model, changes } = withSet(original, args.set);
  const result = runOnce(model, runConfig(model, args));

  const allSections = buildOutputSections(model);
  const wanted = Array.isArray(args.sections) && args.sections.length
    ? allSections.filter(s => args.sections.includes(s.name))
    : null;
  if (wanted && wanted.length === 0) {
    throw new ToolError(`There is no output section called ${args.sections.map(s => `"${s}"`).join(', ')}. Sections: ${allSections.map(s => `"${s.name}"`).join(', ') || 'none'}.`);
  }

  const table = buildStatement(model, result, {
    period: args.period,
    ...(wanted ? { sectionIds: wanted.map(s => s.id) } : {}),
  });
  const lines = table.rows.filter(row => row.kind === 'line');
  if (lines.length === 0) {
    throw new ToolError('This model has no output lines to report. Tick the variables you want to report (the app: Run settings → Outputs).');
  }

  const columns = table.columns.slice(0, STATEMENT_MAX_COLUMNS);
  const shown = new Set(lines.slice(0, STATEMENT_MAX_ROWS));
  const body = table.rows.filter(row => row.kind === 'section' || shown.has(row));

  if (args.format === 'json') {
    return asJson({
      ok: true,
      model: { name: model.name || 'model' },
      changes,
      period: table.period,
      choices: table.choices,
      columns: columns.map(c => ({ key: c.key, label: c.label, short: c.short })),
      sections: table.sections,
      rows: body.map(row => (row.kind === 'section'
        ? { kind: 'section', name: row.name }
        : {
          kind: 'line', label: row.label, units: row.units, rule: row.rule,
          cells: row.cells.slice(0, columns.length).map(v => (typeof v === 'number' && Number.isFinite(v) ? v : null)),
        })),
      warnings: table.warnings,
      ...(table.columns.length > columns.length ? { truncatedColumns: table.columns.length - columns.length } : {}),
      ...(lines.length > STATEMENT_MAX_ROWS ? { truncatedRows: lines.length - STATEMENT_MAX_ROWS } : {}),
    });
  }

  const out = [];
  out.push(`The numbers by period (${table.period}${table.calendar ? ", from the model's dates" : ', equal slices of the run'}):`);
  for (const row of body) {
    if (row.kind === 'section') { out.push('', row.name); continue; }
    const rule = row.rule === 'integral' ? 'sum' : row.rule;
    const cells = row.cells.slice(0, columns.length)
      .map((value, i) => `${columns[i].label}${columns[i].short ? '*' : ''} ${statementNumber(value)}`);
    out.push(`- ${row.label}${row.units ? ` (${row.units})` : ''} [${rule}] — ${cells.join('; ')}`);
  }
  if (table.columns.length > columns.length) out.push('', `${table.columns.length - columns.length} more period columns are not listed; ask for a coarser period (year or quarter).`);
  if (lines.length > STATEMENT_MAX_ROWS) out.push(`${lines.length - STATEMENT_MAX_ROWS} more lines are not listed; narrow with \`sections\`.`);
  if (table.warnings.length) out.push('', ...table.warnings.map(w => `Note: ${w}`));
  out.push('', 'Summed over the period for rates, period-end for levels, averaged for per-unit figures. * a period the run only partly covers.');
  return out.join('\n');
}

export async function assertModel(args, folder) {
  const original = await modelFrom(args, folder);
  const validation = validationReport(original);
  if (validation.errors.length) return notRun(args, original, validation);
  if (args.subModelId) return assertSubModel(args, original);
  const { model, changes } = withSet(original, args.set);
  const result = runOnce(model, runConfig(model, args));

  const outcomes = checkModelTests(model, result);
  const goalAssertions = evaluateGoals(
    (model.goals || []).filter(g => g.metric === 'always' || g.metric === 'never'),
    result,
    model,
  );
  const summary = testSummary(outcomes);
  const goalFailed = goalAssertions.filter(g => g.evaluated && !g.pass).length;
  const goalPassed = goalAssertions.filter(g => g.evaluated && g.pass).length;
  const goalUnevaluated = goalAssertions.length - goalPassed - goalFailed;
  const failed = summary.failed + goalFailed;
  const passed = summary.passed + goalPassed;
  const unevaluated = summary.unevaluated + goalUnevaluated;
  const total = summary.total + goalAssertions.length;

  if (args.format === 'json') {
    return asJson({
      ok: true,
      model: { name: model.name || 'model' },
      changes,
      passed,
      failed,
      unevaluated,
      total,
      tests: outcomes.map(o => ({
        id: o.id, label: o.label, variableId: o.variableId, kind: o.kind, metric: o.metric,
        passed: o.passed, evaluated: o.evaluated, reason: o.reason ?? null,
        expected: o.expected, actual: o.actual,
        deviation: o.deviation, deviationPct: o.deviationPct,
        tolerance: o.tolerance, toleranceMode: o.toleranceMode,
      })),
      goalAssertions: goalAssertions.map(g => ({
        id: g.id, label: g.label, passed: g.pass, evaluated: g.evaluated,
        metric: g.metric, operator: g.operator, target: g.target,
        violatedAt: g.violatedAt ?? null,
      })),
    });
  }

  const lines = assertionLines(model, result);
  const headline = total === 0
    ? `Ran "${model.name || 'model'}". This model has no tests yet — add some in Loop's Run → Tests, or a "tests" array in the model JSON.`
    : `Ran "${model.name || 'model'}". ${failed === 0 ? `All ${total} assertions passed.` : `${failed} of ${total} assertions failed.`}`;
  return [headline, ...changedLine(changes), ...(lines.length ? ['', 'Assertions:', ...lines] : [])].join('\n');
}

// ── Loop dominance ─────────────────────────────────────────────────────────

// Why a subscripted model couldn't be scored per element (ADR-041).
function subscriptedReason(reason) {
  return reason === 'table'
    ? 'Loop dominance scores each element of a subscripted variable separately, but a table function in this model reads a subscripted variable, so that part can’t be worked out element by element.'
    : 'Loop dominance scores each element of a subscripted variable separately, but one of this model’s equations can’t be read element by element (a subscripted variable used without saying which element, or an element that doesn’t exist).';
}

// The full loop analysis (ADR-040): a special run that records the model's
// delays, then a strongest-path loop search. Same answer shape as the quick
// analysis, plus what was searched.
function fullLoopDominance(args, model, changes) {
  let out;
  try {
    out = runFullLoopAnalysis(model, runConfig(model, args), { target: args.output || null });
  } catch (e) {
    if (String(e?.message).startsWith('There\'s no')) throw new ToolError(e.message);
    throw new ToolError(`The model didn't run: ${e?.message || e}`);
  }
  const full = out.dominance.full || {};
  const name = model.name || 'model';
  if (out.dominance.unsupported) {
    const reason = subscriptedReason(out.dominance.unsupportedReason);
    return args.format === 'json' ? asJson({ ok: false, model: { name }, changes, analysis: 'full', reason, dominance: null }) : reason;
  }
  const dom = buildAnalysisGrounding(model, out.result, { loopDominance: out.dominance }).loopDominance;
  const viaById = new Map(out.dominance.loops.map(l => [l.id, l.via || []]));
  const about = {
    loopsFound: full.loopsFound ?? 0,
    searchedIntervals: full.searchedIntervals ?? 0,
    delaysScored: full.delaysScored ?? 0,
    fullResolution: full.fullResolution,
    unscoredCalls: full.unscoredCalls || [],
    seconds: Math.round((out.run.totalMs / 1000) * 10) / 10,
    output: full.target ? { name: full.target.name, loopsReaching: full.target.loopsReaching } : null,
  };
  if (args.format === 'json') {
    if (typeof dom === 'string') return asJson({ ok: true, model: { name }, changes, analysis: 'full', about, reason: dom, dominance: null });
    const loops = dom.loops.map(l => ({ ...l, through: (viaById.get(l.id) || []).map(v => `${v.fn} in ${v.ownerName}`) }));
    return asJson({ ok: true, model: { name }, changes, analysis: 'full', about, dominance: { ...dom, loops } });
  }
  const head = [
    ...changedLine(changes),
    `Full loop analysis (${about.seconds} s): ${about.loopsFound} loops found by following the strongest links at ${about.searchedIntervals} points in the run.${about.delaysScored ? ` Loops through ${about.delaysScored} delay${about.delaysScored === 1 ? '' : 's'} are scored.` : ''} Shares below are shares of these loops; a loop that never carries any of the behaviour isn't found.`,
  ];
  if (about.output) head.push(`Ranked for ${about.output.name}: ${about.output.loopsReaching} of the loops found reach it, and a loop's share is its strength times how strongly its changes reach ${about.output.name}.`);
  if (about.fullResolution === false) head.push('The run was too long to record every step, so it was scored at the saved interval.');
  if (about.unscoredCalls.length) head.push(`Can't be scored, so loops through them aren't found: ${about.unscoredCalls.map(c => `${c.fn} in ${c.ownerName}`).join(', ')}.`);
  if (typeof dom === 'string') return [...head, '', dom.startsWith('No feedback loops') ? 'No loop carries any of the behaviour in this run.' : `Loop dominance: ${dom}`].join('\n');
  const lines = [...head, '', 'Which loop drives the behaviour, and when:', ...dom.phases.map(p => `- ${p}`)];
  if (dom.loops.length) {
    lines.push('', 'Loops that matter, most influential first:');
    for (const l of dom.loops) {
      const via = viaById.get(l.id) || [];
      lines.push(`- ${l.name} (${l.id}, ${l.type}): in charge ${Math.round(l.shareOfRunInCharge * 100)}% of the run; share of behaviour at the end ${l.shareAtEnd == null ? '—' : `${Math.round(l.shareAtEnd * 100)}%`}${via.length ? `; through ${via.map(v => `${v.fn} in ${v.ownerName}`).join(', ')}` : ''}`);
    }
  }
  if (dom.minorLoops?.count > 0) lines.push('', `${dom.minorLoops.count} minor loop${dom.minorLoops.count === 1 ? '' : 's'} not listed (${dom.minorLoops.rule}).`);
  if (dom.loopCount?.notShown > 0) lines.push('', `${dom.loopCount.notShown} of ${dom.loopCount.total} loops not shown (lowest-ranked; they are still counted in every share above, under "other").`);
  return lines.join('\n');
}

// Which feedback loop drives the behaviour, and when — the same analysis as
// Run → Dominance, through the same grounding the in-app AI gets.
export async function loopDominance(args, folder) {
  const original = await modelFrom(args, folder);
  const validation = validationReport(original);
  if (validation.errors.length) return notRun(args, original, validation);
  const { model, changes } = withSet(original, args.set);
  if (args.analysis === 'full' || args.output) return fullLoopDominance(args, model, changes);
  const result = runOnce(model, runConfig(model, args));
  const dom = buildAnalysisGrounding(model, result, { loopDominance: computeLoopDominance(model, result) }).loopDominance;
  if (args.format === 'json') {
    const name = model.name || 'model';
    if (typeof dom === 'string') {
      const reason = dom.startsWith('Not available (subscripted')
        ? subscriptedReason(dom.slice('Not available (subscripted'.length).match(/^: (\w+)/)?.[1])
        : dom.startsWith('Not available: ') ? dom.slice('Not available: '.length) : dom;
      return asJson({ ok: false, model: { name }, changes, reason, dominance: null });
    }
    return asJson({ ok: true, model: { name }, changes, dominance: dom });
  }
  if (typeof dom === 'string') {
    if (dom.startsWith('Not available (subscripted')) {
      return `${subscriptedReason(dom.slice('Not available (subscripted'.length).match(/^: (\w+)/)?.[1])} Use loop_run_model to see the behaviour, or test a loop by changing a constant on it and comparing runs.`;
    }
    if (dom.startsWith('Not available: ')) {
      return `${dom.slice('Not available: '.length)} Call loop_loop_dominance again with analysis: "full" for the full loop analysis, which scores loops through delays and finds the strongest loops instead of listing them all.`;
    }
    return `Loop dominance: ${dom}`;
  }
  const lines = [...changedLine(changes), 'Which loop drives the behaviour, and when:', ...dom.phases.map(p => `- ${p}`)];
  if (dom.loops.length) {
    lines.push('', 'Loops that matter, most influential first:');
    for (const l of dom.loops) {
      lines.push(`- ${l.name} (${l.id}, ${l.type}${l.signFromRun && l.signFromRun !== l.type ? `; ${l.signFromRun} in this run` : ''}): in charge ${Math.round(l.shareOfRunInCharge * 100)}% of the run; share of behaviour at the end ${l.shareAtEnd == null ? '—' : `${Math.round(l.shareAtEnd * 100)}%`}${l.relatedNamedLoops ? `; ${l.relatedNamedLoops}` : ''}`);
    }
  }
  if (dom.sharesOverTime?.length) {
    const ids = Object.keys(dom.sharesOverTime[0]).filter(k => k !== 'time');
    lines.push('', 'Share of the behaviour each loop explains, over time:', table(['', ...ids], dom.sharesOverTime.map(row => [row.time, ...ids.map(id => (row[id] == null ? '—' : `${Math.round(row[id] * 100)}%`))])));
  }
  if (dom.minorLoops?.count > 0) {
    lines.push('', `${dom.minorLoops.count} minor loop${dom.minorLoops.count === 1 ? '' : 's'} not listed (${dom.minorLoops.rule}).`);
  }
  if (dom.loopCount?.notShown > 0) {
    lines.push('', `${dom.loopCount.notShown} of ${dom.loopCount.total} loops not shown (lowest-ranked; they are still counted in every share above, under "other").`);
  }
  if (dom.loopCount?.enumerationTruncated) {
    lines.push('', 'The model has more loops than the finder’s limit; the list above is incomplete and the shares leave out the rest.');
  }
  if (dom.unscoredLoops?.length) {
    lines.push('', 'Loops that can’t be scored:', ...dom.unscoredLoops.map(u => `- ${u.name} (${u.id}): ${u.why}`));
  }
  return lines.join('\n');
}

// ── Excel or Loop? ─────────────────────────────────────────────────────────

// Does this model need system dynamics, or would a spreadsheet do? The same
// check as Overview → Excel or Loop?, with a run when the model has no errors.
// One source of truth: the design review is the critique, exactly as the app's
// Run → Assess Design review section shows it. loop_design_review is kept as
// an alias of loop_critique so existing prompts keep working.
export async function designReview(args, folder) {
  return critique(args, folder);
}

// Critique of a model against the system dynamics method: the design review,
// the assessor's findings and which loop was in charge, grouped by the
// method's questions. The calling AI writes it from these ids only.
export async function critique(args, folder) {
  const original = await modelFrom(args, folder);
  const validation = validationReport(original);
  if (validation.errors.length) return notRun(args, original, validation);
  const { model } = withSet(original, args.set);
  let result = null;
  let halved = null;
  try {
    const config = runConfig(model, args);
    result = runOnce(model, config);
    const dt = runDt(model, config);
    if (dt > 0) { try { halved = runOnce(model, { ...config, dt: dt / 2 }); } catch (_) { halved = null; } }
  } catch (_) { result = null; }
  const assessment = assessModel(model, { validation, result, halvedResult: halved, comparison: result ? compareEmpiricalData(model, result) : null });
  const c = critiqueFacts(model, { assessment, result, dominance: critiqueDominance(model, result) });
  if (args.format === 'json') {
    return asJson({ name: model.name || 'model', sections: c.sections, findings: c.findings, checked: c.checked, notChecked: c.notChecked, facts: c.facts });
  }
  const lines = [`Design review of "${model.name || 'model'}" against the system dynamics method: ${c.findings.length} finding${c.findings.length === 1 ? '' : 's'}.`, ''];
  // Only sections with findings are listed, then what was checked and clear.
  // Nothing is said about sections the app could not check.
  for (const sec of c.sections) {
    const items = c.findings.filter(f => f.section === sec.key);
    if (items.length === 0) continue;
    lines.push(`${sec.title} (${sec.question})`);
    lines.push(...items.map(f => `- [${f.id}] ${f.message}`));
  }
  if (c.findings.length === 0) lines.push('No findings.');
  if (c.checked.length > 0) {
    lines.push('', 'Checked and clear:');
    lines.push(...c.checked.map(x => `- ${(c.sections.find(sec => sec.key === x.section) || {}).title || x.section}: ${x.text}`));
  }
  if (c.facts.omitted) lines.push('', `and ${c.facts.omitted} more findings, lowest priority, not listed.`);
  lines.push(
    '',
    'Say only what is listed above. Do not say anything else was checked or is sound.',
    '',
    'To write the design review: give at most five short plain-English paragraphs, most important first, each beginning with the finding ids it rests on in square brackets. Say what to look at and why it matters under the method. Use only these findings, and only the numbers and names they state, in the model\'s own variable names; a section that is not listed was not reported on, so do not call it sound or fine. Do not invent numbers, variables, causes or fixes.',
  );
  return lines.join('\n');
}

export async function checkApproach(args, folder) {
  const model = await modelFrom(args, folder);
  const { errors } = validationReport(model);
  let result = null;
  let runNote = 'Not run (the model has errors), so this is from structure only.';
  if (!errors.length) {
    try { result = runOnce(model, runConfig(model, args)); runNote = null; }
    catch (e) { runNote = `Not run (${e.message}), so this is from structure only.`; }
  }
  const a = analyseApproach(model, result);
  const mark = { loop: 'Points to Loop', excel: 'Points to a spreadsheet', neutral: 'Note' };
  return [
    `${a.headline}. ${a.summary}`,
    ...(runNote ? [runNote] : []),
    '',
    'Why:',
    ...a.reasons.map(r => `- ${mark[r.favours]}: ${r.text}`),
    ...(a.suggestions.length ? ['', 'To get more from system dynamics:', ...a.suggestions.map(s => `- ${s}`)] : []),
  ].join('\n');
}

// ── Explain the model ───────────────────────────────────────────────────────

// "How does this work?" — the assembled answer about a model's STRUCTURE,
// for an assistant that has been handed a model and needs to understand it
// before it can say anything sensible about it.
//
// The facts come from Loop's own engine (src/engine/modelExplanation.js),
// so the answer cannot disagree with the model. This is the same
// discipline the app's AI analysis follows: the AI narrates what the
// engine derived, and never infers a mechanism of its own.
//
// `element` names a variable or a sub-model, by name. Names are matched
// case-insensitively; a name that matches more than one element is
// reported rather than guessed at.

function findElement(model, name) {
  const wanted = String(name || '').trim().toLowerCase();
  if (!wanted) return null;
  const hits = [];
  for (const [kind, list] of [
    ['stock', model.stocks], ['flow', model.flows], ['auxiliary', model.auxiliaries],
    ['constant', model.constants], ['tableFunction', model.tableFunctions],
  ]) {
    for (const v of list || []) {
      if (String(v.name || '').toLowerCase() === wanted) hits.push({ id: v.id, kind, name: v.name });
    }
  }
  for (const sm of model.subModels || []) {
    if (String(sm.name || '').toLowerCase() === wanted) hits.push({ id: sm.id, kind: 'subModel', name: sm.name });
  }
  if (hits.length === 1) return hits[0];
  if (hits.length > 1) return { ambiguous: hits };
  return null;
}

function explainTreeLines(node, indent = 0, lines = []) {
  const pad = ' '.repeat(indent);
  const flags = [];
  if (node.cycle) flags.push('(feedback loop - already shown above)');
  if (node.truncated) flags.push('(expansion stopped here)');
  if (node.parseError) flags.push(`(could not be read: ${node.parseError})`);
  const units = node.units ? `, ${node.units}` : '';
  lines.push(`${pad}${node.name} - ${node.kind}${units}${flags.length ? ' ' + flags.join(' ') : ''}`);
  if (node.source && node.source.label !== 'Value') {
    lines.push(`${pad}  ${node.source.label}: ${node.source.text}`);
  } else if (node.source) {
    lines.push(`${pad}  = ${node.source.text}`);
  }
  for (const child of node.children || []) explainTreeLines(child, indent + 2, lines);
  for (const f of node.inflows || []) { lines.push(`${pad}  + inflow`); explainTreeLines(f, indent + 2, lines); }
  for (const f of node.outflows || []) { lines.push(`${pad}  - outflow`); explainTreeLines(f, indent + 2, lines); }
  return lines;
}

export async function explain(args, folder) {
  const model = await modelFrom(args, folder);
  const { errors } = validationReport(model);
  const target = findElement(model, args.element);

  if (!target) {
    const names = [
      ...(model.stocks || []), ...(model.flows || []), ...(model.auxiliaries || []),
      ...(model.constants || []), ...(model.subModels || []),
    ].map(v => v.name).filter(Boolean);
    return `No element called "${args.element}". The model has: ${names.join(', ')}`;
  }
  if (target.ambiguous) {
    return `More than one element is called "${args.element}": ${target.ambiguous.map(h => `${h.name} (${h.kind})`).join(', ')}. Name it more precisely.`;
  }

  if (target.kind === 'subModel') {
    const s = explainSubModel(model, target.id);
    if (!s) return `No sub-model called "${args.element}".`;
    if (args.format === 'json') {
      return asJson({ ok: true, kind: 'subModel', name: s.name, ...s });
    }
    const lines = [
      `${s.name} - a sub-model with ${s.memberCount} members.`,
      '',
      'What it holds:',
      ...s.members.map(m => `- ${m.name} (${m.kind})`),
      '',
      'What it takes in from outside:',
      ...(s.boundary.inputs.length
        ? s.boundary.inputs.map(i => `- ${i.name} (${i.kind}, via ${i.via})`)
        : ['- nothing - it is self-contained']),
      '',
      'What it feeds to the outside:',
      ...(s.boundary.outputs.length
        ? s.boundary.outputs.map(o => `- ${o.name} (${o.kind}, via ${o.via})`)
        : ['- nothing - nothing outside uses it']),
      '',
      s.interface === 'declared'
        ? `Interface: declared - ${s.ports.length} port(s).`
        : 'Interface: open - grouping only; the boundary above is worked out from the equations.',
    ];
    if (s.interface === 'declared') {
      for (const [kind, title] of [['in', 'Input ports'], ['out', 'Output ports'], ['flow', 'Flow ports']]) {
        const list = s.ports.filter(p => p.port === kind);
        if (list.length) lines.push(`${title}: ${list.map(p => `${p.name}${p.units ? ` (${p.units})` : ''}`).join(', ')}`);
      }
      if (s.interfaceIssues.length) {
        lines.push('', 'Boundary warnings:', ...s.interfaceIssues.map(i => `- ${i.message}`));
      }
    }
    if (s.stocks.length) {
      lines.push('', 'How it accumulates:');
      for (const st of s.stocks) {
        lines.push(`- ${st.name}: in ${st.inflows.map(f => f.name).join(', ') || '-'}, out ${st.outflows.map(f => f.name).join(', ') || '-'}`);
      }
    }
    if (s.loops.length) {
      lines.push('', 'Feedback loops it sits in:');
      for (const l of s.loops) lines.push(`- ${l.type === 'R' ? 'Reinforcing' : 'Balancing'}: ${l.members.join(' -> ')}`);
    }
    lines.push('', `Evidence: ${s.evidenceCoverage.backed} of ${s.evidenceCoverage.total} members backed.`);
    return lines.join('\n');
  }

  const e = explainVariable(model, target.id);
  if (!e) return `No element called "${args.element}".`;

  if (args.format === 'json') {
    return asJson({ ok: true, kind: e.kind, name: e.name, ...e });
  }

  const lines = [
    `${e.name} - ${e.kind}${e.units ? `, ${e.units}` : ''}.`,
    ...(e.description ? [e.description] : []),
    '',
    'How it is calculated:',
    ...explainTreeLines(e.derivation, 2),
  ];
  if (e.loops.length) {
    lines.push('', 'Feedback loops it sits in:');
    for (const l of e.loops) lines.push(`- ${l.type === 'R' ? 'Reinforcing' : 'Balancing'}: ${l.members.join(' -> ')}`);
  }
  const usedBy = e.references.filter(r => r.via !== 'goal' && r.via !== 'referenceMode');
  if (usedBy.length) {
    lines.push('', 'Used by:');
    for (const r of usedBy) lines.push(`- ${r.name} (via ${r.via})`);
  }
  if (e.goals.length) {
    lines.push('', 'Goals:');
    for (const g of e.goals) lines.push(`- ${g.label || g.variable} - ${g.metric} ${g.operator} ${g.target}`);
  }
  if (e.backing.length) {
    lines.push('', 'Evidence:');
    for (const b of e.backing) {
      lines.push(`- ${b.recordType === 'evidence' ? 'Evidence' : 'Assumption'} ${b.name}: ${b.detail}${b.contested ? ' (contested)' : ''}${b.source ? ` - ${b.source}` : ''}`);
    }
  }
  if (errors.length) lines.push('', `Note: the model has ${errors.length} validation error(s), so some of this may not run.`);
  return lines.join('\n');
}

// ── Fit to data ────────────────────────────────────────────────────────────

const NO_DATA = 'No data is attached to any variable. To compare the model with real data, add an "evidence" record with type "data" and "dataPoints": [{ "time", "value" }, …], plus a "backingLinks" entry { "recordType": "evidence", "recordId": <evidence id>, "targetType": "stock" | "flow" | "variable", "targetId": <variable id> }.';

function skippedLine(model) {
  const skipped = subscriptedTargets(model);
  return skipped.length ? [`Not compared: ${skipped.map(s => s.label || s.name).join(', ')} (the data is on the whole variable; record it against an element or say it is a sum/mean).`] : [];
}

export function fitReport(model, result) {
  const fit = compareEmpiricalData(model, result);
  if (!fit.comparisons.length) return [gatherTargets(model).length ? 'None of the attached data could be compared.' : NO_DATA, ...skippedLine(model)].join('\n');
  const overall = overallFit(fit.comparisons);
  return [
    overall.sentence,
    ...fit.comparisons.map(c => `- ${c.name}: ${variableFitWords(c)} (RMSE ${fmt(c.rmse)}, R² ${c.r2 == null ? '—' : c.r2.toFixed(2)}, ${c.count} points)`),
    ...skippedLine(model),
  ].join('\n');
}

// The fit as data: the overall verdict and the per-variable metrics.
export function fitData(model, result, changes = []) {
  const fit = compareEmpiricalData(model, result);
  const overall = fit.comparisons.length ? overallFit(fit.comparisons) : null;
  return {
    ok: true,
    model: { name: model.name || 'model' },
    changes,
    hasData: gatherTargets(model).length > 0,
    overall: overall ? { gap: overall.gap, verdict: overall.verdict, sentence: overall.sentence } : null,
    comparisons: fit.comparisons.map(c => {
      const gap = typicalGap(c);
      return {
        name: c.name, label: c.label || c.name, variableId: c.variableId,
        element: c.element ?? null, aggregate: c.aggregate ?? null,
        rmse: c.rmse, mae: c.mae, mape: c.mape, r2: c.r2, count: c.count,
        gap, verdict: gapVerdict(gap),
      };
    }),
    skipped: subscriptedTargets(model).map(s => s.label || s.name),
  };
}

export async function checkFit(args, folder) {
  const original = await modelFrom(args, folder);
  const validation = validationReport(original);
  if (validation.errors.length) return notRun(args, original, validation);
  const { model, changes } = withSet(original, args.set);
  const result = runOnce(model, runConfig(model, args));
  if (args.format === 'json') return asJson(fitData(model, result, changes));
  return [...changedLine(changes), fitReport(model, result)].join('\n');
}

export async function calibrate(args, folder) {
  const model = await modelFrom(args, folder);
  const validation = validationReport(model);
  if (validation.errors.length) return notRun(args, model, validation);
  if (!gatherTargets(model).length) {
    return args.format === 'json'
      ? asJson({ ok: false, model: { name: model.name || 'model' }, reason: 'no-data', message: NO_DATA })
      : NO_DATA;
  }
  const wanted = Array.isArray(args.constants) ? args.constants : [];
  if (!wanted.length) throw new ToolError('Name the constants to adjust in `constants`, e.g. ["advertising_effect", "word_of_mouth"]. Only adjust values you are genuinely unsure of.');
  const overridable = listFittableParameters(model);
  const specs = [];
  for (const w of wanted) {
    const v = overridable.find(o => o.name === w || o.id === w);
    if (!v) throw new ToolError(`No constant or starting value called "${w}". Available: ${overridable.map(o => o.name).join(', ')}.`);
    const own = (model.constants || []).find(c => c.id === v.baseId);
    const range = args.ranges?.[w];
    if (range !== undefined) {
      const [lo, hi] = Array.isArray(range) ? range.map(Number) : [NaN, NaN];
      if (!(Array.isArray(range) && range.length === 2 && Number.isFinite(lo) && Number.isFinite(hi) && lo < hi)) {
        throw new ToolError(`The range for "${w}" must be two numbers [min, max] with min below max (got ${JSON.stringify(range)}).`);
      }
    }
    const b = Array.isArray(range) && range.length === 2 ? { min: Number(range[0]), max: Number(range[1]) }
      : own?.min != null && own?.max != null ? { min: Number(own.min), max: Number(own.max) }
      : defaultSearchBounds(v.value);
    specs.push({ id: v.id, name: v.name, was: v.value, ...b });
  }
  const config = { ...model.experimentDefaults, ...runConfig(model, args) };
  const before = compareEmpiricalData(model, runOnce(model, config));
  const deadline = Date.now() + CALIBRATION_BUDGET_MS;
  const outcome = await calibrateModel(model, specs.map(({ id, min, max }) => ({ id, min, max })), config, {
    maxEvaluations: 500, restarts: 3, seed: 42, isCancelled: () => Date.now() > deadline,
  });
  if (!outcome?.bestParams || !Object.keys(outcome.bestParams).length) {
    const message = 'The search found no usable values (every run failed). Check the model runs, and that the ranges make sense.';
    return args.format === 'json'
      ? asJson({ ok: false, model: { name: model.name || 'model' }, reason: 'no-usable-values', message })
      : message;
  }
  const constants = specs.map(s => ({
    id: s.id, name: s.name,
    was: Number(s.was), now: Number(outcome.bestParams[s.id]),
    min: s.min, max: s.max,
  }));
  const gaps = outcome.comparisons.map(c => {
    const b = before.comparisons.find(x => x.variableId === c.variableId);
    const beforeGap = b ? typicalGap(b) : null;
    const afterGap = typicalGap(c);
    return {
      name: c.name, variableId: c.variableId,
      before: beforeGap, after: afterGap,
      beforeText: formatGap(beforeGap), afterText: formatGap(afterGap),
    };
  });
  const improved = outcome.improved !== false;
  const atBounds = (outcome.atBounds || []).map(id => specs.find(s => s.id === id)?.name || id);
  // Nothing beat the current values: never save "fitted" values that are the
  // same as the model, and never describe them as a better fit.
  const { model: fitted } = applyOverrides(model, outcome.bestParams);
  const savedText = args.saveAs && improved ? await save({ name: args.saveAs, model: fitted }, folder) : null;
  if (args.format === 'json') {
    return asJson({
      ok: true,
      model: { name: model.name || 'model' },
      constants,
      improved,
      atBounds,
      converged: !!outcome.converged,
      gaps,
      skipped: outcome.subscriptedTargetsSkipped || [],
      savedAs: savedText ? args.saveAs : null,
      savedMessage: savedText,
      modelChanged: !!savedText,
      note: 'A close fit shows these values are consistent with the data, not that they are right — check they are believable before relying on them.',
    });
  }
  if (!improved) {
    const lines = ['No better values found in these ranges: the model as it stands fits at least as well, so it has not been changed.',
      '', 'Searched:', ...specs.map(s => `- ${s.name}: ${fmt(s.min)} to ${fmt(s.max)} (now ${fmt(s.was)})`),
      '', 'Typical gap from the data:', ...gaps.map(g => `- ${g.name}: ${g.beforeText}`),
      '', 'Try widening a range with `ranges`, adding another constant that may be wrong, or check whether the data and the variable it is attached to really measure the same thing.'];
    return lines.join('\n');
  }
  const lines = ['Best values found:', ...constants.map(s => `- ${s.name}: ${fmt(s.was)} → ${fmt(s.now)} (searched ${fmt(s.min)} to ${fmt(s.max)})`)];
  if (atBounds.length) lines.push(`${atBounds.join(', ')} ended at the edge of the searched range, so a wider range (\`ranges\`) might fit better.`);
  if (!outcome.converged) lines.push('The search ran out of runs before settling, so these are the best found, not necessarily the best possible.');
  lines.push('', 'Typical gap from the data:', ...gaps.map(g => `- ${g.name}: ${g.beforeText} → ${g.afterText}`));
  if (outcome.subscriptedTargetsSkipped?.length) lines.push(`Not matched (no element chosen): ${outcome.subscriptedTargetsSkipped.join(', ')}.`);
  lines.push('', 'A close fit shows these values are consistent with the data, not that they are right — check they are believable before relying on them.');
  if (savedText) {
    lines.push('', savedText);
  } else {
    lines.push('', 'The model has not been changed. To keep these values, call loop_calibrate again with saveAs, or set them in the model and save it.');
  }
  return lines.join('\n');
}

// ── Saving ─────────────────────────────────────────────────────────────────

export function safeFileName(name) {
  const cleaned = String(name || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  return cleaned || 'Untitled model';
}

// JSON.stringify silently turns NaN/Infinity into null — find them first
// (Loop's own Export JSON refuses them for the same reason).
export function nonFinitePaths(value, at = '') {
  if (typeof value === 'number') return Number.isFinite(value) ? [] : [at || '(root)'];
  if (Array.isArray(value)) return value.flatMap((v, i) => nonFinitePaths(v, `${at}[${i}]`));
  if (value && typeof value === 'object') return Object.entries(value).flatMap(([k, v]) => nonFinitePaths(v, at ? `${at}.${k}` : k));
  return [];
}

// Scenarios saved with a model become Loop's saved scenarios on import
// (src/db/scenarioTransfer.js), which key their values by variable id; the
// assistant may write names, so they're turned into ids here.
export function scenariosForFile(model, scenarios) {
  if (!Array.isArray(scenarios)) throw new ToolError('`scenarios` must be a list of { "name", "description", "overrides": { name: value } }.');
  return scenarios.map(sc => {
    if (!sc?.name) throw new ToolError('Each scenario needs a name.');
    const { overrides } = resolveSet(model, sc.overrides ?? sc.set ?? {});
    if (!Object.keys(overrides).length) throw new ToolError(`Scenario "${sc.name}" doesn't change anything; give it at least one value in "overrides".`);
    return { name: String(sc.name), description: String(sc.description || ''), overrides };
  });
}

// The model already in the folder that a save is a version of: the file
// with the same name, else a file holding a model of the same name (an
// assistant that read "walk.json" will save it under the model's own name).
async function findExistingModel(folder, fileName, modelName) {
  const tryRead = async file => {
    try {
      const full = resolveInFolder(folder, file);
      if ((await stat(full)).size > MAX_FILE_BYTES) return null;
      return normaliseModelInput(await readFile(full, 'utf8'));
    } catch { return null; }
  };
  const same = await tryRead(fileName);
  if (same) return { file: fileName, model: same };
  let entries = [];
  try { entries = (await readdir(folder)).filter(f => f.toLowerCase().endsWith('.json')).slice(0, 200); } catch { return null; }
  for (const file of entries) {
    const m = await tryRead(file);
    if (m && modelName && m.name === modelName) return { file, model: m };
  }
  return null;
}

export async function save(args, folder) {
  const model = normaliseModelInput(args.model);
  if (isNewerFormat(model)) {
    return `Not saved — this model comes from a newer version of Loop (file format ${fileFormatVersion(model)}) than this server reads (${MODEL_FORMAT_VERSION}), and saving it here could lose what this server does not understand. Update the server first: Loop → Model Library → Connect AI app.`;
  }
  // The format version this file needs (modelFormat.js).
  model[FORMAT_FIELD] = MODEL_FORMAT_VERSION;
  const name = String(args.name || model.name || '').trim();
  if (!name) throw new ToolError('Give the model a name.');
  model.name = name;
  if (args.description != null) model.description = String(args.description);
  if (model.scenarios != null) model.scenarios = scenariosForFile(model, model.scenarios);
  const bad = nonFinitePaths(model);
  if (bad.length) return `Not saved — these values aren't real numbers (NaN or infinite): ${bad.slice(0, 8).join(', ')}.`;
  const { errors, warnings, text } = validationReport(model);
  if (errors.length && !args.allowErrors) {
    return `Not saved — the model has errors. Fix them (or pass allowErrors: true to save a work in progress).\n${text}`;
  }
  await mkdir(folder, { recursive: true });
  const base = safeFileName(name);
  // The file already saved under this name, if any. Saving over it, or
  // beside it as a copy, is where an assistant that rewrote the whole model
  // JSON loses what it did not understand — the evidence, the tests, the
  // canvas layout — so the two are compared first.
  const existing = await findExistingModel(folder, `${base}.json`, name);
  const previous = existing?.model || null;
  const lost = previous ? whatWouldBeLost(previous, model) : [];
  const overwritesIt = args.overwrite && existing?.file === `${base}.json`;
  if (overwritesIt && lost.length && !args.allowLoss) {
    return `Not saved — this would overwrite "${existing.file}" and lose ${lost.join(', ')}. To change part of a model, use loop_edit_model, which keeps everything else. If losing them is intended, pass allowLoss: true.`;
  }
  let file = `${base}.json`;
  if (!args.overwrite) {
    for (let k = 2; ; k++) {
      try { await stat(path.join(folder, file)); file = `${base} (${k}).json`; } catch { break; }
    }
  }
  // Saving over a file exported from Loop keeps its link to that model.
  if (overwritesIt && !model[SOURCE_MODEL_FIELD] && previous?.[SOURCE_MODEL_FIELD]) model[SOURCE_MODEL_FIELD] = previous[SOURCE_MODEL_FIELD];
  // AI-written models are marked as unreviewed provenance. A model exported
  // from Loop (sourceModelId) and saved here unchanged is the user's own, not
  // AI-generated: only items that carry an explicit basis field are stamped
  // for such a file. Existing provenance entries are always preserved.
  const exportedFromLoop = !!model[SOURCE_MODEL_FIELD];
  const savedModel = withChangeProvenance({
    source: previous, model, feature: 'mcp', review: 'unreviewed', defaultBasis: 'unknown',
    stampMissing: !exportedFromLoop,
  });
  const full = resolveInFolder(folder, file);
  // Replacing a file keeps the previous version beside it, as loop_edit_model
  // does, so an overwrite (even with allowLoss) can be undone.
  let backedUp = false;
  if (overwritesIt) {
    try { await copyFile(full, `${full}.bak`); backedUp = true; } catch { /* nothing to back up */ }
  }
  await writeFile(full, `${JSON.stringify(savedModel, null, 2)}\n`, 'utf8');
  const status = errors.length
    ? `with ${errors.length} error${errors.length === 1 ? '' : 's'} (Loop will offer to import it anyway, but it won't run until they're fixed)`
    : warnings.length ? `with ${warnings.length} warning${warnings.length === 1 ? '' : 's'}` : 'with no errors or warnings';
  const lossNote = lost.length && !overwritesIt
    ? `\nNote: compared with the existing "${existing.file}", this copy is missing ${lost.join(', ')}. If that was not intended, use loop_edit_model on "${existing.file}" instead, which keeps everything it does not change.`
    : '';
  const backupNote = backedUp ? `\nThe previous version is kept as ${path.basename(full)}.bak.` : '';
  return `Saved "${name}" as ${full} ${status}.${backupNote}\nTo open it in Loop: loop_open_in_app with file "${file}", or Model Library → + New Model → Import JSON → choose "${file}".${lossNote}`;
}

// ── Opening in Loop ────────────────────────────────────────────────────────

export const DEFAULT_APP_URL = 'https://loop.simmodlr.app';
// Comfortably under what browsers accept in a URL (Chrome: 2 MB).
export const MAX_LINK_CHARS = 1_500_000;

// A local page that sends the browser on to the import link. Going through a
// file, rather than passing the link to the OS, avoids Windows' 8,191
// character command-line limit; the model stays in the URL fragment, which
// the browser never sends to a server.
export function redirectPage(link, name) {
  const safe = JSON.stringify(link).replace(/</g, '\\u003c');
  const title = String(name || 'model').replace(/[<>&"]/g, '');
  return `<!doctype html>\n<meta charset="utf-8">\n<title>Opening ${title} in Loop…</title>\n<p>Opening ${title} in Loop… If nothing happens, <a id="go">click here</a>.</p>\n<script>const u=${safe};document.getElementById('go').href=u;location.replace(u);</script>\n`;
}

export function openWithSystem(file) {
  const [cmd, cmdArgs] = process.platform === 'win32' ? ['explorer.exe', [file]]
    : process.platform === 'darwin' ? ['open', [file]]
    : ['xdg-open', [file]];
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, cmdArgs, { detached: true, stdio: 'ignore', windowsHide: true });
    child.once('error', reject);
    child.once('spawn', () => { child.unref(); resolve(); });
  });
}

/**
 * Opens a model file in Loop, in the browser, through an "open in Loop"
 * link (src/shared/importLink.js). A file exported from Loop carries its
 * model's id, and Loop then offers to update that model. `deps` is for
 * tests: { openFile(path), tempDir, appUrl }.
 */
export async function openInApp(args, folder, deps = {}) {
  if (!args.file) throw new ToolError('Give the `file` to open (a model in your Loop models folder). Save a new model with loop_save_model first.');
  const model = await readModelFile(folder, args.file);
  takeNotices();
  if (isNewerFormat(model)) {
    throw new ToolError(`Not opened — this model comes from a newer version of Loop (file format ${fileFormatVersion(model)}) than this server reads (${MODEL_FORMAT_VERSION}). Import the file in Loop instead.`);
  }
  const name = model.name || path.basename(args.file, '.json');
  const targetId = args.asNew ? null : (model[SOURCE_MODEL_FIELD] || null);
  const { errors } = validateModel(model);
  const appUrl = deps.appUrl || process.env.LOOP_APP_URL || DEFAULT_APP_URL;
  const link = await buildImportLink({ ...model, name }, { baseUrl: appUrl, targetId });
  if (link.length > MAX_LINK_CHARS) {
    return `"${name}" is too large to open with a link. Import the file in Loop instead: Model Library → + New Model → Import JSON → choose "${args.file}".`;
  }
  const dir = deps.tempDir || path.join(os.tmpdir(), 'loop-mcp');
  await mkdir(dir, { recursive: true });
  const page = path.join(dir, 'open-in-loop.html');
  await writeFile(page, redirectPage(link, name), 'utf8');
  // LOOP_MCP_NO_BROWSER=1 (tests, headless setups) writes the page without opening it.
  const opener = deps.openFile || (process.env.LOOP_MCP_NO_BROWSER === '1' ? () => { throw new Error('disabled'); } : openWithSystem);
  let opened = true;
  try { await opener(page); } catch { opened = false; }
  const lines = [
    opened ? `Opened "${name}" in Loop in the browser.` : `Couldn't open the browser. Ask the person to open this file in their browser: ${page}`,
    targetId
      ? 'Loop shows a preview. Because the file was exported from Loop, the person can choose "Update" to replace that model (the current one is kept in its version history first) or save it as a new model.'
      : 'Loop shows a preview, and the person chooses "Save to my models" to add it to their library.',
    'The person must be signed in to Loop in that browser; the model goes straight from this computer to the browser and is not sent anywhere else.',
  ];
  if (errors.length) lines.push(`Note: the model has ${errors.length} validation error${errors.length === 1 ? '' : 's'}; Loop will save it but it won't run until they're fixed.`);
  return lines.join('\n');
}

// ── Editing ────────────────────────────────────────────────────────────────

/**
 * Applies named operations to a model (see edit.js) and saves the result.
 *
 * With `file`, the file is edited in place and the previous version kept
 * beside it as "<name>.json.bak" (not a .json, so it is not listed as a
 * model); with `saveAs`, the result goes to a new file instead and the
 * original is untouched. With an inline `model`, the edited model is
 * returned. Either way only what the operations name changes.
 *
 * An edit that would introduce validation errors the model did not have
 * is refused unless `allowErrors` is set: a model that ran before the edit
 * should run after it.
 */
export async function editModel(args, folder) {
  const model = await modelFrom(args, folder);
  if (isNewerFormat(model)) {
    takeNotices();
    throw new ToolError(`Not changed — this model comes from a newer version of Loop (file format ${fileFormatVersion(model)}) than this server reads (${MODEL_FORMAT_VERSION}), so editing it here could lose what this server does not understand. Update the server first: Loop → Model Library → Connect AI app.`);
  }
  let result;
  try { result = applyEdits(model, args.operations); }
  catch (e) { if (e instanceof EditError) throw new ToolError(e.message); throw e; }
  const stamped = withChangeProvenance({
    source: model, model: result.model, feature: 'mcp', review: 'unreviewed', defaultBasis: 'unknown',
    basis: result.provenance,
  });
  const edited = { ...stamped, [FORMAT_FIELD]: MODEL_FORMAT_VERSION };
  const bad = nonFinitePaths(edited);
  if (bad.length) throw new ToolError(`Not changed — these values aren't real numbers (NaN or infinite): ${bad.slice(0, 8).join(', ')}.`);

  const before = new Set(validateModel(model).errors);
  const after = validationReport(edited);
  const introduced = after.errors.filter(e => !before.has(e));
  const lines = ['Changes:', ...result.log.map(l => `- ${l}`)];
  if (introduced.length && !args.allowErrors) {
    return [`Not saved — these edits would introduce ${introduced.length} error${introduced.length === 1 ? '' : 's'} the model did not have:`,
      ...introduced.map(e => `- ${e}`), '', 'Fix the operations, or pass allowErrors: true to save a work in progress.'].join('\n');
  }
  lines.push('', after.errors.length
    ? `The model has ${after.errors.length} error${after.errors.length === 1 ? '' : 's'}${introduced.length ? '' : ' (it had them before these edits)'}:\n${after.errors.map(e => `- ${e}`).join('\n')}`
    : `No errors.${after.warnings.length ? ` ${after.warnings.length} warning${after.warnings.length === 1 ? '' : 's'} (loop_validate_model lists them).` : ''}`);

  if (args.model != null && !args.saveAs) {
    lines.push('', 'Edited model:', JSON.stringify(edited));
    return lines.join('\n');
  }
  await mkdir(folder, { recursive: true });
  if (args.saveAs) {
    const base = safeFileName(args.saveAs);
    let file = `${base}.json`;
    for (let k = 2; ; k++) {
      try { await stat(path.join(folder, file)); file = `${base} (${k}).json`; } catch { break; }
    }
    const full = resolveInFolder(folder, file);
    await writeFile(full, `${JSON.stringify({ ...edited, name: edited.name || base }, null, 2)}\n`, 'utf8');
    lines.push('', `Saved as ${full}. The original is unchanged.`);
    return lines.join('\n');
  }
  const full = resolveInFolder(folder, args.file);
  await copyFile(full, `${full}.bak`);
  await writeFile(full, `${JSON.stringify(edited, null, 2)}\n`, 'utf8');
  lines.push('', `Saved ${full}. The previous version is kept as ${path.basename(full)}.bak.`);
  return lines.join('\n');
}

// ── Assessing ──────────────────────────────────────────────────────────────
//
// Four separate verdicts over a model, from the app's own assessor
// (src/engine/assessModel.js): does it run and hang together (Sound), did the
// behaviour survive the step size (Robust), is anything behind the numbers
// (Substantiated), can a reader follow the formulas (Readable). No score, and
// "not checked" is never reported as a pass.
//
// The conclusion test is opt-in because it re-runs the model once per unbacked
// constant (up to 8 runs): it asks whether the answer moves when a number with
// nothing behind it moves 10%.
export async function assess(args, folder) {
  const original = await modelFrom(args, folder);
  const validation = validationReport(original);
  if (validation.errors.length) return notRun(args, original, validation);

  const { model, changes } = withSet(original, args.set);
  const config = runConfig(model, args);
  const result = runOnce(model, config);

  // DT convergence: the same model at half the step. A model too large to run
  // twice simply goes unchecked on this one, rather than failing the tool.
  let halved = null;
  const dt = runDt(model, config);
  if (dt > 0) {
    try {
      halved = runOnce(model, { ...config, dt: dt / 2 });
    } catch (_) {
      halved = null;
    }
  }

  let flipVariants = [];
  let flipNote = null;
  let flipScope = null;
  if (args.conclusionTest) {
    const candidates = conclusionFlipCandidates(model, { maxRuns: 8 });
    flipScope = conclusionTestScope(model, candidates);
    if (candidates.length === 0) {
      flipNote = (model.constants || []).length === 0
        ? 'The model has no constants, so there is nothing unbacked to move.'
        : flipScope.unbacked === 0
        ? 'Every constant is backed, so there is nothing unbacked to move.'
        : `None of the ${flipScope.unbacked} unbacked constant${flipScope.unbacked === 1 ? '' : 's'} could be moved${flipScope.subscripted ? ` (${flipScope.subscripted} subscripted, which the test does not vary yet)` : ''}, so the conclusion test did not run.`;
    }
    flipVariants = candidates
      .map(c => {
        try {
          return { ...c, result: runOnce(c.model, config) };
        } catch (_) {
          return null;
        }
      })
      .filter(Boolean);
  }

  const comparison = compareEmpiricalData(model, result);
  const assessment = assessModel(model, { validation, result, halvedResult: halved, flipVariants, comparison });

  if (args.format === 'json') {
    return asJson({
      name: model.name || 'model',
      verdicts: Object.fromEntries(
        Object.entries(assessment.verdicts).map(([key, v]) => [key, { state: v.state, headline: v.headline }]),
      ),
      findings: assessment.findings.slice(0, 40).map(f => ({
        id: f.id, dimension: f.dimension, severity: f.severity, message: f.message,
      })),
      conclusionTest: args.conclusionTest ? {
        ran: flipVariants.length,
        constantsMoved: new Set(flipVariants.map(v => v.variableId)).size,
        unbacked: flipScope.unbacked,
        subscriptedSkipped: flipScope.subscripted,
        note: flipNote,
      } : null,
      warnings: validation.warnings.length,
    });
  }

  const lines = [
    `Assessed "${model.name || 'model'}".`,
    ...changedLine(changes),
    '',
    ...['sound', 'robust', 'substantiated', 'readable'].map(key => {
      const v = assessment.verdicts[key];
      const title = `${key[0].toUpperCase()}${key.slice(1)}`;
      return v?.state === 'unknown' ? `${title}: not checked — ${v.headline}` : `${title}: ${v.headline}`;
    }),
  ];

  const problems = assessment.findings.filter(f => f.severity === 'problem').slice(0, 12);
  if (problems.length) lines.push('', 'Problems:', ...problems.map(f => `- ${f.message}`));
  const worthALook = assessment.findings.filter(f => f.severity !== 'problem').slice(0, 12);
  if (worthALook.length) lines.push('', 'Worth a look:', ...worthALook.map(f => `- ${f.message}`));
  if (!problems.length && !worthALook.length) lines.push('', 'Nothing to flag.');
  if (flipNote) lines.push('', flipNote);
  else if (args.conclusionTest) {
    const moved = new Set(flipVariants.map(v => v.variableId)).size;
    const left = flipScope.unbacked - moved;
    lines.push('', [
      `Moved ${moved} of ${flipScope.unbacked} unbacked constant${flipScope.unbacked === 1 ? '' : 's'} by 10% each way (${flipVariants.length} run${flipVariants.length === 1 ? '' : 's'}) and compared the answer with the model as it stands.`,
      left > 0 ? `${left} ${left === 1 ? 'was' : 'were'} not moved${flipScope.subscripted ? ` (${flipScope.subscripted} subscripted, which the test does not vary yet)` : ''}; the test stops at 8 runs.` : null,
    ].filter(Boolean).join(' '));
  }
  return lines.join('\n');
}

// What the conclusion test could cover: every constant with no backing link
// on it, how many of those are subscripted (never moved), and which it moved.
function conclusionTestScope(model, candidates) {
  const backed = new Set((model?.backingLinks || []).filter(b => b.targetType === 'variable').map(b => b.targetId));
  const unbacked = (model?.constants || []).filter(c => c && !backed.has(c.id));
  return {
    unbacked: unbacked.length,
    subscripted: unbacked.filter(c => c.subscripts && c.subscripts.length > 0).length,
    moved: new Set(candidates.map(c => c.variableId)).size,
  };
}

// The step size check: Run Settings' "DT assessment"
// (src/engine/studyModelConvergence.js), the same study with the same budget.
// The model runs at its DT, then at half, a quarter… until the last three
// agree, and the largest DT confirmed is the suggestion. loop_assess_model's
// Robust verdict only compares DT with DT/2; this says what DT to use.
export async function checkStepSize(args, folder) {
  const original = await modelFrom(args, folder);
  const validation = validationReport(original);
  if (validation.errors.length) return notRun(args, original, validation);

  const { model, changes } = withSet(original, args.set);
  const config = runConfig(model, args);
  const study = await studyModelConvergence(model, { config, ...DT_STUDY_BUDGET });
  const ed = model.experimentDefaults || {};
  const dt = num(config.dt ?? ed.dt, 0.25);
  const tested = (study.runs || []).map(r => r.dt);
  const recommended = study.status === 'converged' && Number.isFinite(study.recommendedDt) ? study.recommendedDt : null;
  const reason = study.error || CONVERGENCE_REASON_TEXT[study.reason]
    || (study.status === 'not-converged' ? 'Halving DT again still moved the results by more than 1%.' : study.reason);

  const byId = variableIndex(model);
  const nameOf = key => {
    const m = /^(.*)\[(.*)\]$/.exec(key);
    return m ? `${byId.get(m[1])?.name || m[1]}[${m[2]}]` : byId.get(key)?.name || key;
  };
  // How far a series moved between two DTs, as a share of its largest value.
  const share = v => (v.scale > 0 ? v.maxAbsolute / v.scale : 0);
  // Every halving the study ran, even one it stopped after at the step limit.
  const halvings = halvingDifferences(study.runs, stockComparison(model));
  const stoppedAtLimit = study.reason === 'step-budget';

  if (args.format === 'json') {
    return asJson({
      name: model.name || 'model',
      status: study.status,
      reason: study.status === 'converged' ? null : reason,
      currentDt: dt,
      recommendedDt: recommended,
      testedDts: tested,
      stoppedAtStepLimit: stoppedAtLimit,
      stepLimit: DT_STUDY_BUDGET.maxTotalSteps,
      halvings: halvings.map(c => (c.compared
        ? { coarseDt: c.coarseDt, fineDt: c.fineDt, withinTolerance: c.acceptable, variable: nameOf(c.variable), relative: c.relative }
        : { coarseDt: c.coarseDt, fineDt: c.fineDt, compared: false, reason: CONVERGENCE_REASON_TEXT[c.reason] || c.reason })),
      limitingVariables: (study.limitingVariables || []).map(v => ({ variable: nameOf(v.variable), relative: share(v) })),
      tolerance: 0.01,
    });
  }

  // DTs are halvings (0.03125…): exact, not rounded like a result.
  const dtText = v => String(Number(v.toPrecision(6)));
  const pct = v => formatPercentChange(share(v));
  const lines = [`Checked the step size of "${model.name || 'model'}" (DT ${dtText(dt)}).`, ...changedLine(changes), ''];
  if (recommended !== null) {
    lines.push(`Results stabilised under refinement. Suggested DT: ${dtText(recommended)}.`);
    const first = halvings[0];
    if (recommended < dt && first?.coarseDt === dt) {
      lines.push(first.acceptable
        ? `The run's own DT (${dtText(dt)}) already agrees with half of it within 1%; ${dtText(recommended)} is the largest DT the study could confirm with three step sizes.`
        : `At the run's own DT (${dtText(dt)}) the results move by more than 1% when it is halved, so they depend on the step size.`);
    }
  } else {
    lines.push(`No DT recommendation. ${reason || 'Results did not stabilise.'}`);
    if (stoppedAtLimit) {
      lines.push(`The check allows ${DT_STUDY_BUDGET.maxTotalSteps.toLocaleString('en-US')} steps across its runs and needs at least three (DT, DT/2, DT/4: 7 times the steps of one run). A shorter stopTime, or a larger starting dt, lets it go further.`);
    }
  }
  lines.push(`Tested DTs: ${tested.map(dtText).join(', ') || 'none'}.`);
  if (halvings.length) {
    lines.push('', 'Largest change at each halving (as a share of that series\' largest value; within 1% passes):',
      ...halvings.map(c => `- DT ${dtText(c.coarseDt)} → ${dtText(c.fineDt)}: ${c.compared
        ? `${nameOf(c.variable)} ${formatPercentChange(c.relative)}${c.acceptable ? '' : ' (over 1%)'}`
        : `not compared. ${CONVERGENCE_REASON_TEXT[c.reason] || c.reason}`}`));
  }
  const limiting = study.limitingVariables || [];
  if (recommended === null && limiting.length) {
    lines.push('', `Still moving at the smallest DT: ${limiting.map(v => `${nameOf(v.variable)} (${pct(v)})`).join(', ')}.`);
  }
  lines.push('', 'This is guidance on numerical stability, not proof of absolute accuracy. Change the model\'s DT with loop_edit_model (set_run) if the person agrees.');
  return lines.join('\n');
}
