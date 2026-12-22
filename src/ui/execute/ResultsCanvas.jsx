import { useState, useMemo, useEffect } from 'react';
import ResultsSection from './ResultsSection.jsx';
import ResultsSubGroup from './ResultsSubGroup.jsx';
import ResultsParametersSection from './ResultsParametersSection.jsx';
import ResultsAtAGlance from './ResultsAtAGlance.jsx';
import ResultsFilterBar from './ResultsFilterBar.jsx';
import ResultsPerVariableGrid, { ResultsGridToolbar } from './ResultsPerVariableGrid.jsx';
import ResultsOverlayChart from './ResultsOverlayChart.jsx';
import ResultsTable from './ResultsTable.jsx';
import StatementPanel from './StatementPanel.jsx';
import SeriesSelectList from '../shared/charts/SeriesSelectList.jsx';
import {
  expandSeries, buildAggregateSeries, buildChartData, groupBySubModel,
  mergeComparisonData, mergeBaselineData, seriesForSegment, segmentChoicesFor, ALL_SEGMENTS, SEPARATE_SEGMENTS,
} from './resultsSeries.js';
import { filterSeries, isFilterActive, subModelChoicesFor } from './resultsFilter.js';
import { headlineSeriesFor, selectedHeadlineIds } from './headlineOutputs.js';
import { headlineRowsFor } from './resultsAtAGlance.js';
import { evaluateGoals } from '../../engine/goalsEvaluation.js';
import SegmentPicker from '../shared/SegmentPicker.jsx';
import TimeAxisToggle from '../shared/charts/TimeAxisToggle.jsx';
import t from '../shared/tokens.js';
import { useTheme } from '../shared/ThemeContext.jsx';

const EMPTY_FILTER = { query: '', subModelId: 'all', kind: 'all' };

// The shared "run/results canvas" — At a glance, Parameters, and the Per
// variable/Overlay/Data view switcher, all grouped by sub-model where the
// model actually uses them. One canvas every results-producing surface
// renders: the Run tab, Run History → Summary and Scenarios.
//
// Deliberately NOT part of this component: the Flow/Diagram view (both
// original callers already special-case it outside their own
// At a glance + Parameters + Charts block, since its canvas wants the full
// remaining height rather than living inside a collapsible section), and the
// view-switcher's own tab buttons (each caller renders those differently).
//
// `comparisons`: [{ id, label, series, chartData }] — additional saved-run
// (or scenario-run) comparisons, already built the ordinary way
// (expandSeries/buildChartData against each run's OWN snapshot/config).
// `showBaseline`/`baselineSeries`/`baselineChartData`: the Run tab's own
// legacy single quick-baseline overlay (previous non-slider run) — omitted
// entirely by Summary/Scenarios, which have no such concept.
//
// `parametersModel`: the model the run used (a snapshot, when one exists), so
// the read-only Parameters list shows the values that produced these results.
// `compareModel`: the live model, so a saved run can mark values that differ
// from it. `parameterOverrides`: a Map of row id -> label for values a slider
// or a case set. `sliderIds`/`onGoToSlider`: the Run tab's "Go to slider".
export default function ResultsCanvas({
  model, result, comparisons = [],
  hiddenKeys, onToggleHiddenKey, onHiddenKeysChange,
  view, dateMode, runMeta, onTraceVariable,
  zenMode = false, onChangeModel = null,
  showBaseline = false, baselineSeries = [], baselineChartData = [],
  idPrefix = '', footer = null,
  goalsEval = null, onEditGoals = null, editingGoals = false, goalsEditor = null,
  onChooseHeadlines = null,
  parametersModel = null, compareModel = null,
  parameterOverrides = null, sliderIds = null, onGoToSlider = null,
  canToggleTimeAxis = false, onTimeAxisModeChange = null,
}) {
  const { C: d } = useTheme();
  const [showSeriesPanel, setShowSeriesPanel] = useState(false);
  // One "Start charts at zero" choice for every chart group in this view.
  // It used to live inside each ResultsPerVariableGrid, so every sub-model
  // group had its own toggle and its own scale.
  const [startAtZero, setStartAtZero] = useState(false);
  // Which segment the results below read. One scope for the headline figures, the
  // charts, the Raw data table and the Data table, so they cannot disagree.
  const [segmentChoice, setSegmentChoice] = useState(null);
  // The results filter: a view narrowing (name / sub-model / kind), not the
  // Output Variables curation. It scopes the charts and the tables together;
  // clearing it brings everything back. A new run starts unfiltered.
  const [filter, setFilter] = useState(EMPTY_FILTER);
  useEffect(() => { setFilter(EMPTY_FILTER); }, [result]);
  function setFilterField(patch) { setFilter(f => ({ ...f, ...patch })); }

  const seriesList = useMemo(() => expandSeries(result, model), [result, model]);
  // One combined series per subscripted variable, available under "All
  // segments". The chart data carries both readings; the visible list is
  // what filters it.
  const aggregateSeries = useMemo(() => buildAggregateSeries(result, model), [result, model]);
  const allSeries = useMemo(() => [...seriesList, ...aggregateSeries], [seriesList, aggregateSeries]);
  // The picker's choices come from the series the user is actually curating
  // (outputVariables) so the default segment cannot belong only to a hidden
  // variable and blank the visible charts. If everything is hidden, fall
  // back to every recorded series so the picker still works.
  const choiceSeries = useMemo(
    () => {
      const curated = seriesList.filter(s => !hiddenKeys?.has(s.key));
      return curated.length > 0 ? curated : seriesList;
    },
    [seriesList, hiddenKeys],
  );
  const segmentChoices = useMemo(() => segmentChoicesFor(choiceSeries, { separate: true }), [choiceSeries]);
  const chosenSegment = useMemo(() => {
    if (segmentChoice === SEPARATE_SEGMENTS && segmentChoices.some(c => c.value === SEPARATE_SEGMENTS)) return SEPARATE_SEGMENTS;
    if (segmentChoice === ALL_SEGMENTS && segmentChoices.some(c => c.value === ALL_SEGMENTS)) return ALL_SEGMENTS;
    if (segmentChoice && segmentChoices.some(c => c.value === segmentChoice)) return segmentChoice;
    // The editor keeps its long-standing per-element view by default; only
    // a model with no segments has no choice at all.
    return segmentChoices.some(c => c.value === SEPARATE_SEGMENTS)
      ? SEPARATE_SEGMENTS
      : (segmentChoices.find(c => c.value !== ALL_SEGMENTS)?.value ?? null);
  }, [segmentChoice, segmentChoices]);
  // An aggregate is hidden when every one of its elements is hidden, so the
  // default "curated outputs only" rule still applies to the combined line.
  const visibleSeries = useMemo(() => {
    const scoped = seriesForSegment(seriesList, aggregateSeries, chosenSegment);
    if (chosenSegment !== ALL_SEGMENTS || !hiddenKeys) return scoped;
    return scoped.filter(s => !s.aggregate || (s.elements || []).some(el => !hiddenKeys.has(`${s.id}::${el}`)));
  }, [seriesList, aggregateSeries, chosenSegment, hiddenKeys]);

  const filterActive = isFilterActive(filter);
  const filteredSeries = useMemo(
    () => filterSeries(visibleSeries, model, filter),
    [visibleSeries, model, filter],
  );
  const subModelChoices = useMemo(() => subModelChoicesFor(visibleSeries, model), [visibleSeries, model]);

  // The table/statement scope: "each segment separately" means no filter at
  // all, a real element is that element, and "All segments" is the combined
  // column.
  const scopedElement = chosenSegment === ALL_SEGMENTS || chosenSegment === SEPARATE_SEGMENTS
    ? undefined
    : (chosenSegment ?? undefined);
  const scopedAggregate = chosenSegment === ALL_SEGMENTS;
  const chartData = useMemo(() => buildChartData(result, allSeries, model?.experimentDefaults), [result, allSeries, model]);
  const hasData = chartData.length > 0 && visibleSeries.length > 0;

  // The Data table filters columns through the same hiddenKeys mechanism every
  // other view uses. Adding the series the results filter excluded makes the
  // table agree with the charts without a second filter concept inside it.
  const tableHiddenKeys = useMemo(() => {
    if (!filterActive) return hiddenKeys;
    const shown = new Set(filteredSeries.map(s => s.key));
    const merged = new Set(hiddenKeys ?? []);
    for (const s of visibleSeries) if (!shown.has(s.key)) merged.add(s.key);
    return merged;
  }, [filterActive, hiddenKeys, filteredSeries, visibleSeries]);
  // The Data table takes the underlying variable ids: one row per
  // variable, so an element/aggregate scope is already handled by its own
  // options.
  const statementOnlyIds = useMemo(
    () => (filterActive ? [...new Set(filteredSeries.map(s => s.id))] : null),
    [filterActive, filteredSeries],
  );

  // At a glance: the goals + the author's chosen headline figures, in their
  // chosen order. The headline list is deliberately NOT the Outputs list and
  // does not follow the Series show/hide state: a key result is still a key
  // result when its chart is hidden. The segment picker still scopes it.
  const headlineRows = useMemo(
    () => headlineRowsFor(result, headlineSeriesFor(visibleSeries, model)),
    [result, visibleSeries, model],
  );
  const headlineChoiceCount = useMemo(() => selectedHeadlineIds(model).length, [model]);
  const resolvedGoalsEval = goalsEval ?? (result && model?.goals ? evaluateGoals(model.goals, result, model) : []);

  // Grid/Table: no separate baseline mechanism — when shown, it joins the
  // ordinary comparisons list under id 'baseline' (same convention
  // ExecutePanel established), so those two surfaces render it exactly
  // like any other comparison run.
  const gridComparisons = useMemo(() => (
    showBaseline && baselineChartData.length > 0
      ? [{ id: 'baseline', label: 'Baseline', series: baselineSeries, chartData: baselineChartData }, ...comparisons]
      : comparisons
  ), [showBaseline, baselineSeries, baselineChartData, comparisons]);
  const gridChartData = useMemo(() => mergeComparisonData(chartData, gridComparisons), [chartData, gridComparisons]);

  // Overlay keeps the legacy baseline_ prefix (its own faded/dashed look,
  // distinct from the cmp_-prefixed extra comparison runs layered on top).
  const combinedChartData = useMemo(() => (
    showBaseline && baselineChartData.length > 0 ? mergeBaselineData(chartData, baselineChartData) : chartData
  ), [showBaseline, baselineChartData, chartData]);
  const overlayChartData = useMemo(() => mergeComparisonData(combinedChartData, comparisons), [combinedChartData, comparisons]);

  // Results stay grouped by sub-model — the model's own structure, exactly as
  // before output sections existed. Sections order the exports, the report and
  // the published rows. Sub-model headings are deliberately not replaced.
  const resultGroups = useMemo(() => groupBySubModel(filteredSeries, model || {}), [filteredSeries, model]);

  function id(name) { return `${idPrefix}${name}`; }
  const chartView = view === 'Per variable' || view === 'Overlay';
  const hiddenCount = hiddenKeys ? filteredSeries.filter(s => hiddenKeys.has(s.key)).length : 0;
  const groupVisibleCount = g => (hiddenKeys ? g.items.filter(s => !hiddenKeys.has(s.key)).length : g.items.length);

  return (
    <>
      {!zenMode && (
        <ResultsAtAGlance
          model={model}
          result={result}
          goals={model?.goals || []}
          goalsEval={resolvedGoalsEval}
          headlineRows={headlineRows}
          headlineChoiceCount={headlineChoiceCount}
          onEditGoals={onEditGoals}
          editingGoals={editingGoals}
          goalsEditor={goalsEditor}
          onChooseHeadlines={onChooseHeadlines}
        />
      )}

      {/* Parameters — the values that actually produced the results below
          (both constants and stock initial conditions). */}
      {!zenMode && (
        <ResultsSection id={id('parameters')} label="Parameters" defaultOpen={false}>
          <ResultsParametersSection
            model={parametersModel || model}
            compareModel={compareModel}
            overrideLabels={parameterOverrides}
            sliderIds={sliderIds}
            onGoToSlider={onGoToSlider}
          />
        </ResultsSection>
      )}

      {/* When the caller is showing the Flow/Diagram view instead (its own
          canvas, rendered by the caller right where this section would
          otherwise sit), this "Results" section is skipped entirely — Flow
          replaces it rather than nesting inside it — but At a glance and
          Parameters above stay visible exactly as in every other view
          (matches the original Run tab / Summary behavior). */}
      {view !== 'Flow' && (
      <ResultsSection id={id('charts')} label="Results" defaultOpen={true}>
        {!hasData ? (
          <div style={{ height: 320, display: 'flex', alignItems: 'center', justifyContent: 'center', border: `1px dashed ${d.border}`, borderRadius: t.radius.md, color: d.textMuted, fontSize: t.fontSize.sm }}>
            No output variables declared.
          </div>
        ) : (
          <>
            {segmentChoices.length > 0 && (
              <SegmentPicker choices={segmentChoices} value={chosenSegment} onChange={setSegmentChoice} compact />
            )}
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: t.space.xs, marginBottom: t.space.sm }}>
              {(visibleSeries.length > 6 || filterActive) && (
                <div style={{ flex: '1 1 320px', minWidth: 0 }}>
                  <ResultsFilterBar
                    noun="variables"
                    query={filter.query}
                    onQuery={value => setFilterField({ query: value })}
                    subModelId={filter.subModelId}
                    onSubModel={value => setFilterField({ subModelId: value })}
                    subModelChoices={subModelChoices}
                    kind={filter.kind}
                    onKind={value => setFilterField({ kind: value })}
                    matches={filteredSeries.length}
                    total={visibleSeries.length}
                    onClear={() => setFilter(EMPTY_FILTER)}
                    inline
                  />
                </div>
              )}
              {filteredSeries.length > 0 && view !== 'Table' && (
                <button
                  type="button"
                  onClick={() => setShowSeriesPanel(s => !s)}
                  aria-expanded={showSeriesPanel}
                  style={{ padding: '5px 12px', border: `1px solid ${showSeriesPanel ? d.accent : d.border}`, borderRadius: t.radius.md, background: showSeriesPanel ? d.accent + '18' : 'none', cursor: 'pointer', fontSize: t.fontSize.xs, color: showSeriesPanel ? d.accent : d.text }}
                >{showSeriesPanel ? 'Hide series list' : 'Show/hide series'}</button>
              )}
              {hiddenCount > 0 && onHiddenKeysChange && (
                <button
                  type="button"
                  onClick={() => onHiddenKeysChange(new Set())}
                  style={{ padding: '5px 12px', border: `1px solid ${d.border}`, borderRadius: t.radius.md, background: 'none', cursor: 'pointer', fontSize: t.fontSize.xs, color: d.accent }}
                >{`Show all ${filteredSeries.length}`}</button>
              )}
              {chartView && filteredSeries.length > 0 && (
                <button
                  type="button"
                  onClick={() => setStartAtZero(z => !z)}
                  aria-pressed={startAtZero}
                  style={{ padding: '5px 12px', border: `1px solid ${startAtZero ? d.accent : d.border}`, borderRadius: t.radius.md, background: startAtZero ? d.accent : 'none', color: startAtZero ? d.accentText : d.text, cursor: 'pointer', fontSize: t.fontSize.xs }}
                >{startAtZero ? 'Fit charts to data' : 'Start charts at zero'}</button>
              )}
              {canToggleTimeAxis && !zenMode && hasData && onTimeAxisModeChange && (
                <TimeAxisToggle dateMode={dateMode} onChange={onTimeAxisModeChange} />
              )}
            </div>
            {showSeriesPanel && view !== 'Table' && (
              <SeriesSelectList series={filteredSeries} hiddenKeys={hiddenKeys ?? new Set()} onChange={onHiddenKeysChange} />
            )}

            {view === 'Per variable' && gridComparisons.length > 0 && (
              <ResultsGridToolbar
                comparisonRuns={gridComparisons}
                currentRunLabel="This run"
                startAtZero={startAtZero}
                onToggleStartAtZero={() => setStartAtZero(z => !z)}
                showStartAtZero={false}
              />
            )}
            {filteredSeries.length === 0 ? (
              <div style={{ padding: t.space.lg, textAlign: 'center', border: `1px dashed ${d.border}`, borderRadius: t.radius.md, color: d.textMuted, fontSize: t.fontSize.sm }}>
                No variables match this filter. Clear it to show everything again.
              </div>
            ) : view === 'Table' ? (
              <ResultsTable
                result={result}
                model={model}
                comparisons={gridComparisons}
                hiddenKeys={tableHiddenKeys}
                dateMode={dateMode}
                runMeta={runMeta}
                element={scopedElement}
                aggregate={scopedAggregate}
              />
            ) : view === 'Statement' ? (
              <StatementPanel
                model={model}
                result={result}
                comparisons={comparisons}
                onChangeModel={onChangeModel}
                element={scopedElement}
                aggregate={scopedAggregate}
                exposedIds={statementOnlyIds}
              />
            ) : view === 'Overlay' ? (
              resultGroups ? resultGroups.map(g => {
                // Unlike Per variable below, ResultsOverlayChart's
                // baselineSeries/comparisonRuns draw independently of its
                // `seriesList` prop (not per-tile) — both need filtering
                // down to this group's keys too, or every OTHER group's
                // baseline/comparison lines would leak onto every chart.
                const groupKeys = new Set(g.items.map(s => s.key));
                return (
                  <ResultsSubGroup key={g.subModel?.id ?? 'ungrouped'} subModel={g.subModel} count={groupVisibleCount(g)} total={g.items.length}>
                    <ResultsOverlayChart
                      model={model} seriesList={g.items} combinedChartData={overlayChartData}
                      showBaseline={showBaseline} baselineSeries={baselineSeries.filter(s => groupKeys.has(s.key))}
                      comparisonRuns={comparisons.map(run => ({ ...run, series: run.series.filter(s => groupKeys.has(s.key)) }))}
                      hiddenKeys={hiddenKeys} onToggleKey={onToggleHiddenKey} result={result} dateMode={dateMode}
                      startAtZero={startAtZero} onToggleStartAtZero={() => setStartAtZero(z => !z)} showStartAtZero={false}
                    />
                  </ResultsSubGroup>
                );
              }) : (
                <ResultsOverlayChart
                  model={model} seriesList={filteredSeries} combinedChartData={overlayChartData}
                  showBaseline={showBaseline} baselineSeries={baselineSeries} comparisonRuns={comparisons}
                  hiddenKeys={hiddenKeys} onToggleKey={onToggleHiddenKey} result={result} dateMode={dateMode}
                  startAtZero={startAtZero} onToggleStartAtZero={() => setStartAtZero(z => !z)} showStartAtZero={false}
                />
              )
            ) : (
              resultGroups ? resultGroups.map(g => (
                <ResultsSubGroup key={g.subModel?.id ?? 'ungrouped'} subModel={g.subModel} count={groupVisibleCount(g)} total={g.items.length}>
                  <ResultsPerVariableGrid
                    model={model} seriesList={g.items} chartData={gridChartData} comparisonRuns={gridComparisons}
                    hiddenKeys={hiddenKeys} dateMode={dateMode} onTraceVariable={onTraceVariable}
                    showStats result={result} showToolbar={false} startAtZero={startAtZero}
                  />
                </ResultsSubGroup>
              )) : (
                <ResultsPerVariableGrid
                  model={model} seriesList={filteredSeries} chartData={gridChartData} comparisonRuns={gridComparisons}
                  hiddenKeys={hiddenKeys} dateMode={dateMode} onTraceVariable={onTraceVariable}
                  showStats result={result} showToolbar={false} startAtZero={startAtZero}
                />
              )
            )}
            {footer}
          </>
        )}
      </ResultsSection>
      )}
    </>
  );
}
