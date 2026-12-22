import { useMemo, useRef, useState } from 'react';
import { LineChart, Line, Area, XAxis, YAxis, CartesianGrid, Tooltip, Legend, Brush, ResponsiveContainer, ReferenceDot, ReferenceLine, ReferenceArea } from 'recharts';
import t from '../tokens.js';
import { useTheme } from '../ThemeContext.jsx';
import { colorForId } from './seriesColor.js';
import { formatAxisTick, formatDateTick, formatDateAtStep, stepMsOf, decimalsForStep, decimalsForRange } from './formatValue.js';
import { dateAxisProps, dateTicksFor } from './dateAxis.js';
import { exportChartAsPng } from './chartExport.js';
import { isStaleAppError } from '../loadHtml2canvas.js';
import { IconDownload } from '../Icon.jsx';
import { useCoarsePointer } from '../useMediaQuery.js';
import ChartTooltip from './ChartTooltip.jsx';

function stripBaselinePrefix(dataKey) {
  return typeof dataKey === 'string' && dataKey.startsWith('baseline_') ? dataKey.slice(9) : dataKey;
}

// Tooltip header for a plain (non-calendar) time axis: "t = 12.5", a
// fractional DT step's float noise trimmed.
function formatTimeLabel(v) {
  return typeof v === 'number' && Number.isFinite(v) ? `t = ${Number(v.toPrecision(6))}` : v;
}

// Default y-axis domain when a caller doesn't pass yDomain — 10% padding on
// each side of the actual rendered data (Recharts calls this with the real
// dataMin/dataMax it already computed across every Line/Area/band, so band
// edges are included for free) so a narrow-range series isn't force-zeroed
// (Recharts' own domain default is [0, 'auto']) or drawn touching the plot's
// top/bottom edge. A degenerate all-equal series (span === 0, e.g. a flat
// constant line) falls back to a small fixed pad instead of a zero-height
// domain. Recharts' domain-function signature is ([dataMin, dataMax],
// allowDataOverflow) => [min, max] — a single destructured-tuple arg, not
// two positional numbers (see node_modules/recharts/types/util/types.d.ts).
export function paddedAutoDomain([dataMin, dataMax]) {
  if (typeof dataMin !== 'number' || typeof dataMax !== 'number' || !Number.isFinite(dataMin) || !Number.isFinite(dataMax)) {
    // A genuinely numeric fallback, not Recharts' own 'auto' sentinel —
    // this function is always passed to Recharts as a domain FUNCTION
    // (`domain={fn}`), and Recharts only substitutes the string 'auto' for
    // a real computed value when it appears in a raw domain ARRAY prop;
    // isFunction(specifiedDomain) skips that substitution entirely, so a
    // literal 'auto' returned from here can flow straight into Recharts'
    // tick-generation math and throw (regression investigation: a
    // Causes-Strip crash, "[DecimalError] Invalid argument: NaN"/"auto").
    return [0, 1];
  }
  const span = dataMax - dataMin;
  const pad = span > 0 ? span * 0.1 : (Math.abs(dataMax) * 0.1 || 1);
  return [dataMin - pad, dataMax + pad];
}

// Evenly spaced "nice" ticks (1 / 2 / 2.5 / 5 × 10^n) inside a padded domain.
//
// Recharts' own fixed-domain generator (recharts-scale's
// getTickValuesFixedDomain) starts at the exact min and appends the exact max,
// and its `0.99 × step` cutoff then drops the tick just below max whenever the
// range is not a whole number of steps. A padded domain is almost never a
// whole number of steps, so a 5-tick axis could show four with a double gap at
// the top — the reported 25.8B / 27.8B / 29.8B / 33.6B y-axis, with 31.8B
// missing. Passing explicit ticks on the usual ladder removes the ragged end;
// the padded domain is untouched, so a series still doesn't touch the edge.
export function niceTicks(min, max, count = 5) {
  if (typeof min !== 'number' || typeof max !== 'number' || !Number.isFinite(min) || !Number.isFinite(max)) return undefined;
  const lo = Math.min(min, max);
  const hi = Math.max(min, max);
  // A flat series is Recharts' own single-value branch; leave it alone.
  if (lo === hi) return undefined;
  const raw = (hi - lo) / Math.max(count - 1, 1);
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const normalised = raw / magnitude;
  const step = (normalised <= 1 ? 1 : normalised <= 2 ? 2 : normalised <= 2.5 ? 2.5 : normalised <= 5 ? 5 : 10) * magnitude;
  const first = Math.ceil(lo / step) * step;
  const intervals = Math.floor((hi - first) / step + 1e-9);
  if (intervals < 1) return undefined;
  const ticks = [];
  for (let i = 0; i <= intervals; i++) ticks.push(Number((first + i * step).toPrecision(12)));
  return ticks;
}

// The auto y axis for a data extent: 10% padding, evenly spaced nice ticks,
// and the ticks extended to cover the data's own top and bottom so a line
// never ends above the highest labelled tick (orders_cancelled peaked at
// 13.1k while the old ticks stopped at 10k). The domain is stretched to
// keep padding beyond those ticks. Also returns the decimal count the tick
// step needs, so a narrow range (0.27-0.34) does not print 0.3 on every
// tick.
export function buildAutoYAxis(extent) {
  if (!extent) return null;
  const [dataMin, dataMax] = extent;
  const padded = paddedAutoDomain(extent);
  const span = dataMax - dataMin;
  const pad = span > 0 ? span * 0.1 : (Math.abs(dataMax) * 0.1 || 1);
  let ticks = niceTicks(padded[0], padded[1]);
  let domain = padded;
  if (ticks && ticks.length >= 2) {
    const step = ticks[1] - ticks[0];
    ticks = [...ticks];
    let first = ticks[0];
    let last = ticks[ticks.length - 1];
    while (last < dataMax - 1e-9 * Math.max(1, Math.abs(dataMax))) {
      last = Number((last + step).toPrecision(12));
      ticks.push(last);
    }
    while (first > dataMin + 1e-9 * Math.max(1, Math.abs(dataMin))) {
      first = Number((first - step).toPrecision(12));
      ticks.unshift(first);
    }
    domain = [Math.min(padded[0], first - pad), Math.max(padded[1], last + pad)];
    return { domain, ticks, decimals: decimalsForStep(step) };
  }
  return { domain, ticks, decimals: decimalsForRange(dataMin, dataMax) };
}

// The y values a chart will actually plot, for the default domain and ticks.
// Mirrors what Recharts feeds a domain function — visible series, baseline
// series, band edges and medians — so the two can't disagree about the extent
// (a hidden series is excluded, as Recharts excludes it).
export function yExtent({ data, series = [], baselineSeries = [], bands = [], referenceDots = [], hiddenKeys } = {}) {
  let min = Infinity;
  let max = -Infinity;
  const consider = v => {
    if (typeof v !== 'number' || !Number.isFinite(v)) return;
    if (v < min) min = v;
    if (v > max) max = v;
  };
  for (const row of data || []) {
    if (!row) continue;
    for (const s of series) if (!hiddenKeys?.has(s.key)) consider(row[s.key]);
    for (const s of baselineSeries) if (!hiddenKeys?.has(s.key)) consider(row[`baseline_${s.key}`]);
    for (const b of bands) {
      consider(row[b.outer?.[0]]);
      consider(row[b.outer?.[1]]);
      consider(row[b.inner?.[0]]);
      consider(row[b.inner?.[1]]);
      consider(row[b.median]);
    }
  }
  for (const dot of referenceDots) consider(dot?.value);
  return Number.isFinite(min) && Number.isFinite(max) ? [min, max] : null;
}

// Shared line-chart primitive for every results view (Overlay, Per-variable
// grid, Scenario/Sensitivity comparisons, Run history).
// Deliberately model-unaware — callers resolve `series`/`data` themselves
// (see resultsSeries.js / buildOverlayChartData) — so it works equally for
// "one line per output variable" and "one line per run" call sites.
export default function ResultsChart({
  mode = 'overlay', // 'overlay' | 'small-multiple'
  data,
  series = [],
  height,
  xLabel,
  showTooltip = true,
  showLegend = mode === 'overlay',
  hiddenKeys,
  onToggleKey,
  syncId,
  brush = false,
  baselineSeries,
  referenceDots = [], // [{ time, value, color, label? }]
  // Event bands: [{ time, date, label }]. Each shades from the event's time to
  // the end of the run, so a switched-on event reads as the period it applies to.
  eventBands = [],
  // Confidence bands (R33/Phase 2, Monte Carlo) — additive, alongside
  // `series`, not a replacement: [{ key, label, color, outer: [lowKey,
  // highKey], inner?: [lowKey, highKey], median?: medianKey }], where every
  // *Key names a field already present in `data` rows (computePercentileBands
  // in engine/monteCarlo.js already returns rows shaped exactly like that —
  // {time, p5, p25, p50, p75, p95} — so no separate data-merging step is
  // needed at the call site). `outer`/`inner` render as a filled Recharts
  // "range area" (a dataKey that returns [low, high] rather than a single
  // value — supported since Recharts 2.1, see Area.js's Array.isArray(value)
  // branch), `median` as a solid Line. Only `outer`+`median` get a legend
  // entry (`inner` is visually implied by the darker overlap, a second
  // legend row for it would be redundant).
  bands = [],
  exportFilename,
  emptyMessage = 'No data to display.',
  loading = false,
  dateMode = false,
  // Animate lines on data change / mount (Recharts' default). Turned off
  // for the Diagram replay's tile grid (ResultsFlowReplay): there every
  // scrub tick grows `data`, so per-tile line animations fired ~40×/second
  // during playback and were the single largest cost in that view.
  animate = true,
  // The model's Time unit — passed along to formatDateTick so date labels
  // match the run's granularity (years -> "2026", months -> "Jul 2026", …).
  // Left undefined keeps the full-date default, so non-date callers (and
  // any caller that predates the prop) are unaffected.
  timeUnit,
  // Fixes the x-axis range regardless of how many rows are in `data` —
  // [min, max], same units/x-field as `data`'s own rows (dateMode ? 'date'
  // : 'time'). Used by ResultsFlowReplay.jsx so a chart revealing only
  // part of a run (up to the current scrub position) doesn't rescale/jump
  // its axis as more points arrive; the line just visibly grows within a
  // fixed range. Left undefined (the default) keeps every other caller's
  // existing implicit 'category' axis behavior unchanged.
  xDomain,
  // Draws a vertical "current position" marker at this x-value (same
  // units as xDomain/data's x-field). Omit for no marker — every existing
  // caller today.
  cursorX,
  // y-axis domain override — [min, max], each element a number or a
  // Recharts domain keyword ('auto', 'dataMin', 'dataMax'). Left undefined
  // (the default) uses paddedAutoDomain above instead of Recharts' own
  // zero-forcing default. Callers with a "Start at zero" toggle pass
  // `[0, 'auto']` when it's on.
  yDomain,
  revealExportOnHover = false,
}) {
  const { C: d, resolvedThemeId } = useTheme();
  const coarsePointer = useCoarsePointer();
  const containerRef = useRef(null);
  const [exporting, setExporting] = useState(false);
  const [exportStale, setExportStale] = useState(false);
  const [exportActionsRevealed, setExportActionsRevealed] = useState(false);
  const chartPalette = resolvedThemeId === 'light' ? t.chartColorsLight : t.chartColors;

  const resolvedHeight = height ?? (mode === 'overlay' ? 320 : 120);
  const tickFontSize = mode === 'small-multiple' ? t.chartTick.small : t.chartTick.base;
  const unitByKey = Object.fromEntries((series || []).map(s => [s.key, s.unit]));
  // Optional shorter name for the hover tooltip (e.g. just the run name on a
  // per-variable tile whose title already names the variable).
  const tooltipLabelByKey = Object.fromEntries([
    ...(series || []).filter(s => s.tooltipLabel).map(s => [s.key, s.tooltipLabel]),
    ...(baselineSeries || []).filter(s => s.tooltipLabel).map(s => [`baseline_${s.key}`, s.tooltipLabel]),
  ]);

  // UX-38: units never appeared on the axis itself, only in the tooltip —
  // scoped to 'overlay' mode only ("closes the overlay gap" per the
  // review; small-multiple tiles already show "Name (unit)" as their own
  // title in ResultsPerVariableGrid, and Metric cards show units too, so
  // this would be redundant there). Only *visible* series count — a
  // hidden line's unit shouldn't force a "mixed units" warning that
  // disappears the moment the reader hides the one outlier.
  const visibleUnits = mode === 'overlay'
    ? new Set((series || []).filter(s => !hiddenKeys?.has(s.key)).map(s => s.unit).filter(Boolean))
    : new Set();
  const singleUnit = visibleUnits.size === 1 ? [...visibleUnits][0] : null;
  const mixedUnits = visibleUnits.size > 1;
  // Only suffix legend/tooltip labels when units are actually mixed — if
  // there's one shared unit it's already on the axis, repeating it on
  // every entry would just be noise.
  const seriesForRender = mixedUnits
    ? series.map(s => (s.unit ? { ...s, label: `${s.label} (${s.unit})` } : s))
    : series;

  // Default y-axis domain and ticks (no yDomain override). The domain is the
  // same 10% pad as before; the ticks are computed here because Recharts'
  // own fixed-domain generator drops the tick just below a non-aligned max
  // (see niceTicks). Null when there is nothing numeric to plot, in which
  // case the domain falls back to the paddedAutoDomain function.
  const extentValue = useMemo(
    () => yExtent({ data, series, baselineSeries, bands, referenceDots, hiddenKeys }),
    [data, series, baselineSeries, bands, referenceDots, hiddenKeys],
  );
  const autoYAxis = useMemo(() => {
    if (yDomain) return null;
    return buildAutoYAxis(extentValue);
  }, [yDomain, extentValue]);

  // A numeric y range for the tooltip to judge which half of the plot the
  // lines at the cursor are in (ChartTooltip). Keyword ends of a yDomain
  // override ('auto', 'dataMin', …) fall back to the data's own extent.
  const tooltipYDomain = useMemo(() => {
    if (autoYAxis) return autoYAxis.domain;
    if (!extentValue) return null;
    const lo = typeof yDomain?.[0] === 'number' ? yDomain[0] : extentValue[0];
    const hi = typeof yDomain?.[1] === 'number' ? yDomain[1] : extentValue[1];
    return [lo, hi];
  }, [autoYAxis, yDomain, extentValue]);
  const yAxisDecimals = autoYAxis?.decimals ?? (extentValue ? decimalsForRange(extentValue[0], extentValue[1]) : null);
  const xDateTicks = useMemo(
    () => (dateMode ? dateTicksFor(data, timeUnit, { numberAxis: !!xDomain }) : undefined),
    [dateMode, data, timeUnit, xDomain],
  );
  const dateAxisHorizontal = dateMode && xDateTicks
    ? (timeUnit === 'years' ? xDateTicks.length <= 8 : xDateTicks.length <= 3)
    : false;

  // A short `s.endLabel` (e.g. "R1") prints right at that series' own last
  // plotted point — see resultsSeries.js's comparisonRunBadge for why: on a
  // small-multiple tile the legend is off and the shared run-style key
  // lives elsewhere on the page, so decoding "which run is this curve"
  // otherwise means reading a dash pattern back off a real, curving,
  // often-anti-aliased line. Additive/opt-in — undefined `endLabel` (every
  // pre-existing caller) renders nothing extra.
  function lastValidIndex(dataKey) {
    if (!data) return -1;
    for (let i = data.length - 1; i >= 0; i--) {
      const v = data[i]?.[dataKey];
      if (typeof v === 'number' && Number.isFinite(v)) return i;
    }
    return -1;
  }

  function endLabelRenderer(s) {
    const lastIdx = lastValidIndex(s.key);
    const color = s.color ?? colorForId(s.colorKey ?? s.key, chartPalette);
    return (props) => {
      if (lastIdx < 0 || props.index !== lastIdx) return null;
      return (
        <text
          key={`${s.key}-endlabel`}
          x={props.x} y={props.y}
          dx={-4} dy={-4}
          fontSize={9} fontWeight={700}
          fill={color}
          textAnchor="end"
        >
          {s.endLabel}
        </text>
      );
    };
  }

  function handleLegendClick(entry) {
    if (!onToggleKey) return;
    onToggleKey(stripBaselinePrefix(entry.dataKey));
  }

  function legendFormatter(value, entry) {
    const hidden = onToggleKey && hiddenKeys?.has(stripBaselinePrefix(entry.dataKey));
    return (
      // UX-40: strikethrough alone only communicates "this one's hidden"
      // AFTER the fact — nothing signalled beforehand that clicking a
      // legend entry does anything at all.
      <span
        title={onToggleKey ? (hidden ? 'Click to show' : 'Click to hide') : undefined}
        style={{ textDecoration: hidden ? 'line-through' : 'none', opacity: hidden ? 0.5 : 1, cursor: onToggleKey ? 'pointer' : 'default' }}
      >
        {value}
      </span>
    );
  }

  async function handleExport() {
    if (exportStale) { window.location.reload(); return; }
    if (!containerRef.current || exporting) return;
    setExporting(true);
    try {
      await exportChartAsPng(containerRef.current, exportFilename, d.surface);
    } catch (err) {
      // Loop was updated while this page was open; only a reload fixes it.
      if (isStaleAppError(err)) setExportStale(true);
    } finally {
      setExporting(false);
    }
  }

  const placeholderStyle = {
    height: resolvedHeight, display: 'flex', alignItems: 'center', justifyContent: 'center',
    border: `1px dashed ${d.border}`, borderRadius: t.radius.md, color: d.textMuted, fontSize: t.fontSize.xs,
  };

  const isEmpty = !loading && (!data || data.length === 0 || ((!series || series.length === 0) && bands.length === 0));
  const xKey = dateMode ? 'date' : 'time';

  return (
    // display:flex/height:'100%'/minHeight:0 here (and on containerRef
    // below) exist for exactly one reason: when a caller passes
    // height="100%" instead of a pixel number (ResultsFlowReplay.jsx's
    // side-by-side chart/table split, so the chart fills whatever share
    // of the column the split gives it), Recharts' ResponsiveContainer
    // sets height:100% on ITS OWN root div, which needs every ancestor up
    // to a genuinely definite (non-auto) height for that percentage to
    // resolve — otherwise it collapses to 0 and the chart silently renders
    // nothing. Plain unstyled block divs (what this used to be) don't
    // propagate a flex ancestor's resolved size to their own children;
    // only an explicit height:100% at each level does. Harmless for every
    // other (pixel-height) caller: with no definite ancestor to resolve
    // against, height:100% here just computes as 'auto', and flex:1 on an
    // auto-sized flex container has no free space to grow into, so this
    // div still just shrink-wraps around ResponsiveContainer's own
    // explicit pixel height exactly as before.
    <div
      onMouseEnter={() => setExportActionsRevealed(true)}
      onMouseLeave={() => setExportActionsRevealed(false)}
      onFocus={() => setExportActionsRevealed(true)}
      onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setExportActionsRevealed(false); }}
      style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}
    >
      {exportFilename && !loading && !isEmpty && (
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: t.space.xs, flexShrink: 0 }}>
          <button
            // stopPropagation on both click and keydown — some callers
            // (e.g. CausesStripPanel's clickable driver tiles) wrap a whole
            // ResultsChart in their own onClick/onKeyDown for an unrelated
            // action (re-rooting the trace); without this, clicking or
            // Enter/Space-ing this button would also fire that ancestor's
            // handler, since both click and keydown bubble.
            onClick={e => { e.stopPropagation(); handleExport(); }}
            onKeyDown={e => e.stopPropagation()}
            disabled={exporting}
            style={{ padding: '5px 12px', display: 'flex', alignItems: 'center', gap: '5px', border: `1px solid ${d.border}`, borderRadius: t.radius.md, background: 'none', cursor: exporting ? 'default' : 'pointer', fontSize: t.fontSize.xs, color: d.text, opacity: exporting ? 0.6 : (revealExportOnHover && !coarsePointer && !exportActionsRevealed ? 0 : 1), transition: 'opacity 120ms ease' }}
          >{exporting ? 'Exporting…' : exportStale ? 'Reload to export' : <><IconDownload size={12} />PNG</>}</button>
        </div>
      )}
      <div ref={containerRef} style={{ flex: 1, minHeight: 0 }}>
        {loading ? (
          <div style={placeholderStyle}>Loading…</div>
        ) : isEmpty ? (
          <div style={placeholderStyle}>{emptyMessage}</div>
        ) : (
          <ResponsiveContainer width="100%" height={resolvedHeight}>
            <LineChart data={data} syncId={syncId} margin={{ top: 5, right: mode === 'overlay' ? 20 : 5, bottom: 5, left: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke={d.chartGrid} vertical={false} />
              <XAxis
                dataKey={xKey} stroke={d.textMuted} tick={{ fontSize: tickFontSize, fill: d.textMuted }}
                tickFormatter={dateMode ? v => formatDateTick(v, timeUnit) : undefined}
                label={xLabel ? { value: xLabel, position: 'insideBottomRight', offset: mode === 'overlay' ? -5 : -3, fontSize: tickFontSize, fill: d.textMuted } : undefined}
                type={xDomain ? 'number' : undefined} domain={xDomain}
                {...(xDateTicks ? { ticks: xDateTicks, interval: 0 } : {})}
                {...dateAxisProps(dateMode, { isNumberAxis: !!xDomain, horizontal: dateAxisHorizontal })}
              />
              <YAxis
                stroke={d.textMuted} tick={{ fontSize: tickFontSize, fill: d.textMuted }}
                width={mode === 'small-multiple' ? 40 : undefined}
                tickFormatter={v => formatAxisTick(v, { decimals: yAxisDecimals })}
                domain={yDomain ?? autoYAxis?.domain ?? paddedAutoDomain}
                ticks={yDomain ? undefined : autoYAxis?.ticks}
                label={singleUnit ? { value: singleUnit, angle: -90, position: 'insideLeft', fontSize: tickFontSize, fill: d.textMuted } : undefined}
              />
              {showTooltip && (
                // Compact tooltip (ChartTooltip.jsx): unit once in the
                // header, short names, pinned to the top of the plot (it
                // moves itself to the bottom when the lines at the cursor
                // are up there) and set further off the cursor
                // horizontally, so it no longer sits on the lines it reads.
                <Tooltip
                  offset={18}
                  position={{ y: 5 }}
                  isAnimationActive={false}
                  wrapperStyle={{ zIndex: 5 }}
                  content={(
                    <ChartTooltip
                      labelFormatter={dateMode ? v => formatDateAtStep(v, stepMsOf(data, row => row?.date), timeUnit) : formatTimeLabel}
                      unitByKey={unitByKey}
                      tooltipLabelByKey={tooltipLabelByKey}
                      keyOf={stripBaselinePrefix}
                      yDomain={tooltipYDomain}
                      colors={{ background: d.surfaceAlt, border: d.border, text: d.text, muted: d.textMuted }}
                    />
                  )}
                />
              )}
              {showLegend && (
                // Recharts allocates the legend's height out of the SAME
                // fixed `resolvedHeight` given to the whole chart — with
                // few series that's invisible, but with many the legend
                // wraps to several rows and squeezes the actual plot area
                // down with it (the "compressed graph" reported with many
                // parameters visible). A fixed `height` + matching
                // scrollable wrapperStyle caps the legend's footprint
                // regardless of series count, so the plot's share of
                // resolvedHeight stays constant instead of shrinking
                // further every time another series is shown.
                <Legend
                  height={64}
                  wrapperStyle={{ fontSize: '12px', color: d.textMuted, maxHeight: '64px', overflowY: 'auto', paddingTop: '4px' }}
                  onClick={onToggleKey ? handleLegendClick : undefined}
                  formatter={legendFormatter}
                />
              )}
              {bands.flatMap(b => [
                b.outer && (
                  <Area
                    key={`${b.key}-outer`} type="monotone"
                    dataKey={row => [row[b.outer[0]], row[b.outer[1]]]}
                    stroke="none" fill={b.color ?? d.accent} fillOpacity={0.15}
                    isAnimationActive={false} connectNulls
                    name={b.outerLabel ?? `${b.label} (5th–95th percentile)`}
                  />
                ),
                b.inner && (
                  <Area
                    key={`${b.key}-inner`} type="monotone"
                    dataKey={row => [row[b.inner[0]], row[b.inner[1]]]}
                    stroke="none" fill={b.color ?? d.accent} fillOpacity={0.3}
                    isAnimationActive={false} connectNulls
                    legendType="none"
                  />
                ),
                b.median && (
                  <Line
                    key={`${b.key}-median`} type="monotone" dataKey={b.median}
                    name={b.medianLabel ?? `${b.label} (median)`}
                    stroke={b.color ?? d.accent} strokeWidth={2} dot={false}
                    isAnimationActive={false}
                  />
                ),
              ].filter(Boolean))}
              {seriesForRender.map(s => (
                <Line
                  key={s.key} type="monotone" dataKey={s.key} name={s.label}
                  stroke={s.color ?? colorForId(s.colorKey ?? s.key, chartPalette)}
                  strokeWidth={s.strokeWidth ?? 2} strokeDasharray={s.strokeDasharray}
                  // 4A: optional per-line opacity — additive, undefined for
                  // every pre-4A caller (full opacity, unchanged). Lets
                  // ResultsOverlayChart/ResultsPerVariableGrid render
                  // comparison-run lines faded via the ordinary `series`
                  // array instead of a separate baseline-only prop.
                  strokeOpacity={s.opacity}
                  dot={false} hide={hiddenKeys?.has(s.key)}
                  isAnimationActive={animate}
                  label={s.endLabel ? endLabelRenderer(s) : undefined}
                />
              ))}
              {/* UX-39: baseline used to reuse the same 6 3 dash as the
                  flow-kind line style, so a dashed flow's baseline overlay
                  was visually indistinguishable from an ordinary (non-
                  baseline) flow line. Reduced opacity + a thinner stroke
                  reads as "the same line, faded" regardless of the
                  primary line's own dash — leaving dash exclusively a
                  kind signal (solid stock / dashed flow / dotted
                  auxiliary, see UX-40's legend key below). */}
              {baselineSeries?.map(s => (
                <Line
                  key={`baseline_${s.key}`} type="monotone" dataKey={`baseline_${s.key}`}
                  name={mixedUnits && s.unit ? `${s.label} (baseline, ${s.unit})` : `${s.label} (baseline)`}
                  stroke={s.color ?? colorForId(s.colorKey ?? s.key, chartPalette)}
                  strokeWidth={1.25} opacity={0.55}
                  dot={false} hide={hiddenKeys?.has(s.key)}
                  isAnimationActive={animate}
                />
              ))}
              {referenceDots.map((dot, i) => (
                <ReferenceDot
                  key={i}
                  x={dateMode ? dot.date : dot.time}
                  y={dot.value}
                  r={4}
                  fill={dot.color || d.accent}
                  stroke="none"
                  label={dot.label ? { value: dot.label, position: 'top', fontSize: 10, fill: d.textMuted } : false}
                />
              ))}
              {eventBands.length > 0 && (() => {
                const end = data.reduce((m, row) => Math.max(m, row?.[xKey] ?? -Infinity), -Infinity);
                const starts = eventBands.map(b => ({ ...b, x: dateMode ? b.date : b.time }));
                return starts.filter(b => b.x != null && b.x < end).map((b, i) => (
                  <ReferenceArea
                    key={`event_${i}`}
                    x1={b.x} x2={end}
                    fill={d.accent} fillOpacity={0.08} stroke="none" ifOverflow="extendDomain"
                    label={{ value: b.label, position: 'insideTopLeft', fontSize: 10, fill: d.textMuted }}
                  />
                ));
              })()}
              {cursorX != null && <ReferenceLine x={cursorX} stroke={d.accent} strokeDasharray="4 3" ifOverflow="extendDomain" />}
              {brush && <Brush dataKey={xKey} tickFormatter={dateMode ? v => formatDateTick(v, timeUnit) : undefined} height={20} stroke={d.accent} fill={d.surfaceAlt} travellerWidth={8} />}
            </LineChart>
          </ResponsiveContainer>
        )}
        {/* UX-38: visible series don't share one unit — the axis can't
            state it for them, so say so explicitly instead of leaving a
            unitless axis to imply everything's comparable. UX-40: the
            solid/dashed/dotted kind encoding (see resultsSeries.js's
            lineStyle) is otherwise undocumented anywhere on the chart
            itself. Both scoped to 'overlay' + showLegend specifically —
            not just showLegend — because ModelFitPanel's MiniFitChart is a
            small-multiple chart that also sets showLegend, but its two
            series ("Observed"/"Simulated") aren't stock/flow/auxiliary
            kinds at all; the kind-encoding key would be actively wrong
            there, not just redundant. */}
        {mode === 'overlay' && showLegend && !loading && !isEmpty && (
          <div style={{ textAlign: 'center', fontSize: '10px', color: d.textMuted, flexShrink: 0, paddingTop: '2px', lineHeight: 1.6 }}>
            {mixedUnits && <div>Mixed units — see legend</div>}
            <div>— stock · - - flow · ··· auxiliary</div>
          </div>
        )}
      </div>
    </div>
  );
}
