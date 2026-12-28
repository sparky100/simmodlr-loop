import React, { useMemo, useState } from 'react';
import ResultsChart from '../shared/charts/ResultsChart.jsx';
import { lineStyle, comparisonLineStyle, comparisonRunBadge } from './resultsSeries.js';
import { isCalendarModeEnabled } from '../../engine/calendarTime.js';
import { xAxisLabel } from '../shared/charts/dateAxis.js';
import { buildEmpiricalReferenceDots } from './empiricalData.js';
import { stableSeriesColor, runColor } from '../shared/charts/seriesColor.js';
import t from '../shared/tokens.js';
import { useTheme } from '../shared/ThemeContext.jsx';

// Normalize every series to a 0–100 scale based on its own range. Baselines
// use the same min/max as the primary series so the two lines are comparable.
// `comparisonRuns` (4A, optional): [{ id, series: [{key,...}] }] — additional
// saved-run comparisons beyond the single legacy baseline (see ExecutePanel's
// baselineRef), normalised against the SAME primary-series range for the
// same reason the baseline is: comparability is the entire point of
// "normalize scales". Defaults to [] so every pre-4A 3-arg call is unaffected.
export function normalizeOverlayData(data, seriesList, baselineSeries, comparisonRuns = []) {
  if (!data || data.length === 0) return data;
  const normalized = data.map(row => ({ ...row }));
  for (const s of seriesList) {
    const values = data.map(row => row[s.key]).filter(v => typeof v === 'number' && Number.isFinite(v));
    if (values.length === 0) continue;
    // Not Math.min/max(...values): spreading a long time series as call
    // arguments blows V8's call-stack limit past roughly 100k elements — an
    // ordinary outcome for a fine-timestep, long-horizon run.
    const min = values.reduce((a, b) => Math.min(a, b), Infinity);
    const max = values.reduce((a, b) => Math.max(a, b), -Infinity);
    const range = max - min;
    for (let i = 0; i < normalized.length; i++) {
      const v = data[i][s.key];
      if (typeof v !== 'number' || !Number.isFinite(v)) continue;
      normalized[i][s.key] = range === 0 ? 50 : Math.round(((v - min) / range) * 10000) / 100;
    }
    const baselineKey = `baseline_${s.key}`;
    if (baselineSeries?.some(bs => bs.key === s.key)) {
      for (let i = 0; i < normalized.length; i++) {
        const v = data[i][baselineKey];
        if (typeof v !== 'number' || !Number.isFinite(v)) continue;
        normalized[i][baselineKey] = range === 0 ? 50 : Math.round(((v - min) / range) * 10000) / 100;
      }
    }
    for (const run of comparisonRuns) {
      const key = `cmp_${run.id}_${s.key}`;
      for (let i = 0; i < normalized.length; i++) {
        const v = data[i][key];
        if (typeof v !== 'number' || !Number.isFinite(v)) continue;
        normalized[i][key] = range === 0 ? 50 : Math.round(((v - min) / range) * 10000) / 100;
      }
    }
  }
  return normalized;
}

// The "Overlay" results view — all output series on one line chart, with an
// optional faded/dashed baseline overlay for comparison against the last
// non-slider run (see ExecutePanel's baselineRef), a clickable legend to
// show/hide individual series, a time-range brush, and PNG export.
export default function ResultsOverlayChart({
  model, seriesList, combinedChartData, showBaseline, baselineSeries,
  hiddenKeys, onToggleKey, result, dateMode,
  // 4A: additional saved-run comparisons beyond the single legacy baseline -
  // [{ id, label, series: [{key,label,unit}] }]. `combinedChartData` must
  // already carry each run's `cmp_${id}_${key}` columns (ExecutePanel/
  // ResultsSummaryPanel build these via resultsSeries.js's
  // mergeComparisonData before passing combinedChartData down).
  comparisonRuns = [],
  // Controlled "Start at zero" from the shared Results toolbar; standalone
  // callers keep their own toggle and the button.
  startAtZero: startAtZeroProp,
  onToggleStartAtZero,
  showStartAtZero = true,
}) {
  const { C: d, resolvedThemeId } = useTheme();
  const chartPalette = resolvedThemeId === 'light' ? t.chartColorsLight : t.chartColors;
  const [normalized, setNormalized] = useState(false);
  const [ownStartAtZero, setOwnStartAtZero] = useState(false);
  const startAtZero = startAtZeroProp ?? ownStartAtZero;
  const toggleStartAtZero = onToggleStartAtZero ?? (() => setOwnStartAtZero(z => !z));
  // The shared ExecutePanel/ResultsSummaryPanel axis toggle owns the user's
  // choice; this component only falls back to the model-driven default (auto
  // dates) when used standalone without that toggle threaded down.
  const resolvedDateMode = dateMode !== undefined ? dateMode : isCalendarModeEnabled(model.experimentDefaults);
  const xLabel = xAxisLabel(model.experimentDefaults, resolvedDateMode);

  // UX-39: colored by each series' fixed position in the FULL seriesList
  // (not the filtered/visible-only arrays built below) — stable regardless
  // of what's currently hidden, and shared with SeriesSelectList's own
  // swatches (ResultsSummaryPanel feeds both the same seriesList
  // reference), so a variable's dot in the Series panel always matches its
  // line here.
  const colorForKey = key => stableSeriesColor(key, seriesList, chartPalette);
  // With one variable on the chart its own colour tells the reader nothing
  // (every line would match), so colour names the run instead. With several
  // variables colour keeps meaning "which variable" and the run is told apart
  // by dash and the R1/R2 end tag, as before.
  const colourByRun = comparisonRuns.length + (showBaseline ? 1 : 0) > 0
    && seriesList.filter(s => !hiddenKeys?.has(s.key)).length === 1;
  const referenceDots = buildEmpiricalReferenceDots(model, result, colorForKey);

  // ResultsChart renders one <Line> (and, via Recharts' auto-legend, one
  // legend entry) per entry in `series` — hiddenKeys alone only strikes
  // through/hides the *line*, it doesn't shrink the legend (Recharts builds
  // its legend from series.map, not from hiddenKeys). So filtering the
  // series/baselineSeries arrays themselves, not just relying on the `hide`
  // prop, is what actually keeps the legend down to the visible set —
  // toggling a series in SeriesSelectList or by clicking the legend still
  // works exactly as before, it just now makes the entry disappear/reappear
  // instead of only striking it through.
  const series = seriesList
    .filter(s => !hiddenKeys?.has(s.key))
    .map(s => ({ key: s.key, label: s.label, unit: normalized ? '%' : s.unit, color: colourByRun ? runColor(-1, chartPalette) : colorForKey(s.key), ...lineStyle(s.id, model), tooltipLabel: colourByRun ? 'This run' : undefined }));
  const visibleBaselineSeries = showBaseline
    ? baselineSeries.filter(s => !hiddenKeys?.has(s.key)).map(s => ({ ...s, unit: normalized ? '%' : s.unit, color: colourByRun ? runColor(0, chartPalette) : colorForKey(s.key), tooltipLabel: colourByRun ? 'Baseline' : undefined }))
    : undefined;

  // 4A: extra comparison-run lines ride the ordinary `series` prop (not a
  // second baselineSeries-shaped prop) — slot 0's style matches the legacy
  // baseline look exactly, so "baseline + one comparison run" reads the
  // same as "baseline" always did. Hidden BASE series are excluded here
  // (not just struck through) for the same reason visibleBaselineSeries
  // does it: a comparison line for a variable the user hid shouldn't
  // reappear on its own.
  const extraComparisonSeries = comparisonRuns.flatMap((run, runIdx) =>
    run.series
      .filter(s => !hiddenKeys?.has(s.key))
      .map(s => {
        const style = comparisonLineStyle(runIdx + 1); // +1: slot 0 is the legacy baseline's look
        return {
          key: `cmp_${run.id}_${s.key}`, label: `${s.label} (${run.label})`,
          // One variable on the chart: the tooltip names only the run (the
          // variable is the same on every row). Several: keep both.
          tooltipLabel: colourByRun ? run.label : undefined,
          unit: normalized ? '%' : s.unit, color: colourByRun ? runColor(runIdx + 1, chartPalette) : colorForKey(s.key),
          strokeWidth: 1.25, strokeDasharray: style.strokeDasharray, opacity: colourByRun ? undefined : style.opacity,
          // Same "R1"/"R2" tag ResultsPerVariableGrid prints at a comparison
          // line's own end — with several output variables (each its own
          // color) all overlaid alongside their comparison runs on one
          // chart, the full "<name> (<run label>)" legend entry is one hop
          // away, but reading it back onto the right curve among many is
          // still a dash-pattern-matching exercise; the on-chart tag
          // shortcuts that. Numbered by position in `comparisonRuns`, not
          // by the +1-offset dash tier below (the tag names the run, not
          // its tier).
          endLabel: comparisonRunBadge(runIdx),
        };
      }),
  );

  const chartData = useMemo(
    () => (normalized ? normalizeOverlayData(combinedChartData, seriesList, baselineSeries, comparisonRuns) : combinedChartData),
    [normalized, combinedChartData, seriesList, baselineSeries, comparisonRuns],
  );

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: t.space.xs, marginBottom: t.space.xs, flexWrap: 'wrap' }}>
        {showStartAtZero && (
          <button
            onClick={toggleStartAtZero}
            aria-pressed={startAtZero}
            style={{ padding: '5px 12px', border: `1px solid ${d.border}`, borderRadius: t.radius.md, background: startAtZero ? d.accent : 'none', color: startAtZero ? d.accentText : d.text, cursor: 'pointer', fontSize: t.fontSize.xs }}
          >{startAtZero ? 'Zoom to range' : 'Start at zero'}</button>
        )}
        <button
          onClick={() => setNormalized(n => !n)}
          aria-pressed={normalized}
          style={{ padding: '5px 12px', border: `1px solid ${d.border}`, borderRadius: t.radius.md, background: normalized ? d.accent : 'none', color: normalized ? d.accentText : d.text, cursor: 'pointer', fontSize: t.fontSize.xs }}
        >{normalized ? 'Show absolute values' : 'Normalize scales'}</button>
      </div>
      <ResultsChart
        mode="overlay"
        data={chartData}
        series={[...series, ...extraComparisonSeries]}
        baselineSeries={visibleBaselineSeries}
        referenceDots={referenceDots}
        hiddenKeys={hiddenKeys}
        onToggleKey={onToggleKey}
        xLabel={xLabel}
        dateMode={resolvedDateMode}
        timeUnit={model?.experimentDefaults?.timeUnit}
        yDomain={startAtZero ? [0, 'auto'] : undefined}
        brush
        exportFilename={`${model.name || 'model'}_overlay.png`}
      />
    </div>
  );
}
