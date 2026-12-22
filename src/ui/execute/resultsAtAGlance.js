// The "At a glance" block's data: the chosen headline figures at the end of
// the run, and the goal rows. Pure, so the numbers can be tested without a
// browser and the component stays a rendering layer.
//
// Headline figures follow the SEGMENT scope the charts are using. A model with
// East and West charted separately shows East's and West's final values;
// "All segments" shows the combined figure buildAggregateSeries computed. So
// the quick read and the line beside it cannot disagree. WHICH variables are
// headlines is `headlineOutputs.js`'s separate question.

import { formatGoalValue, formatMetricNumber, decimalsForRange } from '../shared/charts/formatValue.js';
import { seriesValueAt } from './resultsSeries.js';

export function unitsForVariable(model, id) {
  const v = [...(model?.stocks || []), ...(model?.flows || []), ...(model?.auxiliaries || [])]
    .find(x => x.id === id);
  return v?.units ?? v?.outputUnits;
}

// The last finite value of a series. A missing element at the final stored
// step (a consolidated line with no present elements) falls back to the last
// step that did have one, rather than claiming the run ended empty.
export function finalValueOf(result, series) {
  const steps = result?.timeAxis?.length || 0;
  for (let i = steps - 1; i >= 0; i--) {
    const v = seriesValueAt(result, series, i);
    if (typeof v === 'number' && Number.isFinite(v)) return v;
  }
  return null;
}

// The series' finite values over the run, for the range the card's number
// format should respect (a waiting time that ends at 0.31 but ranges
// 0.27-0.34 should read 0.31, not a rounded 0.3).
function finiteSeriesValues(result, series) {
  const steps = result?.timeAxis?.length || 0;
  const values = [];
  for (let i = 0; i < steps; i++) {
    const v = seriesValueAt(result, series, i);
    if (typeof v === 'number' && Number.isFinite(v)) values.push(v);
  }
  return values;
}

export function headlineRowsFor(result, seriesList) {
  if (!result) return [];
  return (seriesList || []).map(s => {
    const values = finiteSeriesValues(result, s);
    const decimals = values.length > 0
      ? decimalsForRange(Math.min(...values), Math.max(...values))
      : null;
    return {
      key: s.key,
      label: s.label,
      unit: s.unit,
      value: finalValueOf(result, s),
      decimals,
    };
  });
}

// The values that go on the cards and in their hover titles. The card uses the
// same compact ladder as the chart axis and the old metric cards ("202.3B");
// the hover title keeps the exact figure and units ("£202,281,871,053/year"),
// so the short form is not the only number available.
export function headlineValueText(value, decimals) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  return formatMetricNumber(value, decimals != null ? { decimals } : undefined);
}

export function headlineExactText(value, unit) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  return formatGoalValue(value, unit);
}

export function isAssertionGoal(goal) {
  return goal?.metric === 'always' || goal?.metric === 'never';
}

// "≥ 5.0%" / "< 1,200 GW": the comparison the goal states. The unit comes from
// the goal's variable, so an actual and its target read on the same scale.
export function goalConditionText(goal, units) {
  const target = Number(goal?.target);
  const text = goal?.target !== '' && goal?.target != null && Number.isFinite(target)
    ? formatGoalValue(target, units)
    : String(goal?.target ?? '');
  return `${goal?.operator || ''} ${text}`.trim();
}

export function goalActualText(goal, units) {
  if (isAssertionGoal(goal)) return '';
  if (typeof goal?.actual !== 'number' || !Number.isFinite(goal.actual)) return '—';
  return formatGoalValue(goal.actual, units);
}

// Why a goal could not be checked. `evaluated: false` is a gap in the check,
// not a failed goal — the same distinction the published page makes.
export function goalNotCheckedReason(goal) {
  if (!goal || goal.evaluated !== false) return '';
  if (goal.elementMissing) return 'that element is not in this run';
  if (goal.subscripted) return 'choose one element for a summary goal';
  return 'not checked';
}

// Visible status word for a goal row (met / missed / not checked), beside
// the coloured icon, so the result does not rest on colour alone.
export function goalStatusText(goal) {
  if (!goal || goal.evaluated === false || goal.evaluated == null) return 'Not checked';
  return goal.pass ? 'Met' : 'Missed';
}

const PLURAL_INVARIANT = new Set(['people', 'person', 'sheep', 'fish', 'series', 'species', 'data', 'information', 'equipment', 'staff']);
export function pluralizeUnit(unit, n) {
  const u = String(unit ?? '').trim();
  if (!u || Math.abs(n) === 1) return u;
  // Symbols and rates ("£/year", "%") are not pluralised.
  if (!/^[A-Za-z][A-Za-z -]*$/.test(u)) return u;
  if (PLURAL_INVARIANT.has(u.toLowerCase())) return u;
  if (/[^aeiou]y$/i.test(u)) return `${u.slice(0, -1)}ies`;
  if (/(s|x|z|ch|sh)$/i.test(u)) return `${u}es`;
  return `${u}s`;
}

// How far a missed summary goal is from its target, in the variable's units:
// "28,430 homes short" / "120 people above target". Assertion goals have no
// single actual value, so they return ''.
export function goalGapText(goal, units) {
  if (!goal || isAssertionGoal(goal) || goal.evaluated === false) return '';
  const actual = Number(goal.actual);
  const target = Number(goal.target);
  if (!Number.isFinite(actual) || !Number.isFinite(target)) return '';
  const diff = actual - target;
  if (diff === 0) return '';
  const amount = Math.abs(diff);
  const number = amount.toLocaleString(undefined, { maximumFractionDigits: 2 });
  const unit = pluralizeUnit(units, amount);
  const op = String(goal.operator || '').trim();
  const upperBound = op === '>' || op === '>=' || op === '≥';
  const withUnit = unit ? ` ${unit}` : '';
  if (upperBound && diff < 0) return `${number}${withUnit} short`;
  if ((op === '<' || op === '<=' || op === '≤') && diff > 0) return `${number}${withUnit} above target`;
  return `${number}${withUnit} ${diff < 0 ? 'below target' : 'above target'}`;
}
