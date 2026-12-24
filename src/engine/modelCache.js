// Per-model caches for the work a run repeats but that depends only on the
// model's STRUCTURE — Phase 5a of the October 2026 plan.
//
// Profiling the published UK energy model showed about a quarter of every
// run going on work that is identical for every variant of a comparison,
// sweep, calibration or slider drag: validating the model and sorting its
// equations into dependency order. A five-case comparison did it five
// times; a 49-point sweep, 49.
//
// What a variant changes is VALUES — a constant's value (sliders, sweeps,
// scenarios, calibration) — and those affect neither the blocking
// validation errors nor the dependency order. So both are cached under a
// key built from the engine-relevant parts of the model with constant
// values left out. A variant that changes anything structural (an
// equation, a stock's initial equation, the run settings) gets a different
// key and is computed afresh, exactly as before.
//
// No numerical risk: nothing here touches the arithmetic. The results
// baseline (tests/engine/resultsBaseline.test.js) hashes every recorded
// value of the reference models and fails if any number moves.
//
// Pure: no DOM, no React, no Supabase. Each Web Worker has its own copy,
// which is the point — a batch runs its variants in one worker.

import { validateModel } from './validator.js';
import { topologicalSort } from './integrator.js';

// A handful of models is plenty: a batch is one model's variants, and a
// page rarely has more than a couple of models in play.
const MAX_ENTRIES = 8;

function lru() {
  const map = new Map();
  return {
    get(key) {
      if (!map.has(key)) return undefined;
      const value = map.get(key);
      map.delete(key);
      map.set(key, value); // most recently used last
      return value;
    },
    set(key, value) {
      if (map.has(key)) map.delete(key);
      map.set(key, value);
      while (map.size > MAX_ENTRIES) map.delete(map.keys().next().value);
    },
    clear() { map.clear(); },
    get size() { return map.size; },
  };
}

const errorsCache = lru();
const orderCache = lru();

// A constant without its value. Everything else about it — name, id,
// subscripts, bounds — stays in the key.
function constantShape(c) {
  if (!c || typeof c !== 'object') return c;
  const { value, ...rest } = c;
  // Whether the value is per-element is structural (the validator checks
  // subscripted constants), so its keys are kept; the numbers are not.
  return value !== null && typeof value === 'object'
    ? { ...rest, valueElements: Object.keys(value).sort() }
    : rest;
}

/**
 * The key the blocking validation errors are cached under: every part of
 * the model the error checks read, with constant values left out. Canvas
 * layout, notes and tests are not read by those checks and are not in the key,
 * so editing them does not miss the cache. Evidence is in it only as the data
 * series it defines (see dataSeriesShape).
 */
export function validationKey(model) {
  const m = model || {};
  return JSON.stringify([
    m.stocks || [], m.flows || [], m.auxiliaries || [],
    (m.constants || []).map(constantShape),
    m.tableFunctions || [], m.subscriptRanges || [], m.experimentDefaults || {},
    dataSeriesShape(m.evidence),
  ]);
}

// What the DATA() checks read from the evidence: which records name a series,
// that name, and whether it has any usable points. Without this, a run that
// failed with "DATA: 'x' is not a data series" kept failing in the same worker
// after the series was imported, because nothing in the key had changed. The
// points themselves are left out (they are large and only their presence
// matters to a blocking error), as are records with no series name.
function dataSeriesShape(evidence) {
  if (!Array.isArray(evidence)) return [];
  const shape = [];
  for (const e of evidence) {
    const name = typeof e?.seriesName === 'string' ? e.seriesName.trim() : '';
    if (!name) continue;
    const usable = (e.dataPoints || []).some(p => p && Number.isFinite(p.time) && Number.isFinite(p.value));
    shape.push([e.id ?? null, name, usable, e.unit ?? null]);
  }
  return shape;
}

/**
 * The key the dependency order is cached under: the equations that set
 * it, and the names it resolves against.
 */
export function orderKey(auxiliaries = [], flows = [], constants = [], stocks = [], tableFunctions = []) {
  return JSON.stringify([
    auxiliaries.map(a => [a.id, a.name, a.equation, a.exceptEquations || null]),
    flows.map(f => [f.id, f.name, f.equation, f.exceptEquations || null]),
    constants.map(c => [c.id, c.name]),
    stocks.map(s => [s.id, s.name]),
    tableFunctions.map(t => [t.id, t.name, t.inputVariableId ?? null]),
  ]);
}

/**
 * The model's blocking validation errors — the ones that stop it running.
 *
 * The same checks validateModel makes, without the warnings pass (which
 * includes loop detection, and is not needed to decide whether a model can
 * run). The returned array is frozen: it is shared between every caller
 * that hits the cache.
 */
export function cachedValidationErrors(model) {
  const key = validationKey(model);
  const hit = errorsCache.get(key);
  if (hit) return hit;
  const errors = Object.freeze([...validateModel(model, { errorsOnly: true }).errors]);
  errorsCache.set(key, errors);
  return errors;
}

/**
 * topologicalSort, cached. A model with a cycle still throws every time
 * (a failure is not cached), with the same message.
 */
export function cachedTopologicalSort(auxiliaries = [], flows = [], constants = [], stocks = [], tableFunctions = []) {
  const key = orderKey(auxiliaries, flows, constants, stocks, tableFunctions);
  const hit = orderCache.get(key);
  if (hit) return hit;
  const order = Object.freeze([...topologicalSort(auxiliaries, flows, constants, stocks, tableFunctions)]);
  orderCache.set(key, order);
  return order;
}

// For tests: start from an empty cache.
export function clearModelCache() {
  errorsCache.clear();
  orderCache.clear();
}

export function modelCacheSize() {
  return { errors: errorsCache.size, order: orderCache.size };
}
