import { useState, useMemo, memo } from 'react';
import ResultsChart from '../shared/charts/ResultsChart.jsx';
import { useCoarsePointer } from '../shared/useMediaQuery.js';
import { lineStyle, comparisonLineStyle, comparisonRunBadge, seriesValues } from './resultsSeries.js';
import { stableSeriesColor, runColor } from '../shared/charts/seriesColor.js';
import { formatGoalValue, formatMetricNumber, decimalsForRange } from '../shared/charts/formatValue.js';
import t from '../shared/tokens.js';
import { useTheme } from '../shared/ThemeContext.jsx';
import { useMediaQuery } from '../shared/useMediaQuery.js';
import { isCalendarModeEnabled } from '../../engine/calendarTime.js';
import { xAxisLabel } from '../shared/charts/dateAxis.js';
import { IconSearch } from '../shared/Icon.jsx';

// Module-level so `comparisonRuns = NO_RUNS` gives callers that pass nothing
// a *stable* default — a fresh `[]` per render would defeat both this
// component's memoization and each tile's useMemo below.
const NO_RUNS = [];
const NO_BANDS = [];

// The "Per variable" results view — one small chart per output series, laid
// out in an auto-filling grid. Hovering any tile highlights the same time
// point across every other tile (shared `syncId`). Variables hidden via the
// chart legend click-to-hide are filtered out here.
//
// `comparisonRuns` (4A/FN-25, optional): [{ id, label }] — `chartData` must
// already carry each run's `cmp_${id}_${key}` columns (see resultsSeries.js's
// mergeComparisonData); this component only needs the id/label to build the
// extra Line per tile. Unlike the Overlay chart there is no separate legacy
// "baseline" prop here — a caller wanting the quick baseline shown in this
// view passes it as an ordinary entry in comparisonRuns (id: 'baseline').
// `onTraceVariable` (4C/FN-14, optional): id => void — when supplied, each
// tile gets a small "Trace" affordance opening the causes strip rooted on
// that variable. Omitted entirely when not supplied (e.g. a caller that
// hasn't wired the strip yet), so this stays additive.
//
// `xDomain`/`cursorX` (optional): passed straight through to every tile's
// ResultsChart — ResultsFlowReplay.jsx's "growing chart" replay use case
// (a fixed x-axis spanning the full run, plus a marker at the current
// scrub position, so tiles don't rescale as more of `chartData` reveals).
// Both undefined by default, so the other callers (which pass the full,
// non-scrub-truncated chartData and don't need either) are unaffected.
//
// `animate` (optional, default true): Recharts' own line animation on data
// change. ResultsFlowReplay's Diagram tiles pass `false` — there the data
// grows on every scrub tick, so leaving it on animated every tile's line
// ~40×/second during playback.
//
// The default export is memoized: a parent re-render with unchanged props
// (a chart-column resize drag re-renders ResultsFlowReplay ~60×/sec, and
// typing in its filter box re-renders on every keystroke) used to rebuild
// the whole grid and every tile's data. It only actually re-renders when
// one of the props above changes — chartData/cursorX still change on every
// scrub tick, so the Diagram's per-tick update path is unaffected by this.
//
// `fillHeight` (optional, default false): fits tiles to the available
// container height instead of each using a fixed per-breakpoint pixel
// height — for a caller with a genuinely bounded height to fill (a flex
// column with height already resolved down to it, e.g.
// ResultsFlowReplay.jsx's side-by-side panel), not the default page-flow
// stacking every other caller relies on. Its row-height floor matches this
// component's own smallest fixed tier (mobile, below) so neither path ever
// renders a tile so short its curve reads as a flat line.
function ResultsPerVariableGrid({ model, seriesList, chartData, hiddenKeys, dateMode, comparisonRuns = NO_RUNS, onTraceVariable, xDomain, cursorX, eventBands = NO_BANDS, fillHeight = false, animate = true, currentRunLabel = 'This run', showToolbar = true, startAtZero: startAtZeroProp, emptyMessage = 'No variables selected — use Output sections in Settings to choose which ones to display.', showStats = false, result = null }) {
  const { C: d, resolvedThemeId } = useTheme();
  // UX-39: each tile's single line, colored by that variable's position in
  // the FULL seriesList — same scheme SeriesSelectList's swatches and the
  // Overlay chart's legend use, so a variable's color is consistent across
  // every view that shows it, not just adjacency-safe within this one grid
  // (a single-line tile has no adjacency-collision risk on its own, but a
  // mismatched color between here and the Series panel checkbox right next
  // to it would still be a visible inconsistency).
  const chartPalette = resolvedThemeId === 'light' ? t.chartColorsLight : t.chartColors;
  const isMobile = useMediaQuery(`(max-width: ${t.breakpoints.mobile}px)`);
  const isTablet = useMediaQuery(`(max-width: ${t.breakpoints.tablet}px)`);
  const [ownStartAtZero, setStartAtZero] = useState(false);
  // A caller that renders several grids (one per sub-model group) under ONE
  // toolbar of its own passes `startAtZero` and `showToolbar={false}`, so the
  // key and the toggle appear once rather than once per group.
  const startAtZero = startAtZeroProp ?? ownStartAtZero;
  // dateMode comes from the shared ExecutePanel/ResultsSummaryPanel axis
  // toggle; the model-driven default (auto dates) only applies when this
  // grid is used standalone without that toggle threaded down.
  const resolvedDateMode = dateMode !== undefined ? dateMode : isCalendarModeEnabled(model.experimentDefaults);
  const xLabel = xAxisLabel(model.experimentDefaults, resolvedDateMode);

  const visible = hiddenKeys ? seriesList.filter(s => !hiddenKeys.has(s.key)) : seriesList;
  // Per-tile PNG export (user report: "we have a PNG download for the
  // overlay [chart] - can we have that everywhere a diagram is shown") —
  // ResultsChart's own export button is already opt-in via exportFilename,
  // so every tile just needs its own filename, same sanitize-to-filename
  // convention ResultsTable.jsx's CSV download already uses.
  const modelSafeName = (model.name || 'model').replace(/[^a-z0-9]+/gi, '_').toLowerCase();

  if (visible.length === 0) {
    return (
      <p style={{ color: d.textMuted, fontSize: t.fontSize.sm }}>
        {emptyMessage}
      </p>
    );
  }

  // Responsive layout: phone = 1 column, tablet = 2 columns, desktop = 3+
  // columns so the available space is used instead of many tiny tiles.
  // Heights are kept tall enough at every tier that a curve with real
  // variation doesn't visually compress into a flat line (regression:
  // shorter tiers here used to do exactly that).
  const gridColumns = isMobile
    ? 'minmax(280px, 1fr)'
    : isTablet
      ? 'repeat(auto-fill, minmax(320px, 1fr))'
      : 'repeat(auto-fill, minmax(380px, 1fr))';
  const chartHeight = fillHeight ? '100%' : isMobile ? 220 : isTablet ? 240 : 280;

  return (
    <div style={fillHeight ? { display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 } : undefined}>
      {showToolbar && (
        <ResultsGridToolbar
          comparisonRuns={comparisonRuns}
          currentRunLabel={currentRunLabel}
          startAtZero={startAtZero}
          onToggleStartAtZero={() => setStartAtZero(z => !z)}
        />
      )}
      <div
        data-testid="results-chart-grid"
        style={{
          display: 'grid', gridTemplateColumns: gridColumns, gap: t.space.lg,
          // fillHeight: each tile keeps a fixed aspect ratio (below) rather
          // than rows sharing the column's available height via `1fr` —
          // that used to mean a single tile (e.g. after the Diagram view's
          // canvas-click-to-filter narrows the grid to one variable) alone
          // claimed 100% of the column's height, however tall that
          // happened to be ("this looks too vertically stretched"). With
          // rows now sized by their own aspect-ratio-bound content,
          // alignContent:'start' stops the grid from stretching them back
          // out to fill any leftover space when there are few tiles.
          // gridAutoRows:'max-content' is required because the grid itself has
          // a definite height (flex:1 inside the bounded side panel): with
          // plain `auto` tracks and the tile's minHeight:0, CSS Grid divides
          // the finite height between the rows instead of letting them take
          // their aspect-ratio height, so each tile overflowed its row and
          // the charts painted over the tiles below.
          ...(fillHeight ? { flex: '1 1 0%', minHeight: 0, alignContent: 'start', gridAutoRows: 'max-content', overflowY: 'auto' } : {}),
        }}
      >
        {visible.map(s => (
          <ResultTile
            key={s.key}
            series={s}
            seriesList={seriesList}
            chartData={chartData}
            comparisonRuns={comparisonRuns}
            model={model}
            modelSafeName={modelSafeName}
            chartPalette={chartPalette}
            xLabel={xLabel}
            resolvedDateMode={resolvedDateMode}
            xDomain={xDomain}
            cursorX={cursorX}
            eventBands={eventBands}
            startAtZero={startAtZero}
            chartHeight={chartHeight}
            fillHeight={fillHeight}
            animate={animate}
            onTraceVariable={onTraceVariable}
            showStats={showStats}
            result={result}
            currentRunLabel={currentRunLabel}
          />
        ))}
      </div>
    </div>
  );
}

// One tile: its chart title, the optional Trace affordance, and that single
// small-multiple ResultsChart. Split out of the grid (and memoized) so it
// only re-renders when its own data actually changes, and its per-tile
// `seriesData`/`comparisonLines` are real useMemo results rather than being
// rebuilt on every parent render — during Diagram replay the grid's props
// (chartData/cursorX) legitimately change every scrub tick, but a resize
// drag or a keystroke in the parent's filter box used to rebuild every tile
// too.
function ResultTile({ series: s, seriesList, chartData, comparisonRuns, model, modelSafeName, chartPalette, xLabel, resolvedDateMode, xDomain, cursorX, eventBands, startAtZero, chartHeight, fillHeight, animate, onTraceVariable, showStats, result, currentRunLabel }) {
  const { C: d } = useTheme();
  const coarsePointer = useCoarsePointer();
  const [actionsRevealed, setActionsRevealed] = useState(false);
  const showActions = actionsRevealed || coarsePointer;

  // UX-39: the tile's line color comes from this variable's position in the
  // FULL seriesList (see the grid comment above), not from what's visible.
  const color = useMemo(
    () => (comparisonRuns.length > 0 ? runColor(-1, chartPalette) : stableSeriesColor(s.key, seriesList, chartPalette)),
    [s.key, seriesList, chartPalette, comparisonRuns.length],
  );

  const seriesData = useMemo(() => chartData.map(row => {
    const point = { time: row.time, date: row.date, [s.key]: row[s.key] };
    for (const run of comparisonRuns) point[`cmp_${run.id}_${s.key}`] = row[`cmp_${run.id}_${s.key}`];
    return point;
  }), [chartData, s.key, comparisonRuns]);

  const comparisonLines = useMemo(() => comparisonRuns.map((run, runIdx) => {
    const style = comparisonLineStyle(runIdx);
    return {
      key: `cmp_${run.id}_${s.key}`, label: `${s.label} (${run.label})`, unit: s.unit,
      // The tile's title already names the variable: the tooltip says only
      // which run each row is.
      tooltipLabel: run.label,
      color: runColor(runIdx, chartPalette), strokeWidth: 1.75, strokeDasharray: style.strokeDasharray,
      endLabel: comparisonRunBadge(runIdx),
    };
  }), [comparisonRuns, s.key, s.label, s.unit, chartPalette]);

  const chartSeries = useMemo(() => [
    { key: s.key, label: s.label, unit: s.unit, color, ...lineStyle(s.id, model), tooltipLabel: comparisonRuns.length > 0 ? currentRunLabel : undefined },
    ...comparisonLines,
  ], [s.key, s.label, s.unit, s.id, color, model, comparisonLines, comparisonRuns.length, currentRunLabel]);

  // Peak / Avg / Last moved out of the old Metrics cards and onto the tile
  // they describe. Read from the run's own series when the caller passes the
  // result (the exact values), otherwise from this tile's chart rows (the
  // published page and the replay pass chart data only, and do not ask for
  // stats). Never from a comparison line: these are THIS run's numbers.
  const stats = useMemo(() => {
    if (!showStats) return null;
    const values = result
      ? seriesValues(result, s)
      : seriesData.map(row => row[s.key]).filter(v => typeof v === 'number' && Number.isFinite(v));
    if (values.length === 0) return null;
    const min = values.reduce((a, b) => Math.min(a, b), Infinity);
    const max = values.reduce((a, b) => Math.max(a, b), -Infinity);
    return {
      peak: max,
      avg: values.reduce((a, b) => a + b, 0) / values.length,
      last: values[values.length - 1],
      decimals: decimalsForRange(min, max),
    };
  }, [showStats, result, s, seriesData]);

  const chart = (
    <ResultsChart
      mode="small-multiple"
      data={seriesData}
      series={chartSeries}
      syncId="pervar-grid"
      showLegend={false}
      xLabel={xLabel}
      dateMode={resolvedDateMode}
      xDomain={xDomain}
      cursorX={cursorX}
      eventBands={eventBands}
      timeUnit={model?.experimentDefaults?.timeUnit}
      height={chartHeight}
      yDomain={startAtZero ? [0, 'auto'] : undefined}
      animate={animate}
      exportFilename={`${modelSafeName}_${s.label.replace(/[^a-z0-9]+/gi, '_').toLowerCase()}.png`}
      revealExportOnHover
    />
  );

  return (
    <div
      onMouseEnter={() => setActionsRevealed(true)}
      onMouseLeave={() => setActionsRevealed(false)}
      onFocus={() => setActionsRevealed(true)}
      onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setActionsRevealed(false); }}
      style={{
        background: d.surfaceAlt, border: `1px solid ${d.border}`, borderRadius: t.radius.md, padding: t.space.md,
        // Standard shape for every tile, independent of how many
        // there are — see the grid container's own comment above.
        ...(fillHeight ? { display: 'flex', flexDirection: 'column', minHeight: 0, aspectRatio: '16 / 9' } : {}),
      }}
    >
      {/* Same "Name (unit)" convention as the results cards' own
          title, right next to this grid in the same view --
          s.unit is already resolved by resultsSeries.js's
          expandSeries (v.units ?? v.outputUnits off the model
          variable), no new plumbing needed. */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: t.space.xs, marginBottom: t.space.sm, flexShrink: 0 }}>
        <div style={{ fontSize: t.fontSize.sm, fontWeight: t.fontWeight.semibold, color: d.text }}>{s.label}{s.unit ? ` (${s.unit})` : ''}</div>
        {onTraceVariable && (
          <button
            onClick={() => onTraceVariable(s.id)}
            title={`Trace what drives ${s.label}`}
            aria-label={`Trace ${s.label}`}
            style={{ padding: '3px', display: 'flex', border: 'none', background: 'none', color: d.textMuted, cursor: 'pointer', flexShrink: 0, opacity: showActions ? 1 : 0, transition: 'opacity 120ms ease' }}
          ><IconSearch size={13} /></button>
        )}
      </div>
      {/* height="100%" (fillHeight) needs an ancestor with a
          genuinely definite height to resolve against — see
          ResultsChart.jsx's own comment on this exact requirement;
          this wrapper (flex:1, minHeight:0) is that definite
          ancestor, sized by whatever's left after the title row
          above takes its own natural height. */}
      {/* The plain-height case gets its own wrapper too: ResultsChart's root is
          height:100%, and as a direct child of the tile (a stretched grid
          item, so a definite height) that resolved to the whole tile, then
          the title above and the Peak/Avg/Last row below were added on top.
          The tile then overflowed and the stats spilled out of its bottom,
          over the next group's header and legend. Under an auto-height
          wrapper the percentage computes as auto, so the tile is exactly as
          tall as its parts. */}
      {fillHeight ? <div style={{ flex: '1 1 0%', minHeight: 0 }}>{chart}</div> : <div>{chart}</div>}
      {stats && (
        <div style={{
          display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: t.space.xs,
          marginTop: t.space.sm, paddingTop: t.space.xs, borderTop: `1px solid ${d.border}`, flexShrink: 0,
        }}>
          <TileStat label="Peak" value={stats.peak} decimals={stats.decimals} unit={s.unit} color={d.accent} />
          <TileStat label="Avg" value={stats.avg} decimals={stats.decimals} unit={s.unit} color={d.text} />
          <TileStat label="Last" value={stats.last} decimals={stats.decimals} unit={s.unit} color={d.success} />
        </div>
      )}
    </div>
  );
}

// One of the three figures under a tile. The value uses the same compact
// ladder as the chart axis and the old metric cards ("202.3B", "1.2k"), so a
// tile cannot disagree with the axis above it; the hover title keeps the exact
// figure and units. Compact values are short enough for a third of a tile, and
// the labels stay 9px so three columns never collide.
function TileStat({ label, value, unit, color, decimals }) {
  const { C: d } = useTheme();
  return (
    <div style={{ minWidth: 0, textAlign: 'center' }} title={formatGoalValue(value, unit)}>
      <div style={{
        fontSize: t.fontSize.sm, fontWeight: t.fontWeight.semibold, color,
        fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap',
        overflow: 'hidden', textOverflow: 'ellipsis',
      }}>{formatMetricNumber(value, decimals != null ? { decimals } : undefined)}</div>
      <div style={{ fontSize: '10px', fontWeight: t.fontWeight.semibold, color: d.textMuted, textTransform: 'uppercase', letterSpacing: '0.04em' }}>{label}</div>
    </div>
  );
}

// The key to the lines and the "Start at zero" toggle above the tiles.
// Exported so a caller that splits the tiles into several grids (the
// published page, one grid per sub-model) can show it once above them all.
// `currentRunLabel` names the solid line: "This run" in the app, "Baseline"
// on the published comparison, where the solid line is the Baseline.
export function ResultsGridToolbar({ comparisonRuns = NO_RUNS, currentRunLabel = 'This run', startAtZero, onToggleStartAtZero, showStartAtZero = true }) {
  const { C: d, resolvedThemeId } = useTheme();
  const chartPalette = resolvedThemeId === 'light' ? t.chartColorsLight : t.chartColors;
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: t.space.md, marginBottom: t.space.sm, flexWrap: 'wrap', flexShrink: 0 }}>
      {/* Each tile below is a small-multiple chart with its own legend
          turned off (repeating "Current" + a comparison run's name on
          every one of a dozen tiles is more noise than signal) — so
          without this, a comparison line's dashing/fade is meaningless
          to anyone who hasn't read the code. One shared key instead,
          matching each run's actual on-chart style exactly
          (comparisonLineStyle(runIdx) — same call the tiles below use). */}
      {comparisonRuns.length > 0 && (
        <div style={{ display: 'flex', alignItems: 'center', gap: t.space.md, flexWrap: 'wrap', fontSize: t.fontSize.xs, color: d.textMuted }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
            <svg width="20" height="2" aria-hidden="true"><line x1="0" y1="1" x2="20" y2="1" stroke={runColor(-1, chartPalette)} strokeWidth="2" /></svg>
            {currentRunLabel}
          </span>
          {comparisonRuns.map((run, runIdx) => {
            const style = comparisonLineStyle(runIdx);
            const badge = comparisonRunBadge(runIdx);
            return (
              <span key={run.id} style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                <svg width="20" height="2" aria-hidden="true">
                  <line x1="0" y1="1" x2="20" y2="1" stroke={runColor(runIdx, chartPalette)} strokeWidth="2" strokeDasharray={style.strokeDasharray} />
                </svg>
                {/* Matches the "R1"/"R2" label printed at that run's own
                    line-end in every tile below (ResultsChart's
                    `endLabel`) — a short on-chart tag is far easier to
                    read back against a real, curving line than the dash
                    pattern alone, especially once the run's own label is
                    a long override summary like the ones here. */}
                <span style={{ fontWeight: t.fontWeight.bold, color: d.text }}>{badge}</span>
                <span>{run.label}</span>
              </span>
            );
          })}
        </div>
      )}
      {showStartAtZero && (
      <button
        onClick={onToggleStartAtZero}
        aria-pressed={startAtZero}
        style={{ padding: '5px 12px', border: `1px solid ${d.border}`, borderRadius: t.radius.md, background: startAtZero ? d.accent : 'none', color: startAtZero ? d.accentText : d.text, cursor: 'pointer', fontSize: t.fontSize.xs, marginLeft: 'auto' }}
      >{startAtZero ? 'Zoom to range' : 'Start at zero'}</button>
      )}
    </div>
  );
}

export default memo(ResultsPerVariableGrid);
