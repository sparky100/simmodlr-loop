// Pure helpers for the Describe tab (AIDesigner.jsx). Kept out of the
// component so they can be unit-tested without AIDesigner's import chain
// down to llm/apiClient.js -> db/supabase.js (same reason as
// preservedFields.js).

import { consumeLoopNameChanges, rebaseLoopNames } from '../../engine/loopPaths.js';
import { assumptionNameFromText } from '../../engine/recordName.js';
import { buildModel } from '../../engine/index.js';
import { NODE_LABELS } from '../../shared/nodeLabels.js';
import { fixEquationNames } from './equationNames.js';
import { restorePreservedFields } from './preservedFields.js';
import { backfillCausalLinks } from '../shared/equationCausalLinks.js';
import { ensureImportedModelLayout } from '../visual-designer/layoutPipeline.js';

// If the LLM names a variable "contact_rate" but writes "const_contact_rate"
// in an equation (or the other way round), fix the reference. Mutates and
// returns `model`. Applied to every generated model — the first attempt and
// the self-corrected one alike.
export function normalizeModelVars(model) {
  const allNames = new Set();
  for (const list of ['stocks', 'flows', 'auxiliaries', 'constants', 'tableFunctions']) {
    for (const v of (model[list] || [])) { if (v.name) allNames.add(v.name); }
  }
  const nameList = [...allNames];
  function fixEquation(eq) {
    return fixEquationNames(eq, nameList).equation;
  }
  // Per-element override equations get the same fixing as the main one.
  function fixExceptEquations(v) {
    if (!v.exceptEquations) return;
    for (const k of Object.keys(v.exceptEquations)) v.exceptEquations[k] = fixEquation(v.exceptEquations[k]);
  }
  for (const f of (model.flows || [])) { f.equation = fixEquation(f.equation); fixExceptEquations(f); }
  for (const a of (model.auxiliaries || [])) { a.equation = fixEquation(a.equation); fixExceptEquations(a); }
  for (const s of (model.stocks || [])) { s.initialEquation = fixEquation(s.initialEquation); fixExceptEquations(s); }
  return model;
}

export function parseModelJson(text) {
  const jsonMatch = String(text || '').match(/\{[\s\S]*\}/);
  const cleaned = jsonMatch ? jsonMatch[0] : String(text || '').replace(/```json?\n?/g, '').replace(/```/g, '').trim();
  return JSON.parse(cleaned); // throws SyntaxError — caller handles it
}

export function isEmptyModel(model) {
  return !['stocks', 'flows', 'auxiliaries', 'constants'].some(k => (model?.[k] || []).length > 0);
}

// ── Preview diff ────────────────────────────────────────────────────────────

const json = v => JSON.stringify(v ?? null);
const DIFF_KINDS = [
  ['stocks', NODE_LABELS.stock.plural], ['flows', NODE_LABELS.flow.plural],
  ['auxiliaries', NODE_LABELS.auxiliary.plural], ['constants', NODE_LABELS.constant.plural],
  ['tableFunctions', NODE_LABELS.tableFunction.plural], ['subscriptRanges', 'Subscripts'],
  ['subModels', 'Sub-models'], ['causalLinks', 'Causal links'],
  ['goals', 'Goals'], ['outputGroups', 'Output sections'],
  ['referenceModes', 'Reference modes'], ['evidence', 'Evidence'],
  ['assumptions', 'Assumptions'], ['backingLinks', 'Backing links'], ['tests', 'Tests'],
];
const FIELD_LABELS = {
  initialEquation: 'initial value', sourceStockId: 'from', destStockId: 'to',
  xyData: 'points', outputUnits: 'units', subModelId: 'sub-model',
  exceptEquations: 'per-element equations', exceptTables: 'per-element curves',
};
function changedFields(before, after) {
  return [...new Set([...Object.keys(before || {}), ...Object.keys(after || {})])]
    .filter(key => key !== 'basis' && key !== 'provenance')
    .filter(key => json(before?.[key]) !== json(after?.[key]))
    .map(key => FIELD_LABELS[key] || key);
}

// Build the exact effective proposal once. Acceptance must not repeat any
// restoration, causal-link or layout transformations.
export function prepareEffectiveProposal(candidate, source, { preserveInterviewLinks = false } = {}) {
  const { parameterGuesses: _guesses, ...modelOnly } = candidate;
  const restored = restorePreservedFields(modelOnly, source);
  // Interview may promote conceptual links before equations exist. A full
  // formulation can omit those in its JSON; equation backfill cannot
  // reconstruct a hypothesised relationship unless it is already referenced.
  // Restore only links whose endpoints still exist, without duplicating pairs.
  if (preserveInterviewLinks) {
    const ids = new Set(['stocks', 'flows', 'auxiliaries', 'constants', 'tableFunctions']
      .flatMap(key => (restored[key] || []).map(item => item.id)));
    const links = [...(restored.causalLinks || [])];
    const pairOf = link => `${link.fromId}->${link.toId}`;
    const byPair = new Map(links.map((link, index) => [pairOf(link), index]));
    for (const link of source?.causalLinks || []) {
      if (!ids.has(link.fromId) || !ids.has(link.toId)) continue;
      const pair = pairOf(link);
      if (byPair.has(pair)) {
        // The Interview's elicited polarity and linked ID are intentional.
        // Do not let a regenerated equivalent edge silently reverse them.
        links[byPair.get(pair)] = link;
      } else {
        byPair.set(pair, links.length);
        links.push(link);
      }
    }
    restored.causalLinks = links;
  }
  const withLinks = { ...restored, causalLinks: backfillCausalLinks(restored) };
  return ensureImportedModelLayout(consumeLoopNameChanges(rebaseLoopNames(source, withLinks), source || restored));
}

const ELEMENT_KEYS = ['stocks', 'flows', 'auxiliaries', 'constants', 'tableFunctions'];
const POLARITY_SIGN = { '+': '+', '-': '−', '−': '−' };
const short = (text, n = 60) => (text.length > n ? `${text.slice(0, n - 1)}…` : text);

// Readable label for an item with no name of its own (a link, a goal, a
// reference mode...), so the preview never shows a raw id such as cl_1797_22.
function itemLabel(key, item, nameOf) {
  if (item?.name) return item.name;
  const named = id => (id == null ? null : nameOf(id));
  if (key === 'causalLinks') {
    const sign = POLARITY_SIGN[item?.polarity];
    return `${named(item?.fromId) || item?.fromId || '?'} → ${named(item?.toId) || item?.toId || '?'} (${sign || 'sign unknown'})`;
  }
  if (key === 'referenceModes') {
    const v = named(item?.variableId);
    const what = item?.description || item?.trendSketch;
    if (v && what) return `${v}: ${short(what)}`;
    if (v || what) return v || short(what);
  }
  if (key === 'backingLinks') {
    const target = named(item?.targetId);
    if (target) return `Backing for ${target}`;
  }
  const text = item?.label || item?.title || item?.description || item?.statement || item?.text;
  if (typeof text === 'string' && text.trim()) return short(text.trim());
  const v = named(item?.variableId);
  if (v) return v;
  return item?.id || 'Unnamed';
}

export function diffModels(current, candidate) {
  const names = new Map();
  for (const model of [current, candidate]) {
    for (const k of ELEMENT_KEYS) for (const x of model?.[k] || []) if (x?.id != null && x?.name) names.set(x.id, x.name);
  }
  const nameOf = id => names.get(id);
  const kinds = DIFF_KINDS.map(([key, label]) => {
    const before = Array.isArray(current?.[key]) ? current[key] : [];
    const after = Array.isArray(candidate?.[key]) ? candidate[key] : [];
    const byId = new Map(before.filter(x => x?.id != null).map(x => [x.id, x]));
    const byName = new Map(before.filter(x => x?.name != null).map(x => [x.name, x]));
    // A link regenerated under a new id is still the same link: match by its ends.
    const pairOf = x => `${x?.fromId}->${x?.toId}`;
    const byPair = key === 'causalLinks' ? new Map(before.map(x => [pairOf(x), x])) : null;
    const matched = new Set(), added = [], changed = [];
    let unchanged = 0;
    for (const item of after) {
      let prev = (item?.id != null && byId.get(item.id)) || byName.get(item?.name);
      if ((!prev || matched.has(prev)) && byPair) prev = byPair.get(pairOf(item));
      if (!prev || matched.has(prev)) { added.push(itemLabel(key, item, nameOf)); continue; }
      matched.add(prev);
      const what = changedFields(prev, item).filter(f => !(byPair && f === 'id'));
      if (what.length) changed.push({ name: itemLabel(key, item, nameOf), what });
      else unchanged++;
    }
    const removed = before.filter(x => !matched.has(x)).map(x => itemLabel(key, x, nameOf));
    return { key, label, added, changed, removed, unchanged };
  });
  const collectionKeys = new Set(DIFF_KINDS.map(x => x[0]));
  const root = o => Object.fromEntries(Object.entries(o || {}).filter(([k]) => !collectionKeys.has(k) && k !== 'parameterGuesses' && k !== 'provenance'));
  const modelChanges = changedFields(root(current), root(candidate));
  const totals = kinds.reduce((t, k) => ({
    added: t.added + k.added.length, changed: t.changed + k.changed.length,
    removed: t.removed + k.removed.length,
  }), { added: 0, changed: 0, removed: 0 });
  const loopNameChanges = [...new Set([...Object.keys(current?.loopNames || {}), ...Object.keys(candidate?.loopNames || {})])]
    .filter(id => current?.loopNames?.[id] !== candidate?.loopNames?.[id])
    .map(id => ({ id, before: current?.loopNames?.[id], after: candidate?.loopNames?.[id] }));
  return { kinds, totals, modelChanges, loopNameChanges };
}

// ── Assumptions from the AI's guesses ───────────────────────────────────────

let seq = 0;
function freshId(prefix) {
  seq += 1;
  return `${prefix}_${Date.now().toString(36)}_${seq.toString(36)}`;
}

// The AI's "parameterGuesses" (values/units/structure it had to invent) as
// model assumption records, so they show up in Evidence & Assumptions
// instead of only living in the chat.
export function guessesToAssumptions(guesses) {
  const used = new Map();
  return (Array.isArray(guesses) ? guesses : [])
    .filter(g => typeof g === 'string' && g.trim())
    .map((text, i) => {
      const base = assumptionNameFromText(text, `Assumption ${i + 1}`);
      const count = (used.get(base) || 0) + 1;
      used.set(base, count);
      const name = count === 1 ? base : `${base} (${count})`;
      return { id: freshId('as'), name, text: text.trim(), contested: false, confidence: 0.5 };
    });
}

// ── Quick test run ──────────────────────────────────────────────────────────

const MAX_TEST_STEPS = 50000;

function firstBadStep(series, test) {
  for (let i = 0; i < series.length; i++) {
    const v = series[i];
    const values = v && typeof v === 'object' ? Object.values(v) : [v];
    if (values.some(test)) return i;
  }
  return -1;
}

// Runs a validated candidate once before it's shown, so a model that blows
// up (NaN/Infinity) or drives a stock negative is flagged before Accept
// rather than discovered on the Run tab. Returns
// { status: 'ok'|'issues'|'failed'|'skipped', issues: string[], message }.
export function quickTestRun(model) {
  const ed = model?.experimentDefaults || {};
  const start = Number(ed.startTime ?? 0);
  const stop = Number(ed.stopTime ?? 100);
  const dt = Number(ed.dt ?? 0.25);
  if (![start, stop, dt].every(Number.isFinite) || !(dt > 0) || !(stop > start)) {
    return { status: 'failed', issues: [], message: 'The model cannot be quick-tested: start and stop times must be finite, stop must be after start, and dt must be a positive finite number.' };
  }
  if ((stop - start) / dt > MAX_TEST_STEPS) {
    return { status: 'skipped', issues: [], message: 'Skipped the quick test run — this model has too many steps to run here.' };
  }
  let result;
  try {
    result = buildModel(model).run();
  } catch (e) {
    return { status: 'failed', issues: [], message: `The model didn't run: ${e.message}` };
  }
  const names = new Map();
  const kindOf = new Map();
  for (const [key, kind] of [['stocks', 'stock'], ['flows', 'flow'], ['auxiliaries', 'auxiliary']]) {
    for (const v of model[key] || []) { names.set(v.id, v.name); kindOf.set(v.id, kind); }
  }
  const time = result.timeAxis || [];
  const at = i => Math.round((time[i] ?? 0) * 1000) / 1000;
  const issues = [];
  for (const [id, series] of Object.entries(result.timeSeries || {})) {
    const name = names.get(id) || id;
    const bad = firstBadStep(series, v => typeof v !== 'number' || !Number.isFinite(v));
    if (bad >= 0) { issues.push(`${name} stops being a real number (NaN or infinite) at t=${at(bad)}.`); continue; }
    if (kindOf.get(id) === 'stock') {
      const neg = firstBadStep(series, v => v < -1e-9);
      if (neg >= 0) issues.push(`${name} goes negative at t=${at(neg)}.`);
    }
  }
  if (issues.length === 0) return { status: 'ok', issues: [], result, message: `Quick test run: ran from t=${start} to t=${stop} with no problems.` };
  return { status: 'issues', issues: issues.slice(0, 6), result, message: 'Quick test run found possible problems:' };
}

// ── Chat persistence ────────────────────────────────────────────────────────

const CHAT_LIMIT = 60;
export const chatStorageKey = modelId => `sd.describeChat.${modelId || 'unsaved'}`;

export function loadChat(modelId) {
  try {
    const raw = localStorage.getItem(chatStorageKey(modelId));
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter(m => m && typeof m.content === 'string') : [];
  } catch {
    return [];
  }
}

export function saveChat(modelId, messages) {
  try {
    if (!messages.length) localStorage.removeItem(chatStorageKey(modelId));
    else localStorage.setItem(chatStorageKey(modelId), JSON.stringify(messages.slice(-CHAT_LIMIT)));
  } catch {
    // Storage full or blocked — the chat just won't survive a tab switch.
  }
}
