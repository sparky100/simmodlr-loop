// "Add units": the Describe step that fills only the units still empty.
//
// Units are what the units checks and the assessor compare, and every
// equation written later inherits the gap, so a build without them is
// incomplete. Like "Add equations" the AI returns a patch, never a model, and
// the app applies only a blank `units` field: a unit the person (or an
// earlier step) set is never changed. Every unit added is reported as a
// guess for the person to confirm.

import { applyEquationPatch } from './equationPatch.js';
import { buildModelContext, realTimeUnit, transcriptBlock } from './addEquations.js';

const KIND_KEYS = [['stocks', 'stock'], ['flows', 'flow'], ['auxiliaries', 'auxiliary'], ['constants', 'constant']];
const blank = v => v === undefined || v === null || String(v).trim() === '';
const clip = (text, length) => {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim();
  return s.length > length ? `${s.slice(0, length - 1)}…` : s;
};

// [{ id, name, kind }] for every stock, flow, auxiliary and constant whose
// units are empty.
export function findMissingUnits(model) {
  const result = [];
  for (const [key, kind] of KIND_KEYS) {
    for (const element of model?.[key] || []) {
      if (element?.name && blank(element.units)) result.push({ id: element.id, name: element.name, kind });
    }
  }
  return result;
}

export function buildUnitsPatchPrompt(model, { only = null, transcriptLines = [], errors = [] } = {}) {
  const names = new Map();
  for (const [key] of KIND_KEYS) for (const v of model?.[key] || []) if (v?.id) names.set(v.id, v.name);
  const todo = findMissingUnits(model).filter(m => !only || only.has(m.id));
  const byId = new Map(KIND_KEYS.flatMap(([key, kind]) => (model[key] || []).map(v => [v.id, { v, kind }])));
  const timeUnit = realTimeUnit(model);

  const fill = todo.map(m => {
    const { v, kind } = byId.get(m.id);
    const bits = [`- ${v.name} (${kind})`];
    if (v.description) bits.push(`— ${clip(v.description, 140)}`);
    if (kind === 'flow') bits.push(`[${names.get(v.sourceStockId) || 'outside'} → ${names.get(v.destStockId) || 'outside'}]`);
    if (kind === 'constant' && v.value !== undefined && typeof v.value !== 'object') bits.push(`value ${v.value}`);
    const eq = kind === 'stock' ? v.initialEquation : v.equation;
    if (!blank(eq) && String(eq).trim() !== '0') bits.push(`= ${clip(eq, 110)}`);
    return bits.join(' ');
  });
  const known = [];
  for (const [key, kind] of KIND_KEYS) {
    for (const v of model?.[key] || []) if (v?.name && !blank(v.units)) known.push(`- ${v.name} (${kind}): ${v.units}`);
  }
  const context = buildModelContext(model);
  const parts = [
    'You are adding the missing units to a Loop system dynamics model whose structure and equations are fixed. Respond ONLY with one JSON object, no preamble and no markdown fences. You may set "units" on the listed elements and nothing else.',
    `Time unit: ${timeUnit || 'not set (unitless)'}.`,
    `UNITS MISSING (${fill.length}):\n${fill.join('\n')}`,
    known.length ? `UNITS ALREADY SET — read-only; spell yours the same way and make equations balance with them:\n${known.slice(0, 150).join('\n')}${known.length > 150 ? `\n- … ${known.length - 150} more` : ''}` : '',
    context,
    transcriptBlock(transcriptLines),
    `RULES:
- A stock is measured in what it counts ("homes", "people", "£"; for money keep the symbol or word the model already uses). A flow is its stock's units per ${timeUnit || 'time unit'} ("homes/${timeUnit || 'time'}"). A rate constant is "1/${timeUnit || 'time'}" or the flow's units per the stock's; a time constant is "${timeUnit || 'time'}"; a pure fraction or ratio is "fraction". ${timeUnit ? '' : 'The model has no real time unit, so write "time" and do not invent a year, month or day. '}An auxiliary or constant takes the units its equation or use implies, so equations stay dimensionally consistent.
- Use full words, singular or plural the way the units already set do, and spell a unit identically everywhere in the model; no abbreviations ("yr", "d").
- Take units from the person's words, descriptions, evidence and notes where they state them; otherwise choose the plain unit the name and equation imply.`,
    `RESPONSE FORMAT:
{"units": [{"name": "<element from UNITS MISSING>", "units": "..."}]}`,
  ].filter(Boolean);
  if (errors.length) parts.push(`Your previous answer had these problems. Return the complete corrected JSON:\n- ${errors.join('\n- ')}`);
  return parts.join('\n\n');
}

// Returns { model, applied, blocked, structureProblems, guesses }, shaped like
// applyEquationPatch's. `only` (a Set of ids) limits which elements may be
// filled; entries for any other element are dropped without comment.
export function applyUnitsPatch(source, rawPatch, { only = null } = {}) {
  const list = Array.isArray(rawPatch?.units) ? rawPatch.units : [];
  const byName = new Map();
  for (const [key] of KIND_KEYS) for (const v of source?.[key] || []) if (v?.name) byName.set(v.name, v);
  const entries = list
    .filter(e => e && typeof e.name === 'string' && (!only || !byName.get(e.name) || only.has(byName.get(e.name).id)))
    .map(e => ({ name: e.name, units: e.units }));
  const result = applyEquationPatch(source, { equations: entries });
  // Everything added is a guess to confirm, listed once so Accept saves one
  // assumption rather than one per element.
  const added = result.applied.filter(a => a.fields.includes('units'))
    .map(a => `${a.name}: ${unitOf(result.model, a.name)}`);
  const guesses = added.length ? [`Units added by the AI: ${added.join('; ')}`] : [];
  // Flow units written "per time" are only checkable once the model has a
  // real time unit, and this pass cannot set one.
  if (added.length && !realTimeUnit(source) && result.applied.some(a => a.kind === 'flow' && a.fields.includes('units'))) {
    guesses.push('Time unit not set: The model has no real time unit, so flow units say "per time". Set one in Run settings and the per-time units checks will run.');
  }
  return { ...result, guesses };
}

function unitOf(model, name) {
  for (const [key] of KIND_KEYS) {
    const v = (model[key] || []).find(x => x.name === name);
    if (v) return v.units;
  }
  return '';
}
