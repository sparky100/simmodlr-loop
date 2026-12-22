// ui/shared/charts/dateAxis.js - X-axis configuration for calendar (real-date)
// run charts, kept as pure functions so both the shared ResultsChart and the
// callers that build per-surface x-labels agree without duplicating policy.
//
// Calendar mode itself (Start Date + calendar-capable Time unit) is decided by
// the engine (isCalendarModeEnabled in engine/calendarTime.js); this module
// only converts that decision into concrete Recharts XAxis props and axis
// labels. dateAxisProps is deliberately a no-op for simulation time — a plain
// numeric time axis keeps its default Recharts tick behavior, so toggling the
// "Actual dates" switch off is guaranteed to leave charts exactly as they were
// before calendar mode existed.
import { isCalendarModeEnabled } from '../../../engine/calendarTime.js';

const DAY_MS = 86400000;
const YEAR_MS = 365.2425 * DAY_MS;

// Whether a model's experiment settings can ever produce real dates.
// Kept in one place so every surface (Overlay, Per-variable, Flow replay,
// Sensitivity, Scenarios, table) shows the toggle under exactly the same
// conditions the engine uses to build the `date` column in the first place.
export function canUseCalendarDates(experimentDefaults) {
  return isCalendarModeEnabled(experimentDefaults);
}

function niceCalendarStep(raw, steps) {
  for (const s of steps) if (s >= raw - 1e-9) return s;
  return steps[steps.length - 1];
}

// Evenly spaced calendar ticks across the rows a chart actually has. The
// old axis asked Recharts for "preserveStartEnd", which picked whichever
// rows happened to fit and left irregular gaps (2026, 2028, 2029, ...).
// This chooses a regular year/quarter/month step from the run's span and
// matches each boundary to the nearest row, so a 10-year yearly chart reads
// 2026, 2028, 2030, 2032, 2034, 2036.
//
// `numberAxis` is for a fixed numeric domain (the Flow replay scrub): there
// the ticks are exact boundary timestamps, not row values. On a category
// axis Recharts needs the tick value to equal a row's `date`, so nearest
// rows are returned instead.
export function dateTicksFor(data, timeUnit, { targetCount = 6, numberAxis = false } = {}) {
  const rows = (data || [])
    .map((row, index) => ({ date: row?.date, index }))
    .filter(r => typeof r.date === 'number' && Number.isFinite(r.date));
  if (rows.length < 2) return undefined;
  const dates = rows.map(r => r.date);
  const min = Math.min(...dates);
  const max = Math.max(...dates);
  if (min === max) return undefined;
  const targets = [];
  if (timeUnit === 'years') {
    const spanYears = (max - min) / YEAR_MS;
    const step = niceCalendarStep(spanYears / Math.max(targetCount - 1, 1), [1, 2, 5, 10, 20, 25, 50, 100, 200]);
    const startYear = new Date(min).getUTCFullYear();
    const endYear = new Date(max).getUTCFullYear();
    const first = Math.ceil(startYear / step) * step;
    for (let y = first; y <= endYear; y += step) targets.push(Date.UTC(y, 0, 1));
    // A short run wholly between January boundaries still needs two ticks.
    if (targets.length < 2) {
      targets.length = 0;
      for (let y = startYear; y <= endYear; y += 1) targets.push(Date.UTC(y, 0, 1));
    }
  } else {
    const months = timeUnit === 'quarters' ? 3 : timeUnit === 'months' ? 1 : 0;
    if (months === 0) {
      // Weeks/days: no calendar grid narrower than the span; let the
      // existing thinning handle it.
      return undefined;
    }
    const spanMonths = Math.max(1, (max - min) / (30.4368 * DAY_MS));
    const stepMonths = niceCalendarStep(spanMonths / Math.max(targetCount - 1, 1), [1, 2, 3, 6, 12, 24, 60, 120, 240]);
    const start = new Date(min);
    let y = start.getUTCFullYear();
    let m = Math.floor(start.getUTCMonth() / stepMonths) * stepMonths;
    if (Date.UTC(y, m, 1) < min) m += stepMonths;
    while (true) {
      const t = Date.UTC(y, m, 1);
      if (t > max) break;
      if (t >= min) targets.push(t);
      m += stepMonths;
      while (m >= 12) { m -= 12; y += 1; }
    }
  }
  if (targets.length < 2) return undefined;
  if (numberAxis) return targets;
  const chosen = [];
  for (const t of targets) {
    let best = rows[0];
    let bestGap = Math.abs(rows[0].date - t);
    for (const r of rows) {
      const gap = Math.abs(r.date - t);
      if (gap < bestGap) { best = r; bestGap = gap; }
    }
    if (!chosen.some(c => c.date === best.date)) chosen.push(best);
  }
  chosen.sort((a, b) => a.date - b.date);
  // Drop adjacent picks that landed on neighbouring rows of a very fine
  // series (the calendar boundary nearest two rows would duplicate a tick).
  const cleaned = [];
  for (const r of chosen) {
    if (cleaned.length === 0 || r.date !== cleaned[cleaned.length - 1].date) cleaned.push(r);
  }
  return cleaned.length >= 2 ? cleaned.map(r => r.date) : undefined;
}

// Recharts XAxis props applied only when dateMode is on. Date axes with
// explicit calendar ticks use horizontal labels when they fit (year ticks);
// longer month/quarter labels keep the tilted treatment with reserved room.
// A date x-axis rendered with type="number" (fixed xDomain, e.g. the Flow
// replay scrub) gets an explicit tickCount when no ticks were supplied.
export function dateAxisProps(dateMode, { isNumberAxis = false, horizontal = false } = {}) {
  if (!dateMode) return {};
  if (horizontal) {
    return {
      interval: 'preserveStartEnd',
      minTickGap: 16,
      angle: 0,
      textAnchor: 'middle',
      height: 26,
      tickMargin: 6,
      ...(isNumberAxis ? { tickCount: 6 } : {}),
    };
  }
  return {
    interval: 'preserveStartEnd',
    minTickGap: 16,
    angle: -30,
    textAnchor: 'end',
    height: 56,
    tickMargin: 10,
    ...(isNumberAxis ? { tickCount: 6 } : {}),
  };
}

// Axis label: "Date" when the chart is showing real dates, otherwise a
// "Time (unit)" hint (when the model has a named time unit) or plain "Time".
export function xAxisLabel(experimentDefaults, dateMode) {
  if (dateMode) return 'Date';
  const unit = experimentDefaults?.timeUnit;
  if (unit && unit !== 'unitless') return `Time (${unit})`;
  return 'Time';
}
