import { useState, useMemo, useCallback, useRef, useEffect } from 'react';
import VisualDesigner from '../visual-designer/VisualDesigner.jsx';
import TimeScrubber from './TimeScrubber.jsx';
import ResultsSection from './ResultsSection.jsx';
import ResultsSubGroup from './ResultsSubGroup.jsx';
import ResultsPerVariableGrid, { ResultsGridToolbar } from './ResultsPerVariableGrid.jsx';
import { groupBySubModel } from './resultsSeries.js';
import { useMediaQuery } from '../shared/useMediaQuery.js';
import t from '../shared/tokens.js';
import { useTheme } from '../shared/ThemeContext.jsx';
import TimeAxisToggle from '../shared/charts/TimeAxisToggle.jsx';
import { formatDateAtStep, stepMsOf } from '../shared/charts/formatValue.js';
import { computeLoopDominance } from '../../engine/loopDominance.js';
import { groupByDesignLoop, loopNamer } from '../../engine/loopDominanceSummary.js';
import { relabelDominance, loopNameWithCode } from '../shared/loopCodes.js';
import { detectLoops } from '../../engine/loops.js';
import { smoothedDominantIds, replayMinSegment, loopInChargeAt, loopEdgeSpec } from './replayLoopInCharge.js';

const CHART_WIDTH_MIN = 280; // legibility floor for the legend/axis labels
const CHART_WIDTH_MAX = 700; // don't let it swallow the canvas
const CHART_WIDTH_DEFAULT = 420; // roughly the ~1/3 split this layout started at

// The "Diagram" results view (UX-11; internal id still 'Flow', see
// RunControls.jsx/ResultsSummaryPanel.jsx's VIEW_LABELS) — the model
// diagram in read-only replay mode, with
// a floating time badge, a collapsible/resizable time-series chart, and a
// scrubber to step through the recorded run. See
// docs/decisions/ADR-010-canvas-replay.md.
//
// Layout: on desktop (>1024px, !isTablet) the diagram and chart sit
// side-by-side so they never compete for the same vertical space —
// collapsing the chart column lets the diagram reclaim that width, and
// dragging its left edge resizes it (same drag/keyboard/localStorage-
// persistence pattern as VisualDesigner.jsx's Variable Explorer panel,
// mirrored — not reused directly, since that one's handle sits on its
// panel's right edge and grows on rightward drag; this one's is on the
// left and grows on leftward drag). Below 1024px there isn't room for a
// legible chart column, so it falls back to the diagram full-width with
// the chart stacked underneath. TimeScrubber always spans full width
// under both, driving whichever layout is showing.
export default function ResultsFlowReplay({
  model, displayResult,
  scrubIndex: scrubIndexProp, onScrubIndexChange: onScrubIndexChangeProp,
  playing: playingProp, onPlayingChange: onPlayingChangeProp,
  showSparklines: showSparklinesProp, onShowSparklinesChange: onShowSparklinesChangeProp,
  seriesList, chartData, hiddenKeys,
  zenMode, onZenModeChange,
  dateMode: dateModeProp, canToggleTimeAxis, onTimeAxisModeChange,
}) {
  const { C: d } = useTheme();
  const isMobile = useMediaQuery(`(max-width: ${t.breakpoints.mobile}px)`);
  const isTablet = useMediaQuery(`(max-width: ${t.breakpoints.tablet}px)`);

  // Replay state is owned HERE, uncontrolled, by default. It used to live in
  // ExecutePanel/ResultsSummaryPanel, so every scrub tick (~40×/second during
  // playback) called setState at the top of the Run tab and re-rendered
  // everything under it — metric cards, parameters, goals, settings, the
  // collapsible Results section — none of which depends on the replay
  // position. Callers can still take control by passing any of these props
  // (today only tests do, to pin the scrub position they assert on).
  const [selfScrubIndex, setSelfScrubIndex] = useState(0);
  const [selfPlaying, setSelfPlaying] = useState(false);
  const [selfShowSparklines, setSelfShowSparklines] = useState(false);
  const scrubIndex = scrubIndexProp ?? selfScrubIndex;
  const playing = playingProp ?? selfPlaying;
  const showSparklines = showSparklinesProp ?? selfShowSparklines;
  const onScrubIndexChange = onScrubIndexChangeProp ?? setSelfScrubIndex;
  const onPlayingChange = onPlayingChangeProp ?? setSelfPlaying;
  const onShowSparklinesChange = onShowSparklinesChangeProp ?? setSelfShowSparklines;
  // A new run starts the replay back at 0 and stops playback — the same reset
  // ExecutePanel/ResultsSummaryPanel used to do, now scoped to the component
  // that actually reads the position. (Sparklines stay as they were: it's a
  // display preference, not a per-run position.) Only affects uncontrolled
  // props; a controlled caller owns its own reset.
  useEffect(() => {
    setSelfScrubIndex(0);
    setSelfPlaying(false);
  }, [displayResult]);

  // Loop in charge during replay (replayLoopInCharge.js). Scored after the
  // canvas has painted (a timeout, not during render), so a big model never
  // delays the diagram appearing; until then, or when the model can't be
  // scored (too many loops, no loops), nothing is highlighted. Reads only the
  // structure, so renaming a loop doesn't re-score.
  const [dominance, setDominance] = useState(null);
  useEffect(() => {
    setDominance(null);
    if (!displayResult || !model) return undefined;
    let cancelled = false;
    const timer = setTimeout(() => {
      try {
        const dom = computeLoopDominance(model, displayResult);
        if (!cancelled && dom && !dom.unsupported && !dom.tooComplex && dom.loops?.length) {
          // The canvas's codes, so the caption's "B4" is the chip's B4.
          const found = detectLoops(model);
          setDominance(relabelDominance(groupByDesignLoop(dom), [...found.reinforcing, ...found.balancing]));
        }
      } catch { /* no highlight rather than a broken replay */ }
    }, 60);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [displayResult, model?.stocks, model?.flows, model?.auxiliaries, model?.constants, model?.causalLinks, model?.tableFunctions, model?.subscriptRanges]); // eslint-disable-line react-hooks/exhaustive-deps
  const smoothedIds = useMemo(
    () => (dominance ? smoothedDominantIds(dominance.intervals, replayMinSegment(dominance.intervals.length)) : []),
    [dominance],
  );
  const loopNames = model?.loopNames;
  const nameOfLoop = useMemo(() => (dominance ? loopNamer(dominance.loops, loopNames) : null), [dominance, loopNames]);
  const inCharge = loopInChargeAt(dominance, smoothedIds, scrubIndex);
  // Share rounded to 10% steps so the canvas only re-styles the loop's links
  // when the dots' speed visibly changes, not on every scrub tick.
  const inChargeId = inCharge?.loop.id ?? null;
  const inChargeShare = inCharge?.share == null ? null : Math.round(inCharge.share * 10) / 10;
  const replayLoop = useMemo(() => {
    if (!inChargeId) return null;
    const loop = dominance.loops.find(l => l.id === inChargeId);
    const spec = loopEdgeSpec(loop);
    const kind = loop.type === 'R' ? 'Reinforcing' : 'Balancing';
    return {
      ...spec, type: loop.type, share: inChargeShare,
      caption: {
        lead: `${kind} loop in charge${inChargeShare != null ? ` (${Math.round(inChargeShare * 100)}%)` : ''}:`,
        name: loopNameWithCode(nameOfLoop(loop), loop.label || loop.id),
      },
    };
  }, [inChargeId, inChargeShare, dominance, nameOfLoop]);

  // Side-by-side column only — mirrors VariableExplorer.jsx's collapsed/
  // onCollapsedChange naming convention (not its position:absolute
  // positioning, which doesn't apply to a real flex sibling like this).
  const [chartOpen, setChartOpen] = useState(true);
  const [chartWidth, setChartWidth] = useState(() => {
    try {
      const saved = Number(localStorage.getItem('sd.flowChartWidth'));
      if (saved >= CHART_WIDTH_MIN && saved <= CHART_WIDTH_MAX) return saved;
    } catch { /* ignore */ }
    return CHART_WIDTH_DEFAULT;
  });

  // Clicking a canvas node with a matching tile narrows the grid to just
  // that tile ("filter by the diagram's node name"); clicking empty
  // canvas clears it. Deliberately its own, Diagram-local state rather
  // than reusing `hiddenKeys` — that Set is a persistent, cross-view
  // (Overlay/Per-variable/Table) "user hid this series" preference, and
  // this is a transient "narrow to one clicked node" filter with very
  // different semantics. A text search is the other way to narrow the
  // grid; the two are mutually exclusive (see filterHeader below) so they
  // never fight over which tiles show.
  const [diagramFilterId, setDiagramFilterId] = useState(null);
  const [searchText, setSearchText] = useState('');
  const [fitViewSignal, setFitViewSignal] = useState(0);
  const [startAtZero, setStartAtZero] = useState(false);

  const handleCanvasNodeSelect = useCallback((id) => {
    // A click on something with no tile of its own (a constant not in
    // Output Variables, a sub-model container, a causal link, ...) is a
    // no-op — it neither sets nor clears whatever filter is already active.
    if (seriesList?.some(s => s.id === id)) {
      setDiagramFilterId(id);
      setSearchText(''); // a stale search string would otherwise mask the just-clicked tile
    }
  }, [seriesList]);
  const handleCanvasPaneClear = useCallback(() => setDiagramFilterId(null), []);
  // A model/run swap can drop the previously-clicked id out of seriesList
  // entirely (e.g. a different Output Variables selection) — don't leave
  // the grid stuck showing nothing for an id that no longer resolves.
  useEffect(() => {
    if (diagramFilterId && !seriesList?.some(s => s.id === diagramFilterId)) setDiagramFilterId(null);
  }, [seriesList, diagramFilterId]);

  const filteredSeriesList = useMemo(() => {
    if (!seriesList) return seriesList;
    if (diagramFilterId) return seriesList.filter(s => s.id === diagramFilterId);
    if (!searchText) return seriesList;
    const q = searchText.toLowerCase();
    return seriesList.filter(s => s.label.toLowerCase().includes(q));
  }, [seriesList, diagramFilterId, searchText]);
  const subModelGroups = useMemo(
    () => groupBySubModel(filteredSeriesList || [], model || {}),
    [filteredSeriesList, model],
  );
  const noMatches = (seriesList?.length ?? 0) > 0 && (filteredSeriesList?.length ?? 0) === 0;

  const hasChartData = (chartData?.length ?? 0) > 0;
  // The shared ExecutePanel/ResultsSummaryPanel axis toggle owns the user's
  // choice; this component only falls back to deriving it from chartData's
  // own row shape when used standalone. Reading the actual rows is the right
  // fallback source either way — buildRow in chartRow.js only adds `date`
  // when there's a usable calendar config, so chartData reflects whichever
  // call site's experiment config produced it (ExecutePanel's live model vs
  // ResultsSummaryPanel's run snapshot).
  const dateMode = dateModeProp !== undefined
    ? dateModeProp
    : hasChartData && chartData[0].date !== undefined;

  // The replay time badge shows the calendar date alongside simulation time
  // whenever the chart is actually plotting dates — read from the row the
  // scrub position currently points at (chartData's own `date` field, the
  // same epoch-ms the chart's x-axis uses), never recomputed from the model,
  // so the badge can never disagree with the axis it sits next to.
  const timeBadge = displayResult
    ? `t = ${Math.round((displayResult.timeAxis?.[scrubIndex] ?? 0) * 1000) / 1000}${dateMode && hasChartData ? ` · ${formatDateAtStep(chartData[Math.min(scrubIndex, chartData.length - 1)].date, stepMsOf(chartData, row => row.date), model?.experimentDefaults?.timeUnit)}` : ''}`
    : null;
  const xKey = dateMode ? 'date' : 'time';

  // Per-variable tiles must grow in sync with the scrubber/playback exactly
  // like the single chart this replaced did — data truncated to the scrub
  // position (not just a marker on the full series), a FIXED xDomain (the
  // full run's range, so tiles don't rescale their x-axis as more of it
  // reveals — see ResultsChart.jsx's own doc comment on xDomain/cursorX,
  // written for exactly this "growing chart" case), and cursorX marking
  // where the revealed data currently ends.
  const revealedData = useMemo(
    () => (hasChartData ? chartData.slice(0, scrubIndex + 1) : chartData),
    [hasChartData, chartData, scrubIndex],
  );
  // Derived from chartData's own x-field (not displayResult.timeAxis
  // directly) so these stay correct whether dateMode puts the chart in
  // epoch-ms dates or raw simulation time.
  const xDomain = useMemo(
    () => (hasChartData ? [chartData[0][xKey], chartData[chartData.length - 1][xKey]] : undefined),
    [hasChartData, chartData, xKey],
  );
  const cursorX = revealedData?.length ? revealedData[revealedData.length - 1][xKey] : undefined;

  // Only the axis toggle is left here — Start-at-zero/Normalize-scales
  // (this panel's old single Overlay chart) dropped along with that chart:
  // ResultsPerVariableGrid owns an identical Start-at-zero toggle itself,
  // and Normalize (comparing several variables sharing one 0-100% axis)
  // has nothing to apply to once every tile already has its own scale.
  const timeAxisToggle = canToggleTimeAxis && (
    <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: t.space.xs }}>
      <TimeAxisToggle dateMode={dateMode} onChange={v => onTimeAxisModeChange?.(v)} />
    </div>
  );

  // Search box (narrows by name) OR, while a canvas-click filter is
  // active, a "Showing: X ✕" chip instead — never both at once, so there's
  // only ever one filter affordance driving what's visible. Matches the
  // house search-input convention (LiveParameterSliders.jsx/
  // SeriesSelectList.jsx/ScenarioPanel.jsx): plain state, synchronous
  // substring match, only shown once the list is long enough to need it.
  const clickedLabel = diagramFilterId ? seriesList?.find(s => s.id === diagramFilterId)?.label ?? diagramFilterId : null;
  const filterHeader = (
    <div style={{ display: 'flex', alignItems: 'center', gap: t.space.sm, marginBottom: t.space.sm, flexWrap: 'wrap' }}>
      {diagramFilterId ? (
        <span style={{
          display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '5px 10px',
          background: d.accent + '22', border: `1px solid ${d.accent}66`, borderRadius: t.radius.md,
          fontSize: t.fontSize.xs, color: d.text,
        }}>
          Showing: {clickedLabel}
          <button
            onClick={() => setDiagramFilterId(null)}
            aria-label="Clear diagram filter" title="Clear diagram filter"
            style={{ background: 'none', border: 'none', cursor: 'pointer', color: d.textMuted, padding: 0, lineHeight: 1, fontSize: t.fontSize.sm }}
          >✕</button>
        </span>
      ) : (seriesList?.length ?? 0) > 6 && (
        <input
          type="text" value={searchText} placeholder="Filter variables…"
          onChange={e => setSearchText(e.target.value)}
          aria-label="Filter diagram variables"
          style={{
            flex: '1 1 220px', maxWidth: '320px', padding: '7px 10px',
            background: d.inputBg, border: `1px solid ${d.inputBorder ?? d.border}`, borderRadius: t.radius.sm,
            fontSize: t.fontSize.sm, color: d.text, boxSizing: 'border-box',
          }}
        />
      )}
    </div>
  );

  // Grouped (by sub-model, i.e. "section") when the model has sub-models
  // and the filtered list actually spans more than one of them —
  // groupBySubModel returns null otherwise, in which case this renders
  // exactly one flat grid, same as before grouping existed. Mirrors
  // ResultsCanvas.jsx's own Per-variable section: ResultsPerVariableGrid
  // is called once per group, each with just that group's own items as
  // its seriesList — no changes needed inside that component at all.
  function renderTileGrid(fillHeightFlag) {
    const gridProps = {
      model, chartData: revealedData, hiddenKeys, dateMode, xDomain, cursorX,
      showToolbar: false, startAtZero,
      // No line animation: `data` grows on every scrub tick, so Recharts
      // would re-animate each tile's line up to ~40×/second during playback.
      animate: false,
      ...(fillHeightFlag ? { fillHeight: true } : {}),
    };
    if (subModelGroups) {
      return subModelGroups.map(g => (
        <ResultsSubGroup key={g.subModel?.id ?? 'ungrouped'} subModel={g.subModel} count={g.items.length}>
          <ResultsPerVariableGrid {...gridProps} seriesList={g.items} />
        </ResultsSubGroup>
      ));
    }
    return <ResultsPerVariableGrid {...gridProps} seriesList={filteredSeriesList} />;
  }
  function tileGridBody(fillHeightFlag) {
    if (noMatches) {
      return (
        <p style={{ fontSize: t.fontSize.sm, color: d.textMuted }}>
          {diagramFilterId ? 'No tile for this node — it may not be an output variable.' : `No variables match "${searchText}".`}
        </p>
      );
    }
    return renderTileGrid(fillHeightFlag);
  }
  // Stacked fallback (tablet/mobile): tiles at their normal fixed-height-
  // per-breakpoint sizing (fillHeight off), stacking in the ordinary
  // document flow ResultsSection's collapsible body already scrolls.
  const chartControls = (
    <>
      {timeAxisToggle}
      <ResultsGridToolbar
        comparisonRuns={[]}
        startAtZero={startAtZero}
        onToggleStartAtZero={() => setStartAtZero(z => !z)}
      />
      {filterHeader}
      {tileGridBody(false)}
    </>
  );

  const sideBySide = !isTablet && hasChartData;

  // Drag-to-resize the chart column — same window-pointer-listener pattern
  // as VisualDesigner.jsx's onExplorerResizeMove/End/Start (see its own
  // comment for why onResizeMove/End are useCallback'd with an empty dep
  // array: unmounting mid-drag after any re-render must remove the SAME
  // listener identity that was actually attached, or it leaks on window
  // forever). Sign is inverted vs. that panel's: this handle sits on the
  // chart column's LEFT edge, so dragging LEFT (decreasing clientX) grows
  // the column.
  const chartResizeRef = useRef(null); // { startX, startWidth }
  const onChartResizeMove = useCallback((e) => {
    const r = chartResizeRef.current;
    if (!r) return;
    const next = Math.min(CHART_WIDTH_MAX, Math.max(CHART_WIDTH_MIN, r.startWidth - (e.clientX - r.startX)));
    setChartWidth(next);
  }, []);
  const onChartResizeEnd = useCallback(() => {
    if (!chartResizeRef.current) return;
    chartResizeRef.current = null;
    window.removeEventListener('pointermove', onChartResizeMove);
    window.removeEventListener('pointerup', onChartResizeEnd);
    window.removeEventListener('pointercancel', onChartResizeEnd);
    setChartWidth(w => { try { localStorage.setItem('sd.flowChartWidth', String(w)); } catch { /* ignore */ } return w; });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  function onChartResizeStart(e) {
    e.preventDefault();
    chartResizeRef.current = { startX: e.clientX, startWidth: chartWidth };
    window.addEventListener('pointermove', onChartResizeMove);
    window.addEventListener('pointerup', onChartResizeEnd);
    window.addEventListener('pointercancel', onChartResizeEnd);
  }
  // Unmount-safety net — same rationale as VisualDesigner.jsx's equivalent.
  useEffect(() => () => {
    window.removeEventListener('pointermove', onChartResizeMove);
    window.removeEventListener('pointerup', onChartResizeEnd);
    window.removeEventListener('pointercancel', onChartResizeEnd);
  }, [onChartResizeMove, onChartResizeEnd]);

  // Escape exits zen mode — only listens while it's actually active, and
  // cleans up on toggle-off/unmount, mirroring VisualDesigner.jsx's own
  // active-only listener pattern elsewhere in this feature.
  useEffect(() => {
    if (!zenMode) return;
    function onKey(e) { if (e.key === 'Escape') onZenModeChange?.(false); }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [zenMode, onZenModeChange]);
  function onChartResizeKeyDown(e) {
    // Mirrors the drag direction: Left grows, Right shrinks.
    if (e.key === 'ArrowLeft') { e.preventDefault(); adjustChartWidth(20); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); adjustChartWidth(-20); }
  }
  function adjustChartWidth(delta) {
    setChartWidth(w => {
      const next = Math.min(CHART_WIDTH_MAX, Math.max(CHART_WIDTH_MIN, w + delta));
      try { localStorage.setItem('sd.flowChartWidth', String(next)); } catch { /* ignore */ }
      return next;
    });
  }

  // Side-by-side column only: tiles fill the whole column height
  // (fillHeight) instead of the stacked fallback's fixed per-tile pixel
  // height — this column is a real flex:1/minHeight:0 area with a bounded
  // height (this whole component's root resolves height:'100%' against its
  // own ancestor), so ResultsPerVariableGrid's own height:'100%' chain has
  // something concrete to resolve against. There's no longer a table to
  // split against, so this is just the grid plus the axis toggle above it.
  const sideBySideGrid = (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      {timeAxisToggle}
      <ResultsGridToolbar
        comparisonRuns={[]}
        startAtZero={startAtZero}
        onToggleStartAtZero={() => setStartAtZero(z => !z)}
      />
      {filterHeader}
      {tileGridBody(true)}
    </div>
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, border: `1px solid ${d.border}`, borderRadius: t.radius.md, position: 'relative' }}>
      <div style={{ flex: 1, minHeight: 0, minWidth: 0, display: 'flex', flexDirection: isTablet ? 'column' : 'row' }}>
        {/* flex:'1 1 0%' always — in row mode the chart column (open or
            collapsed) carves out its own fixed pixel width via its own
            flex-basis below, so the canvas just takes whatever's left; in
            column mode (isTablet) this is the only row-mode-agnostic value
            that still behaves exactly like the original flex:1 did. */}
        <div style={{ flex: '1 1 0%', minWidth: 0, minHeight: 0, position: 'relative' }}>
          <VisualDesigner
            model={model} readOnly simulationResult={displayResult} scrubIndex={scrubIndex} showSparklines={showSparklines} replayPlaying={playing} replayLoop={replayLoop}
            replayTimeBadge={timeBadge}
            fitViewSignal={fitViewSignal}
            onCanvasNodeSelect={handleCanvasNodeSelect} onCanvasPaneClear={handleCanvasPaneClear}
          />
          {/* The Run -> Diagram view auto-fits the model to the canvas on
              entry (React Flow fitView). After panning or zooming, this
              labelled control fits it again; it sits beside the zen-mode
              button without covering the zoom controls. */}
          <button
            type="button"
            onClick={() => setFitViewSignal(n => n + 1)}
            title="Fit the diagram to the canvas"
            style={{
              position: 'absolute', right: isMobile ? '12px' : '64px', bottom: isMobile ? '64px' : '12px', zIndex: 10,
              height: '44px', padding: '0 12px', background: d.surfaceAlt, border: `1px solid ${d.border}`,
              borderRadius: t.radius.md, color: d.textMuted, fontSize: t.fontSize.xs, fontWeight: t.fontWeight.semibold,
              cursor: 'pointer', boxShadow: t.shadow.sm, whiteSpace: 'nowrap',
            }}
          >Fit view</button>
          {/* Zen mode toggle — bottom-right of the canvas is the one corner
              not already claimed by VariableExplorer's collapse icon
              (top-left) or the Causal Links/Loops panel (top-right), and
              sitting just above TimeScrubber (a sibling outside this canvas
              wrapper, so it can never overlap it). On phones it sits
              bottom-left instead: Controls moves to bottom-right there and
              the MiniMap is hidden. It must show on phones too, since
              they have no Escape key and zen mode hides every other way
              back (the tabs and the view switcher). onZenModeChange is
              optional so this component still works standalone (e.g. in
              isolation tests) without it. */}
          {onZenModeChange && (
            <button
              onClick={() => onZenModeChange(!zenMode)}
              aria-pressed={zenMode}
              aria-label={zenMode ? 'Exit zen mode' : 'Enter zen mode — hide all chrome'}
              title={zenMode ? 'Exit zen mode (Esc)' : 'Zen mode — hide all chrome'}
              style={{
                position: 'absolute', [isMobile ? 'left' : 'right']: '12px', bottom: '12px', zIndex: 10,
                width: '44px', height: '44px', background: d.surfaceAlt, border: `1px solid ${d.border}`,
                borderRadius: t.radius.md, color: d.textMuted, fontSize: '18px', cursor: 'pointer',
                boxShadow: t.shadow.sm,
              }}
            >{zenMode ? '✕' : '⛶'}</button>
          )}
        </div>

        {/* Stacked fallback (<=1024px): the chart fills the available width. */}
        {hasChartData && isTablet && (
          <ResultsSection id="flow-replay-timeseries" label="Time series" defaultOpen={!isMobile}>
            <div style={{ maxWidth: '100%', margin: '0 auto', width: '100%' }}>
              {chartControls}
            </div>
          </ResultsSection>
        )}

        {/* Side-by-side column (>1024px) — collapsing it returns its width
            to the diagram; dragging its left edge (or ← →  once focused)
            resizes it between CHART_WIDTH_MIN/MAX, persisted across
            sessions. */}
        {sideBySide && (chartOpen ? (
          <div style={{ flex: `0 0 ${chartWidth}px`, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'auto', borderLeft: `1px solid ${d.border}`, padding: t.space.md, boxSizing: 'border-box', position: 'relative' }}>
            <div
              onPointerDown={onChartResizeStart}
              onKeyDown={onChartResizeKeyDown}
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize time series panel"
              tabIndex={0}
              title="Drag to resize (or use ← →)"
              // Invisible hit target (the seam is the column's own border,
              // same convention as VariableExplorer.jsx's handle) widened
              // for touch.
              style={{ position: 'absolute', left: '-2px', top: 0, bottom: 0, width: '10px', cursor: 'col-resize', zIndex: 5, touchAction: 'none' }}
            />
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: t.space.sm, flexShrink: 0 }}>
              <span style={{ fontSize: t.fontSize.xs, fontWeight: t.fontWeight.bold, letterSpacing: '0.08em', color: d.accent, textTransform: 'uppercase' }}>Time series</span>
              <button
                onClick={() => setChartOpen(false)}
                aria-label="Collapse time series panel" title="Collapse time series panel"
                style={{ width: '32px', height: '32px', background: 'none', border: `1px solid ${d.border}`, borderRadius: t.radius.md, color: d.textMuted, fontSize: '14px', cursor: 'pointer' }}
              >›</button>
            </div>
            {sideBySideGrid}
          </div>
        ) : (
          <div style={{ flex: '0 0 44px', display: 'flex', flexDirection: 'column', alignItems: 'center', paddingTop: t.space.sm, borderLeft: `1px solid ${d.border}` }}>
            <button
              onClick={() => setChartOpen(true)}
              aria-label="Show time series panel" title="Show time series"
              style={{ width: '44px', height: '44px', background: d.surfaceAlt, border: `1px solid ${d.border}`, borderRadius: t.radius.md, color: d.textMuted, fontSize: '15px', cursor: 'pointer' }}
            >‹</button>
          </div>
        ))}
      </div>
      <TimeScrubber
        result={displayResult} index={scrubIndex} onIndexChange={onScrubIndexChange}
        playing={playing} onPlayingChange={onPlayingChange}
        showSparklines={showSparklines} onShowSparklinesChange={onShowSparklinesChange}
      />
    </div>
  );
}
