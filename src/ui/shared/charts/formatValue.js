// Shared number/unit formatting for chart axes, tooltips, and canvas node
// badges.

import dayjs from 'dayjs';

// Calendar-mode tick/tooltip label — `ms` is an epoch-ms number (see
// chartRow.js). Falls back to '' for non-numeric input so Recharts never
// renders "Invalid Date". `timeUnit` (the model's Time unit) picks the
// label's granularity so a decades-long years-based run doesn't repeat the
// same day/month on every tick: years -> "2026", quarters -> "Q3 2026",
// months -> "Jul 2026", sub-month units (weeks/days) keep the full date,
// and seconds add the time of day. No unit (or an unknown one) keeps the
// full-date default.
export function formatDateTick(ms, timeUnit) {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return '';
  const d = dayjs(ms);
  switch (timeUnit) {
    case 'years': return d.format('YYYY');
    case 'quarters': return `Q${Math.floor(d.month() / 3) + 1} ${d.format('YYYY')}`;
    case 'months': return d.format('MMM YYYY');
    case 'seconds': return d.format('MMM D, YYYY HH:mm');
    default: return d.format('MMM D, YYYY');
  }
}

// A single row's date (results table, replay time badge, chart tooltip) —
// unlike an axis tick, every row must be distinguishable, so the detail
// follows the spacing between rows, not just the model's time unit (user
// report: a years-based run with DT 1/16 showed "2025" on 16 rows in a row).
// `stepMs` is the gap to the next row; the label is never coarser than
// formatDateTick's own unit format. Unknown/zero step falls back to it.
const DAY_MS = 86400000;
export function formatDateAtStep(ms, stepMs, timeUnit) {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return '';
  if (typeof stepMs !== 'number' || !Number.isFinite(stepMs) || stepMs <= 0) return formatDateTick(ms, timeUnit);
  const d = dayjs(ms);
  if (stepMs < DAY_MS || timeUnit === 'seconds') return d.format('MMM D, YYYY HH:mm');
  if (stepMs < 28 * DAY_MS || !['years', 'quarters', 'months'].includes(timeUnit)) return d.format('MMM D, YYYY');
  if ((timeUnit === 'years' && stepMs < 365 * DAY_MS) || (timeUnit === 'quarters' && stepMs < 89 * DAY_MS)) return d.format('MMM YYYY');
  return formatDateTick(ms, timeUnit);
}

// Gap between the first two rows of a time axis, in epoch ms — the `stepMs`
// formatDateAtStep wants. `toMs` maps an axis value to epoch ms.
export function stepMsOf(values, toMs = v => v) {
  if (!values || values.length < 2) return undefined;
  const a = toMs(values[0]);
  const b = toMs(values[1]);
  return typeof a === 'number' && typeof b === 'number' ? Math.abs(b - a) : undefined;
}

// The results' compact number ladder — 1.2k, 3.4M, 5.6B, 7.8T, one decimal
// on the mantissa. The chart axis, the chart tooltip and the metric cards all
// read a large number this way, so the same run says "202.3B" wherever it is
// looked at. The exact value is not lost: the Raw data table and the CSV keep it
// (user report: a tooltip read "£202,281,871,053/year" under an axis that
// read "202.3B").
export function formatCompactNumber(v, { decimals } = {}) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '';
  const abs = Math.abs(v);
  if (abs >= 1e12) return `${round(v / 1e12)}T`;
  if (abs >= 1e9) return `${round(v / 1e9)}B`;
  if (abs >= 1e6) return `${round(v / 1e6)}M`;
  if (abs >= 1e3) return `${round(v / 1e3)}k`;
  // A caller that knows the span (the chart axis, from its tick step) can
  // ask for the decimals that keep neighbouring ticks distinct. Without
  // one, tiny values keep the historical exponential and everything else
  // keeps one decimal.
  if (Number.isFinite(decimals)) {
    const rounded = round(v, decimals);
    if (rounded === 0 && v !== 0) return v.toExponential(1);
    if (decimals === 0) return String(rounded);
    return rounded.toLocaleString(undefined, { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  }
  if (abs > 0 && abs < 0.01) return v.toExponential(1);
  return String(round(v));
}

// How many decimal places a tick step needs so adjacent ticks read as
// different numbers: a step of 0.02 needs 2, 0.005 needs 3, 5 needs 0.
export function decimalsForStep(step) {
  if (typeof step !== 'number' || !Number.isFinite(step) || step <= 0) return 0;
  return Math.max(0, Math.min(8, Math.ceil(-Math.log10(step) - 1e-9)));
}

// How many decimal places a value range needs to show its variation. A
// series that moves between 0.27 and 0.34 needs 2 decimals; one around
// 300 needs none. Zero-span values fall back to about 2 significant
// decimals, and large values return null because the compact ladder
// already formats them.
export function decimalsForRange(min, max) {
  if (typeof min !== 'number' || typeof max !== 'number' || !Number.isFinite(min) || !Number.isFinite(max)) return null;
  const hi = Math.max(Math.abs(min), Math.abs(max));
  if (hi >= LARGE_VALUE_COMPACT_ABOVE) return null;
  const span = Math.abs(max - min);
  if (span === 0) {
    if (hi === 0) return 0;
    return Math.max(0, Math.min(6, 2 - Math.ceil(Math.log10(hi))));
  }
  const raw = span / 5;
  return Math.max(0, Math.min(8, Math.ceil(-Math.log10(raw) - 1e-9)));
}

// Compact axis tick label: the same ladder, so a tick and the tooltip on it
// cannot disagree. `decimals` (optional) comes from the tick step when the
// axis knows its span.
export function formatAxisTick(v, options) {
  return formatCompactNumber(v, options);
}

function round(v, decimals = 1) {
  const f = 10 ** decimals;
  return Math.round(v * f) / f;
}

// Shared on-screen number formatter for parameter sliders and the variable
// explorer's live-value column: precision scales with magnitude (0 dp above
// 10, 1 dp from 1-10, 2 dp below 1, always shown — e.g. "0.40", "0.00") so a
// value never looks less precise than its neighbours in the same column.
// Exponential is reserved for magnitudes past `exponentialAbove` (unset by
// default — callers with very large ranges opt in explicitly).
export function formatDisplayNumber(v, { exponentialAbove = Infinity } = {}) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '—';
  const abs = Math.abs(v);
  if (abs > exponentialAbove) return v.toExponential(2);
  const decimals = abs > 10 ? 0 : abs >= 1 ? 1 : 2;
  return v.toLocaleString(undefined, { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

// Shared threshold for formatMetricNumber: past this a metric card (Peak /
// Avg / Last, summary stats) shows the compact form ("202.3B") rather than a
// comma-grouped integer. It used to switch to exponential here, which kept
// the card narrow but read as "2.02e+11" — a number nobody says out loud.
export const LARGE_VALUE_COMPACT_ABOVE = 1e3;

// Metric-card/summary-stat formatter (Peak/Avg/Last and similar run-level
// stats spanning many orders of magnitude in one row): compact past a
// thousand — the same ladder as the chart axis and the tooltip — and below
// it, 1 decimal place with a trailing ".0" dropped, so round figures like a
// peak of 20 read as "20", not "20.0". A genuinely nonzero value that would
// round away to "0" at that precision switches to exponential notation
// instead — a bare "0" reads as "nothing happened", which is more misleading
// than a compact "3.00e-2" for a small but real per-capita rate.
export function formatMetricNumber(v, { compactAbove = LARGE_VALUE_COMPACT_ABOVE, decimals } = {}) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '-';
  if (v === 0) return Number.isFinite(decimals) ? (0).toLocaleString(undefined, { minimumFractionDigits: decimals, maximumFractionDigits: decimals }) : '0';
  const abs = Math.abs(v);
  if (abs >= compactAbove) return formatCompactNumber(v);
  if (Number.isFinite(decimals)) {
    const rounded = round(v, decimals);
    if (rounded === 0) return v.toExponential(2);
    // Trailing zeros are dropped for a single figure ("12", not "12.0");
    // neighbouring tiles still share the same maximum precision.
    return rounded.toLocaleString(undefined, { maximumFractionDigits: decimals });
  }
  const rounded = Math.round(v * 10) / 10;
  if (rounded === 0) return v.toExponential(2);
  return rounded.toLocaleString(undefined, { maximumFractionDigits: 1 });
}

// Chart tooltip value, in its units. Past a thousand it uses the compact
// ladder the axis uses — "£202.3B/year", "45.3M people" — because a tooltip
// reads the number its own axis is drawing, not an 11-digit integer. Below a
// thousand nothing changes: the exact figure (with pennies, percentages and
// the reader's own separators) is still the most useful thing to show.
export const COMPACT_TOOLTIP_FROM = 1e3;
export function formatTooltipValue(v, unit) {
  // A confidence-band Area's tooltip value is a [low, high] pair (Recharts'
  // "range area" convention — see ResultsChart.jsx's bands prop), not a
  // single number — format it as a range instead of falling through to the
  // array's default (unhelpful) toString join.
  if (Array.isArray(v)) {
    const [lo, hi] = v;
    return `${formatTooltipValue(lo, unit)} – ${formatTooltipValue(hi, unit)}`;
  }
  if (typeof v !== 'number' || !Number.isFinite(v)) return v ?? '—';
  if (Math.abs(v) < COMPACT_TOOLTIP_FROM) return formatGoalValue(v, unit);
  return formatCompactTooltip(v, unit);
}

// Compact, in the variable's units. The number is formatCompactNumber's —
// the axis's own ladder, in every locale — so a tooltip and the axis under it
// can never disagree. The currency symbol is placed before the figure (the
// app's own UI is English) rather than through Intl: Intl's compact form
// writes thousands as "1.2K" where the axis writes "1.2k", and a tooltip that
// differs from its axis by a letter case is exactly the inconsistency this
// change exists to remove.
function formatCompactTooltip(v, unit) {
  const unitStr = typeof unit === 'string' ? unit.trim() : '';
  const slash = unitStr.indexOf('/');
  const head = (slash >= 0 ? unitStr.slice(0, slash) : unitStr).trim();
  const perSuffix = slash >= 0 ? `/${unitStr.slice(slash + 1).trim()}` : '';
  const key = head.toLowerCase();
  const canonical = UNIT_SYNONYM_LOOKUP[key] ?? key;

  const currency = CURRENCY_BY_SYMBOL[canonical];
  if (currency) {
    const symbol = CURRENCY_SYMBOLS[currency] || '';
    const sign = v < 0 ? '-' : '';
    return `${sign}${symbol}${formatCompactNumber(Math.abs(v))}${perSuffix}`;
  }

  const number = formatCompactNumber(v);
  if (PERCENT_UNITS.has(key)) return `${number}%${perSuffix}`;
  if (!unitStr || DIMENSIONLESS_UNITS.has(unitStr.toLowerCase())) return number;
  return `${number} ${unitStr}`;
}

// Compact display of a constant's value on its canvas node badge. A value
// that fits the badge (~9 bold digits inside the 76px circle) renders
// exactly as typed; anything longer switches to exponential notation so the
// number can't spill past the circle's border — the same overflow the
// long-*name* case already solved via grow-to-fit, closed here for the value
// line. Returns null for non-scalar/non-finite values so the caller can
// omit the badge line entirely (a subscripted constant's per-element object
// would otherwise render as "[object Object]").
export function formatConstantBadgeValue(value, { maxChars = 9 } = {}) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const s = String(value);
  return s.length <= maxChars ? s : value.toExponential(2);
}

// Simulation compute-time display (Run History's "Run details" primary
// row). Sub-second values show as whole ms; otherwise seconds to 1 decimal,
// dropping a trailing ".0" for round figures (2500 -> "2.5s", 900 -> "900ms",
// 3000 -> "3s"). Returns '—' for anything non-numeric — older saved runs
// recorded before integrator.js began setting result.meta.wallClockMs have
// no value here at all, and "undefinedms"/"NaNms" would be worse than an
// honest placeholder.
export function formatDuration(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return '—';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const seconds = Math.round(ms / 100) / 10;
  return `${seconds.toLocaleString(undefined, { maximumFractionDigits: 1 })}s`;
}

// Units a goal value can be shown in directly: a percentage gets a "%"
// suffix, a currency its symbol ("$1,234", "£12.50"). Keyed on the
// canonical unit symbol (engine/units.js canonicalUnitSymbol), so "Dollars",
// "USD" and "dollar" all read as US dollars.
const PERCENT_UNITS = new Set(['%', 'percent', 'percentage', 'percentages', 'pct']);
const CURRENCY_BY_SYMBOL = {
  '$': 'USD', dollar: 'USD', usd: 'USD',
  '£': 'GBP', pound: 'GBP', gbp: 'GBP',
  '€': 'EUR', euro: 'EUR', eur: 'EUR',
  '¥': 'JPY', yen: 'JPY', jpy: 'JPY',
};
// The reverse, for the compact tooltip, which builds "£202.3B" itself so the
// figure matches the axis exactly (see formatCompactTooltip).
const CURRENCY_SYMBOLS = { USD: '$', GBP: '£', EUR: '€', JPY: '¥' };

// A goal's actual (or target) value, formatted for someone reading the
// published page rather than the modeller: thousands separators, the
// same magnitude-scaled precision as formatDisplayNumber (0 dp above 10,
// 1 dp from 1-10, 2 dp below 1), and the variable's units when we know
// them. A percentage shows as "45.0%", money as "$1,234,567" (2 dp below
// 100, so "$12.50" keeps its pennies), anything else as "1,234 GW". A
// per-time unit keeps its denominator ("$1,200/year", "5.0%/year"). A tiny
// but nonzero value keeps two significant figures instead of rounding to
// a misleading "0.00".
export function formatGoalValue(v, units) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '—';
  const unitStr = typeof units === 'string' ? units.trim() : '';
  const slash = unitStr.indexOf('/');
  const head = (slash >= 0 ? unitStr.slice(0, slash) : unitStr).trim();
  const perSuffix = slash >= 0 ? `/${unitStr.slice(slash + 1).trim()}` : '';
  const key = head.toLowerCase();
  const canonical = UNIT_SYNONYM_LOOKUP[key] ?? key;

  const currency = CURRENCY_BY_SYMBOL[canonical];
  if (currency) {
    const decimals = currency === 'JPY' || Math.abs(v) >= 100 ? 0 : 2;
    // `narrowSymbol` on purpose. With the default 'symbol', the SAME model
    // reads as "$1,234" in en-US, "US$1,234" in en-GB and "1 234 $US" in
    // fr-FR: the disambiguating prefix is a property of the reader's locale,
    // not of the model, and this app's units already say which dollar it is.
    // Number grouping, decimal separator and symbol position stay local.
    const money = v.toLocaleString(undefined, {
      style: 'currency', currency, currencyDisplay: 'narrowSymbol',
      minimumFractionDigits: decimals, maximumFractionDigits: decimals,
    });
    return `${money}${perSuffix}`;
  }

  const number = formatPlainNumber(v);
  if (PERCENT_UNITS.has(key)) return `${number}%${perSuffix}`;
  // Dimensionless spellings carry no unit worth printing.
  if (!unitStr || DIMENSIONLESS_UNITS.has(unitStr.toLowerCase())) return number;
  return `${number} ${unitStr}`;
}

const UNIT_SYNONYM_LOOKUP = { dollars: 'dollar', pounds: 'pound', euros: 'euro' };
const DIMENSIONLESS_UNITS = new Set(['dmnl', 'dimensionless', 'fraction', 'unitless', '1']);

// A label with its unit in brackets, for a column or row header: "Waiting
// time (year)". The label is left alone when the variable has no unit, a
// dimensionless one, or one the label already says as a whole word or
// symbol ("Cost in £" with unit "£", "Delay years" with unit "years").
export function labelWithUnit(label, unit) {
  const text = String(label ?? '');
  const u = String(unit ?? '').trim();
  if (!u || DIMENSIONLESS_UNITS.has(u.toLowerCase())) return text;
  const escaped = u.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // A word unit must stand as a word ("year" is not in "yearly"); a symbol
  // unit ("£", "%") just has to appear.
  const pattern = /^\w/.test(u) && /\w$/.test(u) ? `\\b${escaped}\\b` : escaped;
  if (new RegExp(pattern, 'i').test(text)) return text;
  return `${text} (${u})`;
}

function formatPlainNumber(v) {
  const abs = Math.abs(v);
  if (abs > 0 && abs < 0.01) return v.toLocaleString(undefined, { maximumSignificantDigits: 2 });
  return formatDisplayNumber(v);
}

// A time step (DT) for display: 3 significant figures, trailing zeros dropped,
// so a halved step reads "0.00195" rather than "0.001953125". Steps below
// 0.0001 switch to exponential ("2.44e-5"). Show the exact value in a tooltip.
export function formatDt(v) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '—';
  if (v !== 0 && Math.abs(v) < 1e-4) return Number(v.toPrecision(3)).toExponential();
  return String(Number(v.toPrecision(3)));
}

// Live value badge on diagram nodes during replay (stocks, flows,
// auxiliaries, a collapsed sub-model's headline). Three significant figures,
// with K/M/B/T past a thousand, so a badge never turns into a ten-digit
// integer ("9533615167" reads as "9.53B") and a small rate doesn't round
// away to "0" ("0.4" stays "0.4").
const NODE_VALUE_FORMAT = typeof Intl !== 'undefined'
  ? new Intl.NumberFormat('en', { notation: 'compact', maximumSignificantDigits: 3 })
  : null;
export function formatNodeValue(v) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '—';
  if (v === 0) return '0';
  const abs = Math.abs(v);
  if (abs < 0.001 || abs >= 1e15) return v.toExponential(2);
  return NODE_VALUE_FORMAT ? NODE_VALUE_FORMAT.format(v) : String(Math.round(v * 100) / 100);
}
