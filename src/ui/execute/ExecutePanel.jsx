import { useState, useRef, useEffect, useMemo } from 'react';
import ReportActions from './ReportActions.jsx';
import { useSimulation } from './useSimulation.js';
import RunControls from './RunControls.jsx';
import RunSettingsPanel from './RunSettingsPanel.jsx';
import GoalsPanel, { evaluateGoals } from './GoalsPanel.jsx';
import RealityChecksPanel from './RealityChecksPanel.jsx';
import LiveParameterSliders from './LiveParameterSliders.jsx';
import ResultsCanvas from './ResultsCanvas.jsx';
import ResultsAtAGlance from './ResultsAtAGlance.jsx';
import RunRobustNotice from './RunRobustNotice.jsx';
import RunStopNotice from './RunStopNotice.jsx';
import ResultsFlowReplay from './ResultsFlowReplay.jsx';
import CausesStripPanel from './CausesStripPanel.jsx';
import ErrorBoundary from '../shared/ErrorBoundary.jsx';
import SaveSliderRunDialog from './SaveSliderRunDialog.jsx';
import { expandSeries, buildAggregateSeries, buildChartData, computeDefaultHiddenKeys, describeOverrides } from './resultsSeries.js';
import { createRun, createScenario } from '../../db/models.js';
import { useRunComparison } from './useRunComparison.js';
import { applyOverrides } from '../../engine/applyOverrides.js';
import { findErrorVariable } from './errorVariableLink.js';
import { ENGINE_VERSION } from '../../engine/engineVersion.js';
import t from '../shared/tokens.js';
import { useTheme } from '../shared/ThemeContext.jsx';
import { useMediaQuery } from '../shared/useMediaQuery.js';
import { labelFor } from '../../shared/nodeLabels.js';
import { useTimeAxisMode } from '../shared/charts/useTimeAxisMode.js';
import { runCostNote } from './runTime.js';
import { simulationSignature } from '../../engine/modelTests.js';
import { formatSavedRunTime } from './lastSavedRun.js';
import { sliderParameters } from './sliderUtils.js';
import { labelParameters, overriddenParameterIds } from './parameterOverrides.js';
import { useComments } from '../shared/CommentsContext.jsx';
import { scenarioModel, combinedOverrides, scenarioRunName } from './runScenario.js';

// View options — include Flow when a result exists. Per variable first:
// small-multiple, one-scale-per-variable charts are the more generally
// useful first read of a run than one shared-axis Overlay ("the per
// variable outputs are the most useful" — user report).
const VIEW_OPTIONS = ['Per variable', 'Overlay', 'Table', 'Statement', 'Flow'];

// Composes the run/results view out of RunControls (toolbar), RunSettingsPanel
// and GoalsPanel (inline collapsible sections), the three results-view
// renderers (ResultsOverlayChart / ResultsPerVariableGrid / ResultsTable /
// ResultsFlowReplay), and LiveParameterSliders. Owns the state and derived
// data (displayResult, seriesList, chartData, goalsEval, …) that these pieces
// need, since most of it depends on `result` from useSimulation() plus
// `simulationResult` from the parent.
export default function ExecutePanel({ model, validationErrors = [], userId, onResult, simulationResult, resultContext = null, onChange, onFocusVariable, zenMode, onZenModeChange, onBeforeRun, runComparison, viewOnly = false, onProposeValues, scenarios = [], scenarioId = null, onScenarioChange }) {
  const { C: d } = useTheme();
  const { run, cancel, status, result, error, progress } = useSimulation();
  const [resolvedSeed, setResolvedSeed] = useState(null);
  const [snapshotRef, setSnapshotRef] = useState(null);
  const [view, setView] = useState('Per variable'); // 'Overlay' | 'Per variable' | 'Table' | 'Flow' -- Per variable is the default landing view (see VIEW_OPTIONS above)
  const [showSettings, setShowSettings] = useState(false);
  const [showGoals, setShowGoals] = useState(false);
  const [showRealityChecks, setShowRealityChecks] = useState(false);
  // The Parameters toggle in RunControls' top row opens the live sliders
  // below it (they used to own a full-width header card of their own).
  const [showSliders, setShowSliders] = useState(false);
  // A "Go to slider" request from the read-only Parameters list. The object is
  // fresh on every click (not just the id) so asking twice for the same row
  // still re-scrolls it.
  const [sliderReveal, setSliderReveal] = useState(null);
  // "Choose headline figures" in At a glance opens Settings and reveals the
  // Headline figures group.
  const [headlineReveal, setHeadlineReveal] = useState(null);
  const isMobile = useMediaQuery(`(max-width: ${t.breakpoints.mobile}px)`);
  // Matches ResultsFlowReplay.jsx's own breakpoint for switching from the
  // side-by-side canvas/chart layout to its stacked fallback -- the
  // hidden-overflow trick below only pays for itself in side-by-side mode
  // (see the comment above the root style).
  const isTablet = useMediaQuery(`(max-width: ${t.breakpoints.tablet}px)`);
  // ADR-046: anyone with access who is not the owner can propose slider values.
  const comments = useComments();
  const canPropose = !!comments?.role && comments.role !== 'owner';
  const isSliderRun = useRef(false);
  // The scenario chosen beside Run & Save (null = the base model), and the
  // one the run on screen actually used. They differ once the choice changes
  // after a run, so labels and saves read the run's own scenario.
  const scenario = useMemo(() => scenarios.find(s => s.id === scenarioId) || null, [scenarios, scenarioId]);
  const runModel = useMemo(() => scenarioModel(model, scenario), [model, scenario]);
  const [ranScenario, setRanScenario] = useState(null);
  const ranScenarioRef = useRef(null);
  const sliderOverridesRef = useRef(null); // stores current slider overrides for scenario save
  // C: "Save this preview" now opens SaveSliderRunDialog to ask for a name
  // instead of calling saveSliderRun directly — see the dialog's own render
  // below and its onConfirm/onClose wiring.
  const [savingSliderRun, setSavingSliderRun] = useState(false);
  // Stores the last non-slider run for comparison — real state, not a plain
  // ref: baselineSeries/baselineChartData below (useMemo) depend on this
  // value, and a useMemo's dependency check only runs at render time.
  // Mutating a ref's .current doesn't itself schedule a re-render, so those
  // memos used to only pick up a just-saved baseline the NEXT time some
  // unrelated state change happened to re-render this component (e.g.
  // setRunSaved('saved') after the createRun() promise resolved) — if that
  // save failed (network drop; the .catch only logs), no re-render was ever
  // scheduled, leaving the baseline-comparison overlay stale indefinitely.
  const [baselineRef, setBaselineRef] = useState(null);
  const [showBaseline, setShowBaseline] = useState(false);
  // Tracks the most recent non-slider run's own result, independent of
  // baselineRef — see the bug note by setBaselineRef below for why this
  // can't just be "whatever baselineRef currently holds".
  const lastRealResultRef = useRef(null);
  // 4A (FN-25, widened): additional saved-run comparisons beyond the single
  // in-memory baseline above — picked via RunComparisonPicker (RunControls).
  // The selection + cache now live in the shared useRunComparison hook,
  // normally instantiated by ModelDetail and threaded in as `runComparison`
  // so the Run tab and Run History share ONE selection (and it survives
  // top-level tab switches, which unmount this whole subtree). The local
  // instance is only a standalone fallback for direct mounts (tests) — the
  // hook must be called unconditionally either way, so this costs nothing.
  const localRunComparison = useRunComparison();
  const { ids: comparisonRunIds, cache: comparisonRunCache, toggle: toggleComparisonRun } = runComparison ?? localRunComparison;
  const [runSaved, setRunSaved] = useState(null); // null | 'saved' | 'error'
  // The run record behind the results on screen, in the same shape Run
  // History hands the run report — so the report is reachable from the Run
  // tab too. Set from the record this tab writes (with the database id once
  // the write returns); null until a run has completed in this session.
  const [reportRun, setReportRun] = useState(null);
  // 4C (FN-14): causes-strip trace root — null when closed. Keyed on this
  // value in the render below so opening a NEW trace (a different root id)
  // remounts CausesStripPanel with a fresh drill path, instead of carrying
  // over a stale breadcrumb from whatever was traced before.
  const [traceRootId, setTraceRootId] = useState(null);
  // Replay position (scrub/playing/sparklines) is NOT this panel's state —
  // ResultsFlowReplay owns it (see its comment), so scrubbing no longer
  // re-renders the whole Run tab on every tick.
  const [hiddenKeys, setHiddenKeys] = useState(new Set());

  const displayResult = result || simulationResult;
  // Set when the results on screen are the last saved run, loaded on open
  // (ModelDetail), rather than a run made this session.
  const savedRun = resultContext?.savedRun || null;
  const savedRunTime = savedRun ? formatSavedRunTime(savedRun.runAt) : '';
  const savedRunOutdated = !!savedRun && resultContext.signature !== simulationSignature(model);
  // The run's cost on this device, for the long-run hint beside Run & Save.
  const costNote = runCostNote(model, model.experimentDefaults || {}, displayResult?.meta);

  // Axis toggle for the results views below — shared by every surface
  // (Overlay / Per variable / Table / Flow replay) so switching it on the
  // Run tab changes the whole run view together. Only offers "Actual dates"
  // when the model's Start Date + Time unit can actually produce them.
  const { dateMode, canToggle: canToggleTimeAxis, setShowDates: setTimeAxisDates } = useTimeAxisMode(model.experimentDefaults);

  function toggleSeriesKey(key) {
    setHiddenKeys(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  }

  async function handleRun(overrides) {
    // PR 2E2 (D4): flush any pending autosave so the persisted model_json
    // matches what this run actually simulates against — the run itself
    // already snapshots the live in-memory `model` below regardless, so
    // this doesn't affect correctness of THIS run, only whether Run
    // History later shows the model as it existed at run time. Fire-and-
    // forget: nothing here waits on it, a slow/failed save shouldn't
    // delay or block running the simulation.
    onBeforeRun?.();
    const ed = model.experimentDefaults || {};
    const seed = ed.seed !== null && ed.seed !== undefined
      ? ed.seed
      : Math.floor(Math.random() * 2147483647);
    setResolvedSeed(seed);

    // A chosen scenario's values go in first; a slider preview's values go on
    // top, so a preview of a scenario starts from the scenario.
    let snapshot = JSON.parse(JSON.stringify(runModel));
    if (overrides) {
      snapshot = applyOverrides(snapshot, overrides).model;
    }
    setSnapshotRef(snapshot);

    const config = {
      stopTime: ed.stopTime || 100,
      dt: ed.dt || 0.25,
      integrationMethod: ed.integrationMethod || 'rk4',
      warmupPeriod: ed.warmupPeriod || 0,
      seed,
      stochasticTerms: !!ed.stochasticTerms,
      outputVariables: ed.outputVariables || [],
      timeUnit: ed.timeUnit,
      startDate: ed.startDate,
      stopWhen: ed.stopWhen,
    };

    isSliderRun.current = !!overrides;
    if (overrides) sliderOverridesRef.current = overrides;
    ranScenarioRef.current = scenario;
    setRanScenario(scenario);
    run(snapshot, config);
  }

  // Surface the latest completed result to the parent
  useEffect(() => {
    // The context says whether this was a slider preview — a run with
    // values the model itself does not have (see ModelTestsPanel).
    if (status === 'complete' && result) onResult?.(result, { sliderRun: isSliderRun.current, scenarioName: ranScenarioRef.current?.name || null });
  }, [status]);

  // Save a slider-run result as a permanent run record and scenario
  // (user-initiated). `name` (C): user-supplied via SaveSliderRunDialog —
  // applied to BOTH writes below, replacing the old unconditional literal
  // "Slider <time>"/"Slider <date>" auto-names, which told a user nothing
  // about what a saved preview actually contained ("saving as Slide[r]
  // isn't helpful" — user report). The date/seed provenance suffix on the
  // run label is kept, matching the non-slider auto-save's own
  // "<name> — date — seed" convention below.
  function saveSliderRun(name) {
    if (!displayResult || !snapshotRef || !userId || viewOnly) return;
    const ed = snapshotRef.experimentDefaults || {};
    const runLabel = `${name} — ${new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })} — ${resolvedSeed}`;
    // Save as scenario for comparison. A preview of a scenario keeps that
    // scenario's own values under the sliders' (combinedOverrides).
    if (snapshotRef.id && sliderOverridesRef.current) {
      Promise.resolve(createScenario(snapshotRef.id, userId, name, combinedOverrides(ranScenarioRef.current, sliderOverridesRef.current)))
        .then(({ error: scenErr } = {}) => {
          // The run below can still save; only the scenario is missing, so say so.
          if (scenErr) { console.error('Failed to save slider scenario:', scenErr); setRunSaved('error'); setTimeout(() => setRunSaved(null), 6000); }
        });
    }
    createRun({ // db-write-ignored: the result is checked in the .then after the object
      model_id: snapshotRef.id, user_id: userId,
      model_snapshot: snapshotRef, engine_version: ENGINE_VERSION,
      prng_algorithm: 'mulberry32', base_seed: resolvedSeed,
      experiment_config: {
        // What the run really used: a model on its defaults has no saved
        // value, and History then showed "DT=undefined".
        stopTime: ed.stopTime ?? displayResult.meta?.stopTime, dt: ed.dt ?? displayResult.meta?.dt,
        integrationMethod: ed.integrationMethod ?? displayResult.meta?.integrationMethod,
        warmupPeriod: ed.warmupPeriod ?? displayResult.meta?.warmupPeriod,
        stochasticTerms: ed.stochasticTerms,
        outputVariables: ed.outputVariables || [],
        timeUnit: ed.timeUnit,
        startDate: ed.startDate,
        // Persisted so a reproduced run ends where this one did.
        stopWhen: ed.stopWhen,
        // E follow-up: lets HistoryPanel show a "Slider" source badge
        // without sniffing the run_label string for a literal "Slider"
        // prefix — a real marker survives an inline rename intact.
        sourceType: 'slider',
      },
      results: displayResult, run_label: runLabel, notes: '',
    }).then(({ error: err }) => {
      // Only ever report success once the write actually succeeds — this
      // used to also fire unconditionally right after the call was
      // scheduled (see below), so a failed save (offline, RLS denial)
      // still showed "✓ Run saved" with no indication anything went wrong.
      if (err) { console.error('Failed to save slider run:', err); setRunSaved('error'); setTimeout(() => setRunSaved(null), 6000); }
      else { setRunSaved('saved'); setTimeout(() => setRunSaved(null), 4000); }
    });
  }

  // Write run record when complete (skip slider-triggered runs)
  useEffect(() => {
    // View-only (someone else's model): the run is shown but not recorded —
    // the visitor can't write runs to it.
    if (status === 'complete' && result && snapshotRef && userId && !viewOnly && !isSliderRun.current) {
      const ed = snapshotRef.experimentDefaults || {};
      const ranWith = ranScenarioRef.current;
      const runLabel = `${scenarioRunName(snapshotRef.name, ranWith)} — ${new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })} — ${resolvedSeed}`;
      const runRecord = {
        model_id: snapshotRef.id,
        user_id: userId,
        model_snapshot: snapshotRef,
        engine_version: ENGINE_VERSION,
        prng_algorithm: 'mulberry32',
        base_seed: resolvedSeed,
        experiment_config: {
          stopTime: ed.stopTime ?? result.meta?.stopTime, dt: ed.dt ?? result.meta?.dt,
          integrationMethod: ed.integrationMethod ?? result.meta?.integrationMethod,
          warmupPeriod: ed.warmupPeriod ?? result.meta?.warmupPeriod,
          stochasticTerms: ed.stochasticTerms,
          outputVariables: ed.outputVariables || [],
          timeUnit: ed.timeUnit,
          startDate: ed.startDate,
          stopWhen: ed.stopWhen,
          // A run of one saved scenario: badged "Scenario" in Run History
          // (the same marker a Scenarios-tab comparison writes), named, and
          // left out of "open on the last saved run", which is the base model.
          ...(ranWith ? { sourceType: 'scenario', scenarioId: ranWith.id, scenarioName: ranWith.name } : {}),
        },
        results: result,
        run_label: runLabel,
        notes: '',
      };
      // Store the PREVIOUS non-slider run as the comparison baseline, not
      // this one — a since-fixed bug here set baselineRef to `result`,
      // i.e. this run's own just-computed output, which is also exactly
      // what displayResult already equals at this point. The "Baseline"
      // toggle in RunControls therefore always overlaid a run against
      // itself: identical lines, no visible difference, indistinguishable
      // from doing nothing. lastRealResultRef holds the previous run
      // across any slider previews in between (which never update it),
      // so this rolls the baseline forward one real run at a time.
      setBaselineRef(lastRealResultRef.current);
      lastRealResultRef.current = result;
      const reportRecord = { ...runRecord, run_at: new Date().toISOString() };
      setReportRun(reportRecord);
      createRun(runRecord).then(({ data, error: err }) => {
        if (data?.id) setReportRun(prev => (prev === reportRecord ? { ...reportRecord, id: data.id } : prev));
        // R3 (Run Integrity): a failed write must be visible, not just
        // logged — the whole point of Run History is that a completed run
        // is durably recorded, so silently swallowing the error here would
        // let a user believe a run is saved when it never reached the DB.
        if (err) { console.error('Failed to write run record:', err); setRunSaved('error'); setTimeout(() => setRunSaved(null), 6000); }
        else { setRunSaved('saved'); setTimeout(() => setRunSaved(null), 4000); }
      });
    }
  }, [status]);

  const seriesList = useMemo(() => expandSeries(displayResult, model), [displayResult, model]);

  // Reset series-visibility when a new result arrives (the replay's own
  // scrub position resets itself inside ResultsFlowReplay) — see
  // computeDefaultHiddenKeys for why a fresh run doesn't start with
  // every series visible. The Output Variables block in RunSettingsPanel is
  // now the single source of truth for what is recorded; the chart legend
  // click-to-hide is still available as a temporary view filter.
  useEffect(() => {
    if (!displayResult) return;
    setHiddenKeys(computeDefaultHiddenKeys(seriesList, model.experimentDefaults?.outputVariables));
  }, [displayResult]); // eslint-disable-line react-hooks/exhaustive-deps

  // When the user edits Output Variables in Settings, reset the temporary
  // legend hide state so the selected variables reappear (and unselected ones
  // hide) without needing a separate Series panel.
  const outputVarsRef = useRef(null);
  useEffect(() => {
    const outputVars = model.experimentDefaults?.outputVariables || [];
    const prev = outputVarsRef.current;
    outputVarsRef.current = outputVars;
    if (!displayResult || !prev) return;
    if (JSON.stringify(prev) !== JSON.stringify(outputVars)) {
      setHiddenKeys(computeDefaultHiddenKeys(seriesList, outputVars));
    }
  }, [model.experimentDefaults?.outputVariables, displayResult, seriesList]);

  const chartData = useMemo(() => buildChartData(displayResult, seriesList, model.experimentDefaults), [displayResult, seriesList, model.experimentDefaults]);
  const baselineSeries = useMemo(
    () => (baselineRef ? expandSeries(baselineRef, model) : []),
    [baselineRef, model]
  );
  const baselineAggregates = useMemo(
    () => (baselineRef ? buildAggregateSeries(baselineRef, model) : []),
    [baselineRef, model]
  );
  const baselineAllSeries = useMemo(
    () => [...baselineSeries, ...baselineAggregates],
    [baselineSeries, baselineAggregates]
  );
  const baselineChartData = useMemo(
    () => (baselineRef ? buildChartData(baselineRef, baselineAllSeries, model.experimentDefaults) : []),
    [baselineRef, baselineAllSeries, model.experimentDefaults]
  );
  const hasData = chartData.length > 0 && seriesList.length > 0;

  // 4A (FN-25, widened): additional saved-run comparisons, resolved from
  // comparisonRunIds + comparisonRunCache into {id, label, series, chartData}
  // — series/chartData built against EACH run's OWN snapshot/config (a
  // comparison run's model may differ from the live model, same as
  // ResultsSummaryPanel's `snapshot = run?.model_snapshot || model`
  // convention), so a comparison stays correct even after the live model
  // has since changed. Runs still being fetched (in comparisonRunIds but
  // not yet in the cache) are silently skipped — they'll appear the render
  // after their getRun() resolves.
  const comparisonRuns = useMemo(() => {
    const out = [];
    for (const id of comparisonRunIds) {
      const run = comparisonRunCache.get(id);
      if (!run || !run.results) continue;
      const runModel = run.model_snapshot || model;
      const series = expandSeries(run.results, runModel);
      // Include the consolidated segment series so a comparison's Data
      // table and charts can show "All segments" too.
      const aggregates = buildAggregateSeries(run.results, runModel);
      const allSeries = [...series, ...aggregates];
      out.push({
        id, label: run.run_label || 'Untitled run', series: allSeries, chartData: buildChartData(run.results, allSeries, run.experiment_config),
        // Only read by ResultsTable.jsx's JSON/Markdown export — see
        // ResultsShell.jsx's identical comparisons memo for why.
        runAt: run.run_at, seed: run.base_seed, config: run.experiment_config, model: runModel, result: run.results,
      });
    }
    return out;
  }, [comparisonRunIds, comparisonRunCache, model]);

  // Describes the CURRENT/live run (this session's just-run simulation, not
  // yet — or never — saved) for ResultsTable.jsx's JSON/Markdown export,
  // the same shape a saved run's `runMeta` already takes in
  // ResultsSummaryPanel.jsx. `snapshotRef` is the model actually simulated
  // (overrides applied, if any) — falls back to the live `model` before the
  // first run.
  const liveRunMeta = useMemo(() => {
    const ed = model.experimentDefaults || {};
    return {
      id: null, label: model.name || 'Current run', runAt: null, seed: resolvedSeed,
      config: {
        integrationMethod: ed.integrationMethod, dt: ed.dt, stopTime: ed.stopTime, warmupPeriod: ed.warmupPeriod,
        stochasticTerms: ed.stochasticTerms, timeUnit: ed.timeUnit, startDate: ed.startDate,
      },
      model: snapshotRef || model,
    };
  }, [model, resolvedSeed, snapshotRef]);

  // Grid/Table/causes-strip have no separate legacy "baseline" mechanism
  // (unlike the Overlay chart, handled internally by ResultsCanvas below) —
  // the quick baseline, when shown, joins the same comparisons list under
  // id 'baseline' so CausesStripPanel's own comparisonRuns prop renders it
  // exactly like any other comparison run.
  const gridTableComparisons = useMemo(() => (
    showBaseline && baselineRef
      ? [{ id: 'baseline', label: 'Baseline', series: baselineAllSeries, chartData: baselineChartData }, ...comparisonRuns]
      : comparisonRuns
  ), [showBaseline, baselineRef, baselineAllSeries, baselineChartData, comparisonRuns]);

  const showResults = status === 'complete' || (simulationResult && !result);

  // Diagram (Flow) view's zen-mode toggle (⛶/Escape) only exists inside
  // ResultsFlowReplay.jsx itself, which (like the rest of the results
  // block) only mounts once showResults is true — so gating on `view`
  // alone would auto-engage zen mode on first load, before any run,
  // hiding RunControls (the Run button) with nothing rendered underneath
  // able to turn it back off: a genuine dead end (regression report).
  // Requiring showResults too means zen mode only ever turns on once
  // there's actually a Flow-view result to look at, i.e. once its own
  // exit control is guaranteed to be mounted. Depends on `view` and
  // `showResults`, not `zenMode` itself, so a manual toggle while still on
  // a shown Flow view isn't immediately fought by this effect re-firing.
  // Not on phones: zen mode hides the tabs and Run controls, and a phone
  // has no Escape key, so it stays a manual choice there (ResultsFlowReplay's
  // ⛶ button).
  useEffect(() => {
    onZenModeChange?.(!!(view === 'Flow' && showResults && !isMobile));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, showResults, isMobile]);

  // Evaluate goals against the latest result
  const goalsEval = displayResult && model.goals ? evaluateGoals(model.goals, displayResult, model) : [];
  // The goals editor opens IN At a glance (not as a separate block above the
  // results), so "Edit goals" and what it opens are in the same place.
  const goalsEditor = showGoals ? <GoalsPanel model={model} onChange={onChange} goalsEval={goalsEval} /> : null;

  // Which parameters have a slider (one rule, shared with the sliders
  // themselves), and — after a slider preview — which values the sliders
  // actually changed. LiveParameterSliders passes every value on every drag,
  // so only a value different from the model's own is marked.
  const sliderIds = useMemo(() => new Set(sliderParameters(model).map(p => p.id)), [model]);
  // A scenario run marks the values its scenario set; a slider preview marks
  // what the sliders changed on top (against the scenario's values, so a
  // seeded scenario value is not claimed by the slider).
  const sliderOverrideLabels = useMemo(() => {
    if (!displayResult || !result) return null;
    const marks = new Map();
    if (ranScenario) {
      const ids = overriddenParameterIds(model, ranScenario.overrides || {});
      for (const [id, label] of labelParameters(ids, `Set by scenario "${ranScenario.name}"`) || []) marks.set(id, label);
    }
    if (isSliderRun.current) {
      const ids = overriddenParameterIds(scenarioModel(model, ranScenario), sliderOverridesRef.current || {});
      for (const [id, label] of labelParameters(ids, 'Set by the Parameters slider') || []) marks.set(id, label);
    }
    return marks.size > 0 ? marks : null;
  }, [model, displayResult, result, status, ranScenario]);

  function goToSlider(parameterId) {
    setShowSliders(true);
    setSliderReveal({ id: parameterId, nonce: Date.now() });
  }

  function chooseHeadlines() {
    setShowSettings(true);
    setHeadlineReveal({ nonce: Date.now() });
  }

  // On a phone Run report and the time-axis toggle join the view-mode row
  // (RunControls scrolls it sideways) rather than taking a row each.
  const phoneExtrasInRow = isMobile && showResults && hasData;
  const phoneExtrasNode = (
    <>
      {result && reportRun && !isSliderRun.current && <ReportActions model={model} run={reportRun} />}
    </>
  );

  return (
    // height:'100%' + this component being the scroll owner (overflowY
    // below) is what lets Flow view's canvas fill the viewport like the
    // Design tab's does -- ExecuteShell.jsx's wrapper is now bounded and
    // non-scrolling for the 'run' tab specifically, so this root needs to
    // both resolve a real height against it AND decide whether to scroll
    // itself. Non-Flow views (Overlay/Per variable/Table) keep scrolling
    // exactly as before, just from this box instead of ExecuteShell's --
    // Flow view gets no outer scroll at all, matching Design, but ONLY in
    // the side-by-side (!isTablet) layout -- that's the one case where a
    // non-scrolling ancestor actually buys something (the canvas filling
    // exact remaining height via flex). In the stacked fallback (isTablet,
    // includes mobile), all of Run's chrome above (RunControls, Live
    // Parameter Sliders, At a glance — especially once expanded) plus the
    // stacked canvas/time-series/table can easily add up to more than a
    // phone's viewport height; clipping instead of scrolling there made
    // whatever didn't fit permanently unreachable (reported: "doesn't let
    // me scroll down if metrics are showing"). Regular document scroll is
    // the right trade-off on a screen too small for the fill trick anyway.
    <div style={{ padding: t.page.gutter, fontFamily: t.fontFamily, display: 'flex', flexDirection: 'column', minHeight: 0, boxSizing: 'border-box', height: '100%', overflowY: (view === 'Flow' && !isTablet) ? 'hidden' : 'auto' }}>
      {!zenMode && (
        <RunControls
          status={status} onRun={() => handleRun()} onCancel={cancel} validationErrors={validationErrors}
          scenarios={scenarios} scenarioId={scenario ? scenario.id : null} onScenarioChange={onScenarioChange}
          progress={progress} costNote={costNote}
          isMobile={isMobile}
          showSettings={showSettings} onToggleSettings={() => setShowSettings(s => !s)}
          showRealityChecks={showRealityChecks} onToggleRealityChecks={() => setShowRealityChecks(s => !s)}
          showSliders={showSliders} onToggleSliders={() => setShowSliders(s => !s)}
          canSaveRun={isSliderRun.current && status === 'complete' && !!displayResult} onSaveRun={() => setSavingSliderRun(true)}
          runSaved={runSaved}
          canProposeValues={!!onProposeValues && canPropose && isSliderRun.current && status === 'complete' && !!displayResult}
          onProposeValues={() => onProposeValues({ kind: 'scenario', proposal: true, name: '', overridesById: combinedOverrides(ranScenarioRef.current, sliderOverridesRef.current), description: '' })}
          resolvedSeed={resolvedSeed}
          hasBaseline={!!baselineRef} showBaseline={showBaseline} onShowBaselineChange={setShowBaseline}
          modelId={model.id} comparisonIds={comparisonRunIds} onToggleComparison={toggleComparisonRun}
          showViewToggle={showResults && hasData} view={view} onViewChange={setView} viewOptions={VIEW_OPTIONS}
          phoneExtras={phoneExtrasInRow ? phoneExtrasNode : null}
        />
      )}

      {/* Error banner — links straight to the impacted variable when the
          message names one findErrorVariable can actually resolve in this
          model, rather than leaving the user to search for it by name. */}
      {status === 'error' && (() => {
        const errorVariable = findErrorVariable(model, error);
        return (
          <div
            role="alert"
            style={{ background: d.danger + '18', border: `1px solid ${d.danger}`, borderRadius: t.radius.md, padding: t.space.md, marginBottom: t.space.lg, fontSize: t.fontSize.sm, color: d.danger }}
          >
            {`Simulation error: ${error}`}
            {errorVariable && onFocusVariable && (
              <>
                {' — '}
                <button
                  onClick={() => onFocusVariable(errorVariable.id)}
                  style={{ background: 'none', border: 'none', padding: 0, color: d.danger, textDecoration: 'underline', cursor: 'pointer', font: 'inherit' }}
                >{`Locate ${labelFor(errorVariable.kind)} "${errorVariable.name}" on canvas`}</button>
              </>
            )}
          </div>
        );
      })()}

      {showSettings && (
        <RunSettingsPanel
          model={model} isMobile={isMobile} onChange={onChange}
          lastRunMeta={displayResult?.meta} revealSection={headlineReveal}
        />
      )}

      {showRealityChecks && <RealityChecksPanel model={model} />}

      {/* Live Parameter Sliders sit above the results they drive (dragging
          one triggers a debounced re-run whose output appears below) rather
          than after them — a control belongs next to what it controls, not
          on the far side of a scroll from it. */}
      {!zenMode && (
        <LiveParameterSliders
          model={runModel}
          resetKey={`scenario:${scenario ? scenario.id : 'base'}`}
          onRunWithOverrides={overrides => handleRun(overrides)}
          expanded={showSliders}
          reveal={sliderReveal}
        />
      )}

      {/* Before the first run: goals are still found and edited here (the
          toolbar's Goals toggle is gone), and the block says the headline
          figures arrive with the run. */}
      {!zenMode && !showResults && (
        <div style={{ marginBottom: t.space.lg }}>
          <ResultsAtAGlance
            model={model}
            result={null}
            goals={model.goals || []}
            goalsEval={[]}
            headlineRows={[]}
            onEditGoals={() => setShowGoals(s => !s)}
            editingGoals={showGoals}
            goalsEditor={goalsEditor}
            onChooseHeadlines={chooseHeadlines}
          />
        </div>
      )}

      {/* Results: chart / per-variable / table / diagram */}
      {showResults && (
        <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', width: '100%', maxWidth: '100%', margin: '0 auto', gap: t.space.lg }}>
          {/* result is this session's fresh run (useSimulation()'s local
              state, reset on remount); simulationResult is the parent's
              longer-lived copy, which survives switching away to another
              tab and back. Showing simulationResult alone (result is null)
              means we're displaying a run from earlier this session, not
              one that just happened — worth saying so, since opening this
              tab and immediately seeing a chart otherwise reads as "it
              already ran" with no indication it's stale relative to any
              settings changes made since. */}
          {(!result && simulationResult) || (!zenMode && result && ranScenario) || (!zenMode && !phoneExtrasInRow && result && reportRun && !isSliderRun.current) ? (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: t.space.sm, flexWrap: 'wrap', marginBottom: t.space.sm }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: t.space.xs, flexWrap: 'wrap' }}>
              {!result && simulationResult && (
                <span data-testid="last-run-note" style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: t.fontSize.xs, color: d.textMuted, background: d.surfaceAlt, border: `1px solid ${d.border}`, borderRadius: t.radius.full, padding: '4px 10px' }}>
                  {savedRun
                    ? <>{savedRunOutdated
                      ? `Showing your last saved run${savedRunTime ? ` from ${savedRunTime}` : ''}. The model has changed since then.`
                      : `Showing your last saved run${savedRunTime ? ` from ${savedRunTime}` : ''}.`}</>
                    : <>Showing your last run this session</>}
                  <button
                    type="button"
                    onClick={() => handleRun()}
                    style={{ padding: 0, background: 'none', border: 'none', color: d.accent, cursor: 'pointer', fontSize: t.fontSize.xs, fontWeight: t.fontWeight.semibold }}
                  >Run &amp; Save</button>
                </span>
              )}
              {!zenMode && result && ranScenario && (
                <span data-testid="scenario-run-note" style={{ display: 'inline-flex', alignItems: 'center', fontSize: t.fontSize.xs, color: d.textMuted, background: d.surfaceAlt, border: `1px solid ${d.border}`, borderRadius: t.radius.full, padding: '4px 10px' }}>
                  {`Showing scenario "${ranScenario.name}": the base model with ${scenarioChangeText(model, ranScenario)}. The values it changed are marked under Parameters.`}
                </span>
              )}
              </div>
              {!zenMode && !phoneExtrasInRow && result && reportRun && !isSliderRun.current && (
                <ReportActions model={model} run={reportRun} />
              )}
            </div>
          ) : null}

          {!zenMode && <RunStopNotice model={model} result={displayResult} />}
          {!zenMode && <RunRobustNotice model={model} result={displayResult} />}

          {/* ResultsCanvas always renders At a glance/Parameters (view-independent,
              only zenMode hides them) plus, for every non-Flow view, the
              collapsible "Results" section. Flow renders as its own direct
              child right where that section would otherwise sit — its own
              root already provides the flex:1/minHeight:0 fill this
              container wants, and a "RESULTS" header row with no collapse
              affordance (Flow's canvas is never meant to be hidden this
              way) was just dead chrome above the canvas. */}
          <ResultsCanvas
            idPrefix="live-" zenMode={zenMode}
            onChangeModel={onChange}
            model={model} result={displayResult}
            comparisons={comparisonRuns}
            showBaseline={showBaseline} baselineSeries={baselineSeries} baselineChartData={baselineChartData}
            hiddenKeys={hiddenKeys} onToggleHiddenKey={toggleSeriesKey} onHiddenKeysChange={setHiddenKeys}
            view={view} dateMode={dateMode} runMeta={liveRunMeta} onTraceVariable={setTraceRootId}
            canToggleTimeAxis={!zenMode && canToggleTimeAxis}
            onTimeAxisModeChange={setTimeAxisDates}
            goalsEval={goalsEval}
            onEditGoals={() => setShowGoals(s => !s)}
            editingGoals={showGoals}
            goalsEditor={goalsEditor}
            onChooseHeadlines={chooseHeadlines}
            parametersModel={liveRunMeta.model}
            parameterOverrides={sliderOverrideLabels}
            sliderIds={sliderIds}
            onGoToSlider={goToSlider}
            footer={displayResult && (
              <p style={{ fontSize: t.fontSize.xs, color: d.textMuted, marginTop: t.space.sm }}>
                {`${displayResult.meta?.integrationMethod?.toUpperCase()} · DT=${displayResult.meta?.dt} · ${displayResult.meta?.stepsRecorded} steps · Seed: ${displayResult.meta?.seed} · ${displayResult.meta?.wallClockMs}ms`}
              </p>
            )}
          />
          {view === 'Flow' && (
            <ResultsFlowReplay
              model={model} displayResult={displayResult}
              seriesList={seriesList} chartData={chartData} hiddenKeys={hiddenKeys} onToggleKey={toggleSeriesKey}
              zenMode={zenMode} onZenModeChange={onZenModeChange}
              dateMode={dateMode} canToggleTimeAxis={canToggleTimeAxis} onTimeAxisModeChange={setTimeAxisDates}
            />
          )}
        </div>
      )}

      {/* 4C (FN-14): the causes strip renders as a modal overlay — same
          fixed-inset/backdrop convention as ConfirmDialog — rather than
          inline in the results flow, since a drill session can run several
          hops deep and shouldn't fight the page for vertical space. Keyed
          on traceRootId so a NEW trace (different root) starts its own
          fresh drill path instead of resuming a stale one. */}
      {traceRootId && displayResult && (
        <div
          style={{ position: 'fixed', inset: 0, background: d.overlay, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', zIndex: t.zIndex.modal, padding: t.page.gutter, boxSizing: 'border-box', overflowY: 'auto' }}
          onClick={e => { if (e.target === e.currentTarget) setTraceRootId(null); }}
        >
          <div style={{ width: '100%', maxWidth: t.page.prose, marginTop: t.space.xl }}>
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
                model={model} result={displayResult} rootId={traceRootId}
                onClose={() => setTraceRootId(null)}
                comparisonRuns={gridTableComparisons}
                dateMode={dateMode}
              />
            </ErrorBoundary>
          </div>
        </div>
      )}

      {/* C: prompts for a name before actually saving — the
          describeOverrides(...) fallback keeps a sensible non-blank
          default even if sliderOverridesRef.current is somehow empty. */}
      {savingSliderRun && (
        <SaveSliderRunDialog
          defaultName={
            describeOverrides(snapshotRef, sliderOverridesRef.current)
            || `Slider — ${new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}`
          }
          onConfirm={name => { saveSliderRun(name); setSavingSliderRun(false); }}
          onClose={() => setSavingSliderRun(false)}
        />
      )}
    </div>
  );
}

// "2 values changed", counted as the Parameters list counts them (a value the
// scenario sets to the model's own value is not a change).
function scenarioChangeText(model, scenario) {
  const n = overriddenParameterIds(model, scenario?.overrides || {}).size;
  if (n === 0) return 'no values changed';
  return n === 1 ? '1 value changed' : `${n} values changed`;
}
