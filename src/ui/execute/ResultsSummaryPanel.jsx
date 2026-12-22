import { useState, useEffect, useMemo } from 'react';
import t from '../shared/tokens.js';
import { useTheme } from '../shared/ThemeContext.jsx';
import { useMediaQuery } from '../shared/useMediaQuery.js';
import ResultsCanvas from './ResultsCanvas.jsx';
import ResultsFlowReplay from './ResultsFlowReplay.jsx';
import ResultsSection from './ResultsSection.jsx';
import RunComparisonPicker from './RunComparisonPicker.jsx';
import CausesStripPanel from './CausesStripPanel.jsx';
import ErrorBoundary from '../shared/ErrorBoundary.jsx';
import { expandSeries, buildChartData, computeDefaultHiddenKeys } from './resultsSeries.js';
import { evaluateGoals } from './GoalsPanel.jsx';
import { formatDuration } from '../shared/charts/formatValue.js';
import { useTimeAxisMode } from '../shared/charts/useTimeAxisMode.js';
import ReportActions from './ReportActions.jsx';

// Per variable first — see ExecutePanel.jsx's identical VIEW_OPTIONS comment.
const VIEW_OPTIONS = ['Per variable', 'Overlay', 'Table', 'Statement', 'Flow'];
// UX-11: "Table" and "Flow" collided with the Design tab's Table sub-tab
// (since renamed "Edit") and the Flow variable kind respectively. Display labels only — `view`
// state and every `view === 'Table'|'Flow'` comparison below keep the
// original values as their stable id.
const VIEW_LABELS = { Table: 'Raw data', Flow: 'Diagram', Statement: 'Data table' };

// 4A (FN-25, widened): `comparisons` — [{id,label,series,chartData}], built
// by ResultsShell from its own comparisonRunIds/cache — the saved-run
// counterpart to ExecutePanel's in-memory baseline. `allRuns`/`comparisonIds`/
// `onToggleComparison` thread the RunComparisonPicker through without a
// second fetch of the run list (ResultsShell already loaded one for its own
// dropdown).
export default function ResultsSummaryPanel({ model, run, zenMode, onZenModeChange, comparisons = [], allRuns, comparisonIds, onToggleComparison }) {
  const { C: d } = useTheme();
  // Matches ResultsFlowReplay.jsx's own breakpoint for switching from the
  // side-by-side canvas/chart layout to its stacked fallback -- see the
  // root style's overflowY comment below for why this gates the
  // hidden-overflow trick.
  const isTablet = useMediaQuery(`(max-width: ${t.breakpoints.tablet}px)`);
  const isMobile = useMediaQuery(`(max-width: ${t.breakpoints.mobile}px)`);
  // Per variable is the default landing view, matching the Run tab.
  const [view, setView] = useState('Per variable');
  const [hiddenKeys, setHiddenKeys] = useState(new Set());
  const [showModelDiff, setShowModelDiff] = useState(false);
  // Replay position (scrub/playing/sparklines) is ResultsFlowReplay's own
  // state — see its comment; scrubbing no longer re-renders this panel.
  const [traceRootId, setTraceRootId] = useState(null); // 4C (FN-14)

  const snapshot = run?.model_snapshot || model;
  // The Diagram renders the run's snapshot (variables/equations as they were
  // when the run was recorded) but takes its layout maps from the live model,
  // so arranging the model in Design also updates a saved run's diagram.
  // Without this a saved run keeps whatever graph.nodes/structureNodes it
  // happened to carry at run time and silently disagrees with Design.
  const diagramModel = useMemo(() => {
    if (!run?.model_snapshot) return model;
    const snap = run.model_snapshot;
    const snapGraph = snap.graph || {};
    const liveGraph = model?.graph || {};
    const graph = { ...snapGraph };
    for (const key of ['nodes', 'structureNodes', 'ghosts', 'subModelLayout', 'pinnedIds', 'structurePinnedIds']) {
      if (liveGraph[key] !== undefined) graph[key] = liveGraph[key];
    }
    return { ...snap, id: snap.id || model?.id, graph };
  }, [run?.model_snapshot, model]);
  const cfg = run?.experiment_config || {};
  const result = run?.results;
  const outputIds = result ? Object.keys(result.timeSeries || {}) : [];

  // Axis toggle for the results views below. Uses the run's own
  // experiment_config (not the live model's experimentDefaults) because
  // chartData is built from that snapshot too — a saved run whose Start Date
  // or Time unit differs from the current model must still be chartable, and
  // whether dates are even possible is decided by the same config that
  // produced the rows.
  const { dateMode, canToggle: canToggleTimeAxis, setShowDates: setTimeAxisDates } = useTimeAxisMode(cfg);

  const allVars = useMemo(() => [
    ...(snapshot?.stocks || []),
    ...(snapshot?.flows || []),
    ...(snapshot?.auxiliaries || []),
  ], [snapshot]);
  const getName = id => allVars.find(v => v.id === id)?.name || id;
  const getUnit = id => { const v = allVars.find(v => v.id === id); return v?.units ?? v?.outputUnits; };

  // seriesList/chartData here are the "expandSeries" (subscript-expanded)
  // shape — used for the Diagram (Flow) view below and for computing the
  // default hidden-series set. At a glance/Parameters/Per variable/Overlay/Data
  // (the non-Flow views) are rendered by the shared ResultsCanvas, which
  // computes its own copy of the same thing from the same (result, snapshot)
  // inputs.
  const seriesList = useMemo(() => expandSeries(result, snapshot), [result, snapshot]);
  const chartData = useMemo(() => buildChartData(result, seriesList, cfg), [result, seriesList, cfg]);
  const seriesForChart = useMemo(() => outputIds.map(id => ({ key: id, id, label: getName(id), unit: getUnit(id) })), [outputIds, allVars]);

  // Diagram (Flow) view's zen-mode toggle (⛶/Escape) only exists inside
  // ResultsFlowReplay.jsx itself — leaving Flow view unmounts it, taking
  // that toggle (and the Escape listener) with it. So tying zen mode to
  // this view isn't just "default it on selecting Diagram" — selecting any
  // OTHER view must turn it back off too, or a user who leaves Flow while
  // zen is on would have no visible way left to turn it back off. Only
  // depends on `view` (not `zenMode`) so a manual toggle while still on
  // Flow isn't immediately fought by this effect re-firing. Not on phones:
  // zen mode hides the tabs and view switcher, and a phone has no Escape
  // key, so it stays a manual choice there (ResultsFlowReplay's ⛶ button).
  useEffect(() => {
    onZenModeChange?.(view === 'Flow' && !isMobile);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, isMobile]);

  useEffect(() => {
    setView('Per variable');
    setHiddenKeys(computeDefaultHiddenKeys(seriesList, snapshot?.experimentDefaults?.outputVariables));
  }, [run?.id, seriesList, snapshot]);

  function toggleSeriesKey(key) {
    setHiddenKeys(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  }

  const goalsEval = result && snapshot?.goals ? evaluateGoals(snapshot.goals, result, snapshot) : [];

  const modelDiff = useMemo(() => {
    if (!showModelDiff || !run?.model_snapshot) return null;
    const snap = run.model_snapshot;
    const cur = {
      stocks: (model.stocks || []).reduce((a, v) => { a[v.id] = v; return a; }, {}),
      flows: (model.flows || []).reduce((a, v) => { a[v.id] = v; return a; }, {}),
      auxiliaries: (model.auxiliaries || []).reduce((a, v) => { a[v.id] = v; return a; }, {}),
      constants: (model.constants || []).reduce((a, v) => { a[v.id] = v; return a; }, {}),
      tableFunctions: (model.tableFunctions || []).reduce((a, v) => { a[v.id] = v; return a; }, {}),
    };
    const sLists = { stocks: snap.stocks || [], flows: snap.flows || [], auxiliaries: snap.auxiliaries || [], constants: snap.constants || [], tableFunctions: snap.tableFunctions || [] };
    const added = [], removed = [], changed = [];
    for (const [type, list] of Object.entries(sLists)) {
      for (const v of list) {
        const curV = cur[type][v.id];
        if (!curV) removed.push({ type, name: v.name, id: v.id });
        else {
          const snapStr = JSON.stringify({ initialEquation: v.initialEquation, equation: v.equation, value: v.value });
          const curStr = JSON.stringify({ initialEquation: curV.initialEquation, equation: curV.equation, value: curV.value });
          if (snapStr !== curStr) changed.push({ type, name: v.name, id: v.id, was: v, now: curV });
        }
      }
    }
    for (const [type, list] of Object.entries(sLists)) {
      for (const v of Object.values(cur[type] || {})) {
        if (!list.find(x => x.id === v.id)) added.push({ type, name: v.name, id: v.id, value: v });
      }
    }
    return { added, removed, changed };
  }, [showModelDiff, run, model]);

  function badge(label, color) {
    return <span style={{ fontSize: '10px', fontWeight: 600, color, border: `1px solid ${color}44`, borderRadius: 3, padding: '1px 6px', marginRight: '4px' }}>{label}</span>;
  }

  if (!run) {
    return (
      <div style={{ padding: t.space.lg, color: d.textMuted, fontSize: t.fontSize.sm }}>
        No run selected. Choose a run from the dropdown above.
      </div>
    );
  }

  return (
    // height:'100%' + this component being the scroll owner (overflowY
    // below) is what lets Flow view's canvas fill the viewport, mirroring
    // ExecutePanel.jsx's identical fix for the Run tab -- ResultsShell.jsx's
    // wrapper is now bounded and non-scrolling for the 'summary' tab
    // specifically, so this root needs to both resolve a real height
    // against it AND decide whether to scroll itself. Non-Flow views keep
    // scrolling exactly as before, just from this box instead of
    // ResultsShell's -- Flow view gets no outer scroll at all, but ONLY in
    // the side-by-side (!isTablet) layout, same reasoning as ExecutePanel.jsx:
    // in the stacked fallback, Run details/At a glance above plus the
    // stacked canvas/time-series/table below can exceed a phone's viewport,
    // and clipping instead of scrolling made whatever didn't fit
    // permanently unreachable.
    <div style={{ padding: `${isMobile ? t.space.md : t.space.lg} clamp(16px, 4vw, 48px)`, display: 'flex', flexDirection: 'column', gap: isMobile ? t.space.md : t.space.lg, height: '100%', minHeight: 0, boxSizing: 'border-box', overflowY: (view === 'Flow' && !isTablet) ? 'hidden' : 'auto' }}>

      {/* The deliverable actions for this run: the run report (print to
          PDF) and the model documentation. They sit above the sections
          rather than inside one, because the sections are collapsible and
          a deliverable that disappears when a section is folded is a
          deliverable nobody finds. */}
      {!zenMode && (
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <ReportActions model={model} run={run} />
        </div>
      )}

      {/* Run metadata */}
      {!zenMode && (
        <ResultsSection id="metadata" label="Run details" defaultOpen={true}>
          {/* Primary: the three things a user actually scans for when
              picking a run out of history. Everything below used to render
              at identical visual weight (same bordered box, same 9px/12px
              type) as these three, which is what made the section read as
              "primary data" and eat a full grid's worth of screen
              regardless of how little of it mattered (user report). */}
          {/* On a phone: the label takes its own full-width line, Run at and
              Duration share the next one (a 2-column grid), so the card
              reads as an aligned block instead of a ragged wrap. */}
          <div style={isMobile
            ? { display: 'grid', gridTemplateColumns: '1fr auto', gap: `${t.space.sm} ${t.space.lg}`, marginBottom: t.space.sm }
            : { display: 'flex', flexWrap: 'wrap', gap: t.space.xl, marginBottom: t.space.md }}>
            <div style={isMobile ? { gridColumn: '1 / -1', minWidth: 0, overflowWrap: 'anywhere' } : undefined}>
              <PromotedMetadataItem label="Label" value={run.run_label || 'Untitled run'} compact={isMobile} />
            </div>
            <PromotedMetadataItem label="Run at" value={new Date(run.run_at).toLocaleString()} compact={isMobile} />
            <PromotedMetadataItem label="Duration" value={formatDuration(result?.meta?.wallClockMs)} compact={isMobile} />
          </div>
          {/* Secondary: run-configuration detail that matters far less
              often once a run is being browsed in history — compact,
              unboxed, muted, wrapped inline rather than one-per-grid-cell. */}
          <div style={isMobile
            ? { display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: `${t.space.xs} ${t.space.lg}`, paddingTop: t.space.sm, borderTop: `1px solid ${d.border}` }
            : { display: 'flex', flexWrap: 'wrap', gap: `${t.space.xs} ${t.space.lg}`, paddingTop: t.space.sm, borderTop: `1px solid ${d.border}` }}>
            <SecondaryMetadataItem label="Method" value={(cfg.integrationMethod || 'rk4').toUpperCase()} />
            <SecondaryMetadataItem label="DT" value={String(cfg.dt ?? '—')} />
            <SecondaryMetadataItem label="Stop time" value={String(cfg.stopTime ?? '—')} />
            <SecondaryMetadataItem label="Seed" value={String(run.base_seed ?? '—')} />
            <SecondaryMetadataItem label="Warmup" value={String(cfg.warmupPeriod ?? '0')} />
            <SecondaryMetadataItem label="Stochastic" value={cfg.stochasticTerms ? 'Yes' : 'No'} />
            <SecondaryMetadataItem label="Engine" value={`v${run.engine_version}`} />
          </div>
        </ResultsSection>
      )}

      {/* Charts / tables — the view tabs live outside the collapsible
          "Results" section (unlike before) so they're still reachable
          regardless of which branch below is showing; Flow bypasses that
          section entirely (its own root already provides the flex fill a
          "RESULTS" header with no collapse affordance was just adding dead
          chrome above, same fix as ExecutePanel.jsx's Run tab). */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: t.space.md, ...(view === 'Flow' ? { flex: 1, minHeight: 0 } : {}) }}>
        {/* On a phone the view tabs stay on one line and scroll sideways
            (nothing wraps or clips mid-word); Compare / time-axis controls
            drop to their own row underneath instead of competing for width. */}
        <div style={{ display: 'flex', flexWrap: isMobile ? 'wrap' : undefined, gap: isMobile ? t.space.sm : t.space.md, borderBottom: `1px solid ${d.border}`, flexShrink: 0 }}>
          <div
            role="tablist"
            aria-label="Results view"
            style={{ display: 'flex', gap: t.space.md, ...(isMobile ? { flex: '1 1 100%', minWidth: 0, overflowX: 'auto', WebkitOverflowScrolling: 'touch', scrollbarWidth: 'none' } : {}) }}
          >
          {/* Flow drops out with no model_snapshot to draw (older runs
              saved before snapshots existed) — Per variable needs no
              snapshot at all (it only reads the run's own results), so it
              stays available here too, not just Overlay/Table as before. */}
          {(run.model_snapshot ? VIEW_OPTIONS : ['Per variable', 'Overlay', 'Table']).map(v => (
            <button
              key={v}
              role="tab"
              aria-selected={view === v}
              onClick={() => setView(v)}
              style={{
                padding: '6px 2px', background: 'none', border: 'none', borderBottom: `2px solid ${view === v ? d.accent : 'transparent'}`,
                color: view === v ? d.accent : d.textMuted, fontSize: t.fontSize.sm,
                fontWeight: view === v ? t.fontWeight.semibold : t.fontWeight.normal, cursor: 'pointer',
                whiteSpace: 'nowrap', flexShrink: 0,
              }}
            >{VIEW_LABELS[v] || v}</button>
          ))}
          </div>
          {onToggleComparison && (
            <div style={{ marginLeft: isMobile ? 0 : 'auto', marginBottom: t.space.sm }}>
              <RunComparisonPicker runs={allRuns} selectedIds={comparisonIds} onToggle={onToggleComparison} excludeRunId={run.id} />
            </div>
          )}
        </div>

        {view === 'Flow' ? (
          <ResultsFlowReplay
            model={diagramModel}
            displayResult={result}
            seriesList={seriesForChart}
            chartData={chartData}
            hiddenKeys={hiddenKeys}
            onToggleKey={toggleSeriesKey}
            zenMode={zenMode}
            onZenModeChange={onZenModeChange}
            dateMode={dateMode}
            canToggleTimeAxis={canToggleTimeAxis}
            onTimeAxisModeChange={setTimeAxisDates}
          />
        ) : (
          <ResultsCanvas
            zenMode={zenMode}
            model={snapshot} result={result} comparisons={comparisons}
            hiddenKeys={hiddenKeys} onToggleHiddenKey={toggleSeriesKey} onHiddenKeysChange={setHiddenKeys}
            view={view} dateMode={dateMode} onTraceVariable={setTraceRootId}
            canToggleTimeAxis={!zenMode && canToggleTimeAxis && outputIds.length > 0}
            onTimeAxisModeChange={setTimeAxisDates}
            goalsEval={goalsEval}
            compareModel={model}
            runMeta={{ id: run.id, label: run.run_label || 'Untitled run', runAt: run.run_at, seed: run.base_seed, config: cfg, model: snapshot }}
          />
        )}
      </div>

      {/* Model changes — hidden in Flow view: a full-height canvas leaves
          no sensible place for trailing content below it, and the diff is
          one click away via any other view. */}
      {!zenMode && run.model_snapshot && view !== 'Flow' && (
        <ResultsSection id="diff" label="Model changes" defaultOpen={false}>
          <button
            onClick={() => setShowModelDiff(s => !s)}
            style={{ padding: '7px 14px', border: `1px solid ${d.border}`, borderRadius: t.radius.md, background: 'none', cursor: 'pointer', fontSize: t.fontSize.xs, color: d.accent }}
          >{showModelDiff ? 'Hide model changes' : 'Show model changes'}</button>
          {modelDiff && (
            <div style={{ marginTop: t.space.sm, padding: t.space.md, background: d.surfaceAlt, border: `1px solid ${d.border}`, borderRadius: t.radius.md, fontSize: t.fontSize.xs, display: 'flex', flexDirection: 'column', gap: t.space.sm }}>
              {modelDiff.added.length > 0 && (
                <div>
                  <div style={{ fontWeight: t.fontWeight.semibold, color: d.success, marginBottom: '4px' }}>{`Added (${modelDiff.added.length})`}</div>
                  {modelDiff.added.map(v => <div key={v.id}>{badge('NEW', d.success)}{`${v.type.slice(0, -1)}: ${v.name}`}</div>)}
                </div>
              )}
              {modelDiff.removed.length > 0 && (
                <div>
                  <div style={{ fontWeight: t.fontWeight.semibold, color: d.danger, marginBottom: '4px' }}>{`Removed (${modelDiff.removed.length})`}</div>
                  {modelDiff.removed.map(v => <div key={v.id}>{badge('DEL', d.danger)}{`${v.type.slice(0, -1)}: ${v.name}`}</div>)}
                </div>
              )}
              {modelDiff.changed.length > 0 && (
                <div>
                  <div style={{ fontWeight: t.fontWeight.semibold, color: d.warning, marginBottom: '4px' }}>{`Changed (${modelDiff.changed.length})`}</div>
                  {modelDiff.changed.map(v => (
                    <div key={v.id}>
                      {badge('CHG', d.warning)}{`${v.type.slice(0, -1)}: ${v.name}`}
                      <span style={{ color: d.danger, marginLeft: '4px' }}>{`${v.was.initialEquation ?? v.was.equation ?? v.was.value ?? '?'}`}</span>
                      {' → '}
                      <span style={{ color: d.success }}>{`${v.now.initialEquation ?? v.now.equation ?? v.now.value ?? '?'}`}</span>
                    </div>
                  ))}
                </div>
              )}
              {modelDiff.added.length === 0 && modelDiff.removed.length === 0 && modelDiff.changed.length === 0 && (
                <div style={{ color: d.textMuted }}>No changes — current model matches the snapshot used for this run.</div>
              )}
            </div>
          )}
        </ResultsSection>
      )}

      {/* 4C (FN-14): same modal-overlay convention as ExecutePanel's own
          causes strip. */}
      {traceRootId && result && (
        <div
          style={{ position: 'fixed', inset: 0, background: d.overlay, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', zIndex: t.zIndex.modal, padding: t.space.lg, boxSizing: 'border-box', overflowY: 'auto' }}
          onClick={e => { if (e.target === e.currentTarget) setTraceRootId(null); }}
        >
          <div style={{ width: '100%', maxWidth: '100%', marginTop: t.space.xl }}>
            <ErrorBoundary
              resetKey={traceRootId}
              fallback={() => (
                <div style={{ background: d.surface, border: `1px solid ${d.border}`, borderRadius: t.radius.md, boxShadow: t.shadow.lg, padding: t.space.md, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: t.space.md }}>
                  <span style={{ color: d.textMuted, fontSize: t.fontSize.sm }}>Something went wrong showing this trace.</span>
                  <button
                    onClick={() => setTraceRootId(null)}
                    style={{ padding: '6px 14px', border: `1px solid ${d.border}`, borderRadius: t.radius.sm, background: 'none', color: d.text, cursor: 'pointer', fontSize: t.fontSize.sm, flexShrink: 0 }}
                  >Close</button>
                </div>
              )}
            >
              <CausesStripPanel
                key={traceRootId}
                model={snapshot} result={result} rootId={traceRootId}
                onClose={() => setTraceRootId(null)}
                comparisonRuns={comparisons}
                dateMode={dateMode}
              />
            </ErrorBoundary>
          </div>
        </div>
      )}
    </div>
  );
}

// D: Label/Run at/Duration — the three things actually scanned for when
// picking a run out of history.
function PromotedMetadataItem({ label, value, compact }) {
  const { C: d } = useTheme();
  return (
    <div>
      <div style={{ fontSize: '10px', fontWeight: t.fontWeight.bold, color: d.textMuted, textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: '2px' }}>{label}</div>
      <div style={{ fontSize: compact ? t.fontSize.md : t.fontSize.lg, fontWeight: t.fontWeight.bold, color: d.text }}>{value}</div>
    </div>
  );
}

// D: run-configuration detail (Method/DT/Stop time/Seed/Warmup/Stochastic/
// Engine) — matters far less often once a run is being browsed in history,
// so it's compact/muted/unboxed rather than sharing the promoted fields'
// visual weight.
function SecondaryMetadataItem({ label, value }) {
  const { C: d } = useTheme();
  return (
    <div style={{ display: 'flex', alignItems: 'baseline', gap: '4px' }}>
      <span style={{ fontSize: '10px', color: d.textMuted }}>{`${label}:`}</span>
      <span style={{ fontSize: t.fontSize.xs, color: d.textMuted, fontWeight: t.fontWeight.medium }}>{value}</span>
    </div>
  );
}
