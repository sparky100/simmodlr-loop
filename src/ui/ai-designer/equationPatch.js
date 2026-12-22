// Equations-only Describe: the AI returns a PATCH, never a model, and the app
// applies only what a patch is allowed to touch.
//
//   allowed:  a stock's initialEquation and units, a flow's or auxiliary's
//             equation and units, a constant's value, units, min and max, and a
//             missing description; plus NEW constants (an equation may not hold
//             a hard-coded number, so it needs somewhere to put it).
//   blocked:  every other field, every other element, a change to anything the
//             person already gave, and any new stock, flow, auxiliary or link.
//
// The structure, links, evidence, notes, goals, tests and layout of the model
// cannot change, because the model is rebuilt here from the source plus the
// accepted fields rather than taken from the AI. Anything the AI wanted to do
// beyond that is reported (blocked / structureProblems), not applied.

import { equationGrammarRules } from '../../llm/prompts.js';
import { elementNamingRules } from '../../llm/elementNaming.js';
import { resolveName, equationRef, equationNamesBlock, fixEquationNames, modelNames } from './equationNames.js';
import { findPlaceholders, findGivenValues, buildModelContext, isPlaceholder, realTimeUnit, transcriptBlock } from './addEquations.js';

const KIND_KEYS = [['stocks', 'stock'], ['flows', 'flow'], ['auxiliaries', 'auxiliary'], ['constants', 'constant']];

// field the patch may set -> the element field it writes, by kind.
const ALLOWED = {
  stock: { initialEquation: 'initialEquation', units: 'units', description: 'description' },
  flow: { equation: 'equation', units: 'units', description: 'description' },
  auxiliary: { equation: 'equation', units: 'units', description: 'description' },
  constant: { value: 'value', units: 'units', min: 'min', max: 'max', description: 'description' },
};
// A patch entry may also carry these without touching the model.
const NEUTRAL_KEYS = new Set(['name', 'note']);
const EQUATION_FIELDS = new Set(['initialEquation', 'equation', 'value']);
const MAX_NEW_CONSTANTS = 40;
const NEW_CONSTANT_FIELDS = ['value', 'units', 'description', 'min', 'max'];
// A name is the visible element name and may contain spaces ("Base loss
// fraction"); double quotes and line breaks cannot be written in an equation.
const VALID_NEW_NAME = /^[^"\r\n]+$/;

const blank = v => v === undefined || v === null || String(v).trim() === '';
const clip = (text, length) => {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim();
  return s.length > length ? `${s.slice(0, length - 1)}…` : s;
};

// ── The request ─────────────────────────────────────────────────────────────

function describeElement(model, element, kind, names) {
  const bits = [`- ${equationRef(element.name)} (${kind}${element.units ? `, ${element.units}` : ', units missing'})`];
  if (element.description) bits.push(`— ${clip(element.description, 140)}`);
  if (kind === 'flow') {
    bits.push(`[${names.get(element.sourceStockId) || 'outside'} → ${names.get(element.destStockId) || 'outside'}]`);
  }
  const inputs = (model.causalLinks || []).filter(l => l.toId === element.id).map(l => `${names.get(l.fromId) || l.fromId}${l.polarity ? ` (${l.polarity})` : ''}`);
  if (inputs.length) bits.push(`inputs: ${inputs.slice(0, 8).join(', ')}`);
  return bits.join(' ');
}

export function buildEquationPatchPrompt(model, { transcriptLines = [], errors = [], previous = null } = {}) {
  const names = new Map();
  for (const [key] of KIND_KEYS) for (const v of model?.[key] || []) if (v?.id) names.set(v.id, v.name);
  const todo = findPlaceholders(model);
  const given = findGivenValues(model);
  const byId = new Map(KIND_KEYS.flatMap(([key, kind]) => (model[key] || []).map(v => [v.id, { v, kind }])));

  const fill = todo.map(t => describeElement(model, byId.get(t.id).v, t.kind, names));
  const kept = given.slice(0, 150).map(g => {
    const { v, kind } = byId.get(g.id);
    const text = kind === 'constant' ? `= ${typeof v.value === 'object' ? 'per-element values' : v.value}` : `= ${clip(kind === 'stock' ? v.initialEquation : v.equation, 110)}`;
    return `- ${v.name} (${kind}${v.units ? `, ${v.units}` : ''}) ${text}`;
  });
  const context = buildModelContext(model);
  const parts = [
    `You are completing a Loop system dynamics model whose structure is already fixed. Respond ONLY with one JSON object, no preamble and no markdown fences. You may not change the structure: you are filling in numbers and equations.`,
    `Time unit: ${realTimeUnit(model) || 'not set (unitless)'}. Run: ${model?.experimentDefaults?.startTime ?? 0} to ${model?.experimentDefaults?.stopTime ?? '?'}, step ${model?.experimentDefaults?.dt ?? '?'}.`,
    `TO FILL IN (${fill.length}): write an equation for each flow and auxiliary, a starting amount (initialEquation) for each stock, and a value for each constant, with units wherever they are missing.\n${fill.join('\n')}`,
    kept.length ? `ALREADY GIVEN — read-only, use them in your equations but never change them:\n${kept.join('\n')}${given.length > 150 ? `\n- … ${given.length - 150} more` : ''}` : '',
    equationNamesBlock(model),
    context,
    transcriptBlock(transcriptLines),
    `RULES:
${elementNamingRules()}
- Refer to variables by their exact name as listed under EQUATION NAMES, including capitals; a name with spaces is written in double quotes with its spaces ("Training load"), never with underscores. Only names listed above, TIME, or constants you add under "newConstants" may appear in an equation. Name a new constant in the same style as the model (e.g. "Base loss fraction", not base_loss_fraction) and quote it with its spaces wherever it is used.
- No hard-coded numbers in an equation except trivial 0 and 1 (and unit-free structure such as "x / 2" is still a number: name it). Every rate, fraction, time constant, target and threshold is a constant with units and a real-world meaning, in "newConstants" if it does not exist yet. Give "min" and "max" for any constant that is uncertain.
- A flow that drains a stock is first-order (stock / time or stock * fraction), so the stock cannot be overdrawn. Use XIDZ or ZIDZ where a denominator can reach zero and MIN/MAX for physical limits. Decisions read perceived values, not true ones, when information arrives late. Avoid on/off switches on a rate whose condition depends on the stock it changes.
- Give a nested sub-calculation (three or more operands, or an operation inside an operation inside an operation) its own named auxiliary instead of burying it in one formula; a long flat sum is fine. Add such a helper only under "newConstants" if it is a number; if it needs a new auxiliary, describe it under "structureProblems" rather than adding it.
- When the question compares policies, choose starting values that put the model in equilibrium, so differences come from the policy and not from start-up transients.
- Equations must be dimensionally consistent: a flow is the stock's units per ${realTimeUnit(model) || 'time unit'}.${realTimeUnit(model) ? '' : ' This model has no real time unit (it is unitless), so you cannot set one here: write flow units as "<stock units>/time" and add one entry to "parameterGuesses" saying a real time unit should be set in Run settings, because the per-time units checks only run with one.'}
- Each equation must agree with the signs shown against its inputs: an input marked (+) must raise the element when it rises, one marked (-) must lower it, and an input with no sign is yours to decide. If the structure's sign looks wrong for what the element should do, keep the equation consistent with the sign and describe the doubt under "structureProblems" rather than contradicting the link.
- Choose values that make the run reproduce the behaviour listed above, for the feedback reasons the structure gives. Use any number the person gave, and any assumption or note above, exactly.
- Do not rename, add or delete stocks, flows, auxiliaries or links, and do not change kinds, sources, destinations, sub-models or anything under ALREADY GIVEN. If the structure looks wrong (a rate that should be a flow, a stock with no flow, a missing quantity), do not fix it: describe each problem in one short sentence under "structureProblems".`,
    equationGrammarRules(),
    `RESPONSE FORMAT:
{
  "equations": [
    {"name": "<stock, exactly as listed>", "initialEquation": "...", "units": "..."},
    {"name": "<flow or auxiliary>", "equation": "...", "units": "..."},
    {"name": "<constant>", "value": 0, "units": "...", "min": 0, "max": 0}
  ],
  "newConstants": [{"name": "Base loss fraction", "value": 0, "units": "...", "description": "one short sentence saying what it IS", "min": 0, "max": 0}],
  "parameterGuesses": ["short readable phrase for each value, unit or equation form you had to choose yourself; this is also its assumption name"],
  "structureProblems": ["short sentence, or leave empty"]
}
Entries in "equations" must name an element from TO FILL IN. Put only what you took from the person's words, an assumption or the notes outside "parameterGuesses".`,
  ].filter(Boolean);
  if (previous) parts.push(`YOUR PREVIOUS ANSWER:\n${JSON.stringify(previous)}`);
  if (errors.length) parts.push(`It produced these validation errors. Fix them by correcting the equations or constants and return the complete corrected JSON:\n- ${errors.join('\n- ')}`);
  return parts.join('\n\n');
}

// ── Applying a patch ────────────────────────────────────────────────────────

const parsePatch = patch => (patch && typeof patch === 'object' && !Array.isArray(patch) ? patch : {});

// Returns { model, applied, blocked, structureProblems, guesses }.
//  applied: [{ name, kind, fields: [...] }]   (new constants have kind 'constant', added: true)
//  blocked: [{ name, reason }]                (nothing blocked was applied)
export function applyEquationPatch(source, rawPatch) {
  const patch = parsePatch(rawPatch);
  const model = { ...source };
  for (const [key] of KIND_KEYS) model[key] = (source[key] || []).map(v => ({ ...v }));
  const applied = [];
  const blocked = [];

  const byName = new Map();
  const duplicate = new Set();
  for (const [key, kind] of KIND_KEYS) {
    for (const element of model[key]) {
      if (!element?.name) continue;
      if (byName.has(element.name)) duplicate.add(element.name);
      byName.set(element.name, { element, kind, original: (source[key] || []).find(v => v.id === element.id) });
    }
  }

  // Anything at the top level other than the three known keys is a structural
  // change the patch has no way to make.
  const known = new Set(['equations', 'newConstants', 'parameterGuesses', 'structureProblems']);
  for (const key of Object.keys(patch)) {
    if (!known.has(key)) blocked.push({ name: key, reason: 'structure: an equations-only patch cannot add or change this' });
  }

  for (const entry of Array.isArray(patch.equations) ? patch.equations : []) {
    const name = entry?.name;
    if (!name || typeof name !== 'string') { blocked.push({ name: '(unnamed)', reason: 'no element name' }); continue; }
    const target = byName.get(name) || byName.get(resolveName(name, [...byName.keys()]));
    if (!target) { blocked.push({ name, reason: 'not an element of this model; patches cannot add stocks, flows or auxiliaries' }); continue; }
    if (duplicate.has(target.element.name)) { blocked.push({ name, reason: 'the name is not unique in the model' }); continue; }
    const { element, kind, original } = target;
    const allowed = ALLOWED[kind];
    const fields = [];
    for (const [key, value] of Object.entries(entry)) {
      if (NEUTRAL_KEYS.has(key)) continue;
      if (!(key in allowed)) {
        blocked.push({ name, reason: `${key} is not something equations-only can change` });
        continue;
      }
      const field = allowed[key];
      if (value === undefined) continue;
      if (EQUATION_FIELDS.has(field)) {
        if (!isPlaceholder(original, kind)) { blocked.push({ name, reason: `${field} was already given; kept as it was` }); continue; }
      } else if (!blank(original?.[field]) && field !== 'min' && field !== 'max') {
        blocked.push({ name, reason: `${field} was already set; kept as it was` });
        continue;
      }
      if (field === 'value' && (typeof value !== 'number' || !Number.isFinite(value))) { blocked.push({ name, reason: 'value must be a number' }); continue; }
      if ((field === 'min' || field === 'max') && (typeof value !== 'number' || !Number.isFinite(value))) { blocked.push({ name, reason: `${field} must be a number` }); continue; }
      if (field === 'min' || field === 'max') {
        if (original?.[field] !== undefined && original?.[field] !== null) { blocked.push({ name, reason: `${field} was already set; kept as it was` }); continue; }
      }
      if (EQUATION_FIELDS.has(field) && field !== 'value' && blank(value)) continue;
      if (blank(value) && !EQUATION_FIELDS.has(field)) continue;
      element[field] = field === 'value' || field === 'min' || field === 'max' ? value : String(value);
      fields.push(field);
    }
    if (fields.length) { delete element.placeholder; applied.push({ name, kind, fields }); }
  }

  const existingNames = new Set(byName.keys());
  const tableNames = new Set((source.tableFunctions || []).map(t => t?.name));
  let added = 0;
  for (const entry of Array.isArray(patch.newConstants) ? patch.newConstants : []) {
    const name = typeof entry?.name === 'string' ? entry.name.trim() : entry?.name;
    if (typeof name !== 'string' || !VALID_NEW_NAME.test(name)) { blocked.push({ name: String(name ?? '(unnamed)'), reason: 'a new constant needs a readable name such as "Base loss fraction"' }); continue; }
    if (existingNames.has(name) || resolveName(name, [...existingNames]) || tableNames.has(name) || name === 'TIME') { blocked.push({ name, reason: 'already a name in the model' }); continue; }
    if (typeof entry.value !== 'number' || !Number.isFinite(entry.value)) { blocked.push({ name, reason: 'a new constant needs a numeric value' }); continue; }
    if (added >= MAX_NEW_CONSTANTS) { blocked.push({ name, reason: `at most ${MAX_NEW_CONSTANTS} new constants per patch` }); continue; }
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'constant';
    const constant = { id: `const_${slug}`, name };
    for (const f of NEW_CONSTANT_FIELDS) if (entry[f] !== undefined && entry[f] !== null && entry[f] !== '') constant[f] = f === 'value' || f === 'min' || f === 'max' ? Number(entry[f]) : String(entry[f]);
    // An id that collides with an existing element gets a suffix; ids are stable once saved.
    const taken = new Set(['stocks', 'flows', 'auxiliaries', 'constants', 'tableFunctions'].flatMap(k => (model[k] || []).map(v => v.id)));
    let id = constant.id; let n = 2;
    while (taken.has(id)) id = `${constant.id}_${n++}`;
    constant.id = id;
    model.constants.push(constant);
    existingNames.add(name);
    added++;
    applied.push({ name, kind: 'constant', fields: ['new constant'], added: true });
  }

  // Near-miss names in the equations it wrote (Training_load for "Training
  // load", wrong capitals) are corrected to the exact name; anything that still
  // matches nothing is left for the validator to report.
  const allNames = modelNames(model);
  const normalised = [];
  for (const a of applied) {
    if (a.added) continue;
    const field = a.kind === 'stock' ? 'initialEquation' : 'equation';
    const element = model[KIND_KEYS.find(([, k]) => k === a.kind)[0]].find(v => v.name === a.name);
    if (!element || !a.fields.includes(field)) continue;
    const r = fixEquationNames(element[field], allNames);
    if (r.fixed.length) { element[field] = r.equation; normalised.push({ name: a.name, fixed: r.fixed }); }
  }

  const strings = list => (Array.isArray(list) ? list : []).filter(s => typeof s === 'string' && s.trim()).map(s => s.trim());
  return {
    model,
    applied,
    normalised,
    blocked,
    structureProblems: strings(patch.structureProblems),
    guesses: strings(patch.parameterGuesses),
  };
}
