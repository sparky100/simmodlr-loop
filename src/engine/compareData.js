// Compare empirical data (evidence.dataPoints and reference-mode sketchData)
// against a simulation result. Produces fit metrics per target variable or
// per subscript element. A target names one element, or an explicit
// aggregate of a subscripted variable; a whole-variable record on a
// subscripted variable is ambiguous and is reported, never merged.

import { getSubscripts, elementsOfSubscripts, elementLabel, elementVariableName } from './subscriptUtils.js';
import { dataSeriesNamesInText } from './dataSeries.js';

function linearInterpolate(timeAxis, series, t) {
  if (!timeAxis || !series || timeAxis.length === 0 || series.length === 0) return null;
  if (t <= timeAxis[0]) return series[0];
  const last = timeAxis.length - 1;
  if (t >= timeAxis[last]) return series[last];

  // Find the rightmost index where timeAxis[i] <= t
  let i = 0;
  while (i < last && timeAxis[i + 1] <= t) i++;
  const t0 = timeAxis[i], t1 = timeAxis[i + 1];
  const v0 = series[i], v1 = series[i + 1];
  if (t1 === t0) return v0;
  const frac = (t - t0) / (t1 - t0);
  return v0 + (v1 - v0) * frac;
}

function computeMetrics(observed, simulated) {
  const pairs = observed.map((obs, i) => ({ obs, sim: simulated[i] })).filter(p => Number.isFinite(p.obs) && Number.isFinite(p.sim));
  if (pairs.length === 0) return null;

  const n = pairs.length;
  const errors = pairs.map(p => p.sim - p.obs);
  const squared = errors.map(e => e * e);
  const absErrors = errors.map(e => Math.abs(e));
  const rmse = Math.sqrt(squared.reduce((a, b) => a + b, 0) / n);
  const mae = absErrors.reduce((a, b) => a + b, 0) / n;
  // Mean absolute % error over the points whose observed value is not zero:
  // a zero observation has no % error, and counting it as a perfect 0 would
  // flatter the fit. null when every observation is zero.
  const scaled = pairs.filter(p => p.obs !== 0);
  const mape = scaled.length ? scaled.reduce((sum, p) => sum + Math.abs((p.sim - p.obs) / p.obs), 0) / scaled.length : null;

  const meanObs = pairs.reduce((sum, p) => sum + p.obs, 0) / n;
  const ssTot = pairs.reduce((sum, p) => sum + (p.obs - meanObs) ** 2, 0);
  const ssRes = squared.reduce((a, b) => a + b, 0);
  const r2 = ssTot > 0 ? 1 - ssRes / ssTot : null;

  return { rmse, mae, mape, r2, count: n };
}

// Exported for calibrate.js (4D): it needs the target LIST — which
// variables have empirical backing at all — independent of any particular
// run's results, to detect subscripted targets before spending an
// evaluation budget on them (compareEmpiricalData itself only ever
// answers "how well did THIS result fit", which needs a real result).
function allVariables(model) {
  return [...(model.stocks || []), ...(model.flows || []), ...(model.auxiliaries || []), ...(model.constants || [])];
}

function rangeMap(model) {
  return Object.fromEntries((model.subscriptRanges || []).map(r => [r.id, r]));
}

// One fit target: a scalar variable, one element, or an explicit aggregate
// of a subscripted variable. A whole-variable record on a subscripted
// variable has no single series; it is marked ambiguous and reported.
function targetIdentity(model, variableId, element = null, aggregate = null, kind = null) {
  const v = allVariables(model).find(x => x.id === variableId);
  if (!v) return null;
  const subs = getSubscripts(v);
  const elements = elementsOfSubscripts(subs, rangeMap(model));
  const requestedElement = element ? String(element) : null;
  const elementMissing = !!requestedElement && !elements.includes(requestedElement);
  const el = requestedElement;
  const agg = aggregate === 'sum' || aggregate === 'mean' ? aggregate : null;
  const ambiguous = (subs.length > 0 && !el && !agg) || elementMissing;
  const name = el
    ? elementVariableName(v.name, el)
    : agg === 'sum' ? `SUM(${v.name})`
      : agg === 'mean' ? `MEAN(${v.name})`
        : v.name;
  return {
    key: `${variableId}::${el || ''}::${agg || ''}`,
    variableId,
    element: el,
    elementLabel: el ? elementLabel(el) : null,
    aggregate: agg,
    elements,
    name,
    label: name,
    kind,
    ambiguous,
    elementMissing,
  };
}

function readsSeries(model, variableId, seriesName) {
  const v = [...(model.stocks || []), ...(model.flows || []), ...(model.auxiliaries || [])].find(x => x.id === variableId);
  if (!v) return false;
  return [v.initialEquation, v.equation, ...Object.values(v.exceptEquations || {})].some(eq => dataSeriesNamesInText(eq).includes(seriesName));
}

export function gatherTargets(model) {
  const targets = new Map(); // key -> { identity, points, sources }
  const evidenceById = Object.fromEntries((model.evidence || []).map(e => [e.id, e]));
  const addPoints = (identity, points, source) => {
    if (!identity) return;
    if (!targets.has(identity.key)) targets.set(identity.key, { ...identity, points: [], sources: [] });
    const target = targets.get(identity.key);
    target.points.push(...points.map(p => ({ time: p.time, value: p.value, source })));
    if (source) target.sources.push(source);
  };

  // Evidence records backing a variable/stock/flow/reference_mode. A
  // subscripted variable needs an `element` (or an explicit `aggregate`);
  // otherwise the target is ambiguous and is listed rather than merged.
  for (const bl of model.backingLinks || []) {
    if (bl.recordType !== 'evidence') continue;
    const ev = evidenceById[bl.recordId];
    if (!ev || !ev.dataPoints || ev.dataPoints.length === 0) continue;
    // A variable that reads this record's series through DATA() is backed by
    // it as an input, not as an outcome to compare the run against.
    if (ev.seriesName && readsSeries(model, bl.targetId, ev.seriesName)) continue;

    if (bl.targetType === 'stock' || bl.targetType === 'flow' || bl.targetType === 'variable') {
      const identity = targetIdentity(model, bl.targetId, bl.element, bl.aggregate, bl.targetType);
      addPoints(identity, ev.dataPoints, ev.id);
    } else if (bl.targetType === 'reference_mode') {
      const rm = (model.referenceModes || []).find(r => r.id === bl.targetId);
      if (!rm?.variableId) continue;
      const identity = targetIdentity(model, rm.variableId, bl.element ?? rm.element, bl.aggregate ?? rm.aggregate, 'reference_mode');
      addPoints(identity, ev.dataPoints, ev.id);
    }
  }

  // Reference modes with their own sketchData or linked empirical evidence.
  for (const rm of model.referenceModes || []) {
    if (!rm.variableId) continue;
    let points = [];
    if (rm.sketchData && rm.sketchData.length > 0) {
      points = rm.sketchData.map(p => ({ time: p.time, value: p.value, source: rm.id }));
    } else if (rm.evidenceId && evidenceById[rm.evidenceId]?.dataPoints) {
      points = evidenceById[rm.evidenceId].dataPoints.map(p => ({ time: p.time, value: p.value, source: rm.evidenceId }));
    }
    if (points.length === 0) continue;
    const identity = targetIdentity(model, rm.variableId, rm.element, rm.aggregate, 'reference_mode');
    addPoints(identity, points, rm.evidenceId || rm.id);
  }

  // Deduplicate by (time, value, source)
  for (const target of targets.values()) {
    const seen = new Set();
    target.points = target.points.filter(p => {
      const key = `${p.time}:${p.value}:${p.source}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    target.points.sort((a, b) => a.time - b.time);
  }

  return [...targets.values()];
}

// Targets that cannot be scored without a choice: a whole-variable record
// on a subscripted variable, or an element no longer in the model. Kept
// under the old name for callers; the UI lists them as "not compared".
export function subscriptedTargets(model) {
  return gatherTargets(model).filter(target => target.ambiguous);
}

export const ambiguousTargets = subscriptedTargets;

// The numeric series a target is scored against. A scalar variable is
// itself; an element is that element's column; an aggregate is the sum or
// mean of the target's known elements. An ambiguous target has no series.
function targetSeries(result, target) {
  const series = result.timeSeries[target.variableId];
  if (!series || series.length === 0) return null;
  const objectValued = series.some(v => v !== null && typeof v === 'object');

  if (target.element) {
    if (!objectValued) return null;
    return series.map(row => (row && typeof row === 'object' ? row[target.element] : undefined));
  }
  if (target.aggregate) {
    if (!objectValued || !target.elements?.length) return null;
    return series.map(row => {
      if (!row || typeof row !== 'object') return undefined;
      const values = target.elements.map(e => row[e]);
      if (values.some(v => typeof v !== 'number' || !Number.isFinite(v))) return undefined;
      const total = values.reduce((a, b) => a + b, 0);
      return target.aggregate === 'mean' ? total / values.length : total;
    });
  }
  if (objectValued) return null; // ambiguous; listed by subscriptedTargets
  return series;
}

export function compareEmpiricalData(model, result) {
  if (!result?.timeSeries || !result?.timeAxis) return { comparisons: [], summary: null };

  const targets = gatherTargets(model);
  const comparisons = [];
  const allOutsideRun = []; // targets whose every data point is outside the run

  for (const target of targets) {
    if (target.ambiguous) continue;
    const series = targetSeries(result, target);
    if (!series) continue;

    // A data point before the run starts or after it ends has no simulated
    // value to compare with; reading the nearest end of the run instead
    // would score the model against numbers it never produced.
    const t0 = result.timeAxis[0];
    const t1 = result.timeAxis[result.timeAxis.length - 1];
    const slack = 1e-9 * Math.max(1, Math.abs(t1 - t0));
    const inRun = target.points.filter(p => p.time >= t0 - slack && p.time <= t1 + slack);
    if (inRun.length === 0 && target.points.length > 0) allOutsideRun.push({ variableId: target.variableId, label: target.label, outsideRun: target.points.length });
    const points = inRun.map(p => {
      const simulated = linearInterpolate(result.timeAxis, series, p.time);
      return { time: p.time, observed: p.value, simulated };
    }).filter(p => Number.isFinite(p.observed) && Number.isFinite(p.simulated));

    if (points.length === 0) continue;

    const observed = points.map(p => p.observed);
    const simulated = points.map(p => p.simulated);
    const metrics = computeMetrics(observed, simulated);
    if (!metrics) continue;

    comparisons.push({
      variableId: target.variableId,
      element: target.element,
      aggregate: target.aggregate,
      name: target.label,
      label: target.label,
      kind: target.kind,
      points,
      outsideRun: target.points.length - inRun.length,
      ...metrics,
    });
  }

  const summary = comparisons.length > 0
    ? {
        rmse: comparisons.reduce((sum, c) => sum + c.rmse, 0) / comparisons.length,
        mae: comparisons.reduce((sum, c) => sum + c.mae, 0) / comparisons.length,
        mape: (() => { const m = comparisons.map(c => c.mape).filter(Number.isFinite); return m.length ? m.reduce((a, b) => a + b, 0) / m.length : null; })(),
        count: comparisons.reduce((sum, c) => sum + c.count, 0),
      }
    : null;

  return { comparisons, summary, allOutsideRun };
}

export default compareEmpiricalData;
