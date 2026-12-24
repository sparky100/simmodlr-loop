import { useState, useEffect, useMemo, useRef } from 'react';
import { getPublishedSimulator, loadPrecomputedResults, simulatorUrl } from '../../db/publishedSimulators.js';
import { publishedFingerprint, publishedRuns } from './precomputedRuns.js';
import { useSimulation } from '../execute/useSimulation.js';
import { publishedConfig } from './precomputedRuns.js';
import { applyOverrides, listOverridableVariables, parseOverrideKey } from '../../engine/applyOverrides.js';
import { expandSeries, buildAggregateSeries, buildChartData, filterChartDataToSeries, mergeComparisonData, seriesForSegment, segmentChoicesFor, ALL_SEGMENTS } from '../execute/resultsSeries.js';
import { evaluateGoals } from '../../engine/goalsEvaluation.js';
import { validateModel } from '../../engine/validator.js';
import ResultsPerVariableGrid from '../execute/ResultsPerVariableGrid.jsx';
import StatementPanel from '../execute/StatementPanel.jsx';
import ResultsSubGroup from '../execute/ResultsSubGroup.jsx';
import LiveParameterSliders from '../execute/LiveParameterSliders.jsx';
import { formatModelValue, eventBandsFor } from './readableValues.js';
import { readShareParams, buildShareSearch, movedValues, onlyExposedValues } from './shareLink.js';
import { leverGroups } from '../execute/sliderUtils.js';
import { plainName, plainSeriesLabel, plainModel } from './plainNames.js';
import PublishedCaseComparison, { publishedOutputGroups, limitChartGroups, ShowAllCharts, FIRST_CHART_COUNT } from './PublishedCaseComparison.jsx';
import SegmentPicker from '../shared/SegmentPicker.jsx';
import { formatGoalValue } from '../shared/charts/formatValue.js';
import { findVariable } from '../../engine/modelExplanation.js';
import Markdown from '../shared/Markdown.jsx';
import { buildModelDocumentation, modelDocumentationHtml, modelDocumentationMarkdown } from '../../reports/modelDocumentation.js';
import { robustnessFor } from '../../reports/robustnessSummary.js';
import { safeFileStem } from '../../reports/reportDownload.js';
import DocumentMenu from '../shared/DocumentMenu.jsx';
import t from '../shared/tokens.js';
import { useTheme } from '../shared/ThemeContext.jsx';
import RunRobustNotice from '../execute/RunRobustNotice.jsx';
import { useMediaQuery } from '../shared/useMediaQuery.js';

// The published simulator — a public, interactive view of one model, at a
// stable URL, for anyone (no account needed).
//
// This is the thing a consultant emails to a client. Without it, a model
// built in Loop can only be handed over as a PDF; with it, the client can
// open the model, move the parameters that matter, and watch what
// happens.
//
// Three things shape it:
//
// 1. **The model runs in the browser.** The engine is client-side (a Web
//    Worker), so there is no server-side run to call and no per-viewer
//    cost. The public payload carries the model JSON; that is also why
//    publishing makes the equations readable by anyone with the link, and
//    why the owner is told so before they publish.
// 2. **The owner chooses what is exposed.** The parameters a client may
//    move and the outputs they see are the owner's decision, stored as
//    variable ids. A model with thirty constants does not hand all thirty
//    to a client.
// 3. **It is read-only.** Nothing here can change the owner's model. The
//    only route out is "Open in Loop", which is the app's normal
//    (signed-in) flow, where a client can take a copy if they want one.

function cloneModel(model) {
  return JSON.parse(JSON.stringify(model));
}

// The slider key for the Baseline. The sliders re-seed when their reset
// key changes, and a null key means "no reset" — so the Baseline needs a
// key of its own, or picking it after a case left the case's values in
// the sliders (and in the next run, labelled "the model as published").
const BASELINE_KEY = '__baseline';

// A case's overrides, keyed the way the slider rows are.
//
// A scenario can set a subscripted constant uniformly (key: the constant's
// id), but the sliders have one row per element (key: id + element). Left
// as it was, the uniform key loaded into no slider, and in a run the
// element sliders' own values — applied after it — undid the case.
export function caseOverridesByRow(overrides, rows) {
  const out = {};
  for (const [key, value] of Object.entries(overrides || {})) {
    if (rows.some(r => r.id === key)) { out[key] = value; continue; }
    const elementRows = rows.filter(r => r.baseId === key && r.id !== key);
    if (elementRows.length > 0) for (const r of elementRows) out[r.id] = value;
    else out[key] = value;
  }
  return out;
}

// A long description, clamped with a "Read more".
//
// A model's description is the author's own words, and a good one is long
// — the UK energy model publishes 1,500 characters of it. On a phone that
// is thirty-five lines, two screens of prose before the visitor reaches a
// single chart. So the description is clamped to a few lines, and the
// reader can open it.
//
// The clamp is measured, not guessed: the ref reports whether the text
// actually overflows the clamp, so the "Read more" only appears when
// there is genuinely more to read.
function ClampedDescription({ text, isMobile }) {
  const { C: d } = useTheme();
  const [expanded, setExpanded] = useState(false);
  const [overflows, setOverflows] = useState(false);
  const ref = useRef(null);
  const lines = isMobile ? 4 : 8;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    setOverflows(el.scrollHeight > el.clientHeight + 2);
  }, [text, lines, expanded]);

  return (
    <div>
      <p
        ref={ref}
        style={{
          margin: '0 0 8px', fontSize: t.fontSize.sm, color: d.textMuted,
          display: '-webkit-box', WebkitLineClamp: expanded ? 'unset' : lines,
          WebkitBoxOrient: 'vertical', overflow: expanded ? 'visible' : 'hidden',
        }}
      >
        {text}
      </p>
      {overflows && (
        <button
          onClick={() => setExpanded(e => !e)}
          style={{ background: 'none', border: 'none', padding: 0, margin: '0 0 8px', color: d.accent, cursor: 'pointer', fontSize: t.fontSize.xs, fontWeight: t.fontWeight.semibold }}
        >
          {expanded ? 'Show less' : 'Read more'}
        </button>
      )}
    </div>
  );
}

// The publisher's "About this model" text (migration 017). It is written
// for the client and is the only notes text sent. Collapsed: the page's
// job is the model, and a visitor who wants the background opens it.
function AboutThisModel({ notes }) {
  const { C: d } = useTheme();
  const [open, setOpen] = useState(false);
  return (
    <div style={{ margin: '0 0 8px', maxWidth: 720 }}>
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        aria-expanded={open}
        style={{ background: 'none', border: 'none', padding: 0, color: d.accent, cursor: 'pointer', fontSize: t.fontSize.xs, fontWeight: t.fontWeight.semibold }}
      >
        {open ? '▾ About this model' : '▸ About this model'}
      </button>
      {open && (
        <div style={{ marginTop: 6, padding: t.space.md, background: d.surface, border: `1px solid ${d.border}`, borderRadius: t.radius.md, fontSize: t.fontSize.sm, lineHeight: 1.55 }}>
          <Markdown text={notes} d={d} />
        </div>
      )}
    </div>
  );
}

// A model that cannot run, said plainly. The engine's own message is
// "Model has validation errors. Call validate() first." plus the error
// list — developer-speak, and nobody visiting a client link should see it.
function CannotRunNotice({ modelName }) {
  const { C: d } = useTheme();
  return (
    <div style={{ background: d.surface, border: `1px solid ${d.border}`, borderRadius: t.radius.md, padding: t.space.lg, marginBottom: t.space.lg }}>
      <h2 style={{ fontSize: t.fontSize.sm, fontWeight: t.fontWeight.bold, margin: '0 0 6px' }}>
        This model cannot run yet
      </h2>
      <p style={{ margin: 0, fontSize: t.fontSize.xs, color: d.textMuted, lineHeight: 1.5 }}>
        {`The author is still finishing this model, so there is nothing to show yet. Please check back later${
          modelName ? `, or contact the author of “${modelName}”.` : '.'
        }`}
      </p>
    </div>
  );
}

// A published simulator gives the same numbers every time it is opened.
// A random seed would make a client's second visit disagree with their
// first, which is exactly the sort of thing that loses a model its
// credibility. The model's own seed still wins.

// The outputs the page shows: the owner's exposed list, or, when that is
// empty, the outputs ticked in the model's Run settings. Empty when both are
// empty, and the page then charts every variable.
export function exposedOutputsFor(exposedOutputs, model) {
  const published = new Set(exposedOutputs || []);
  if (published.size > 0) return published;
  const ticked = model?.experimentDefaults?.outputVariables;
  return new Set(Array.isArray(ticked) ? ticked : []);
}

// The tab name. "Data table" for every model: the table reads money, people
// and energy alike, so the name no longer depends on the units. Kept as a
// function so the page and its tests share one source for the label.
export function tableViewLabel() {
  return 'Data table';
}

// What a visitor reads when there is nothing to chart. Not app wording.
const VISITOR_EMPTY = 'This model has no outputs to show.';

export default function SimulatorPage({ modelId }) {
  const { C: d } = useTheme();
  const isMobile = useMediaQuery(`(max-width: ${t.breakpoints.mobile}px)`);
  const [payload, setPayload] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [runRequest, setRunRequest] = useState(null);
  // Which view the visitor is in: the cases side by side (the finding),
  // or the interactive model (the exploration). The cases are the
  // deliverable, so they are what a client sees first.
  const [view, setView] = useState('compare');
  // The segment a visitor is reading, shared by the charts and the data
  // table. Null until a run supplies the segments; the first one is shown.
  const [segmentChoice, setSegmentChoice] = useState(null);
  // On a phone the parameters start collapsed — see the aside below.
  const [paramsOpen, setParamsOpen] = useState(!isMobile);
  const sim = useSimulation();
  // The Baseline from the case comparison, which runs first. "Try it"
  // opens on exactly that run (same model, same config, no overrides),
  // so it is shown straight away instead of running the model again —
  // on a big model that was several seconds of "Running the model…" for
  // a result the page already had.
  const [comparisonBaseline, setComparisonBaseline] = useState(null);
  // The whole case batch, kept at page level: the comparison view unmounts
  // when the visitor switches to the table, so its own state would be lost,
  // and re-running six cases to draw a table would be wasteful.
  const [caseResults, setCaseResults] = useState(null);
  // The owner's precomputed runs (see precomputed.js), used only while the
  // fingerprint they were made from still matches this page's own.
  const [stored, setStored] = useState({ status: 'checking' });
  // Hold the comparison back only while a stored set is being checked, so a
  // simulator without one mounts its comparison exactly as before.
  const awaitingStored = !!payload?.resultsFingerprint && stored.status === 'checking';
  const liveResult = sim.status === 'idle' ? comparisonBaseline : sim.result;
  // While a re-run is in flight (a slider moved, a case picked) the last
  // result stays on screen, dimmed, rather than the charts vanishing and
  // the page collapsing to a line of text on every slider move.
  const lastResult = useRef(null);
  if (liveResult) lastResult.current = liveResult;
  const rerunning = sim.status === 'running' && !liveResult && !!lastResult.current;
  const result = liveResult || (sim.status === 'running' ? lastResult.current : null);

  // The Baseline every "Try it" chart is drawn against: the comparison's,
  // or — on a model with no cases — the page's own first run, which is the
  // model as published. Captured from a run marked as the baseline, so a
  // slider run never becomes the reference.
  const [ownBaseline, setOwnBaseline] = useState(null);
  const baselineResult = comparisonBaseline || ownBaseline;

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    getPublishedSimulator(modelId).then(({ data, error }) => {
      if (cancelled) return;
      setPayload(data);
      setLoadError(error || null);
      setLoading(false);
    });
    return () => { cancelled = true; };
  }, [modelId]);

  const modelJson = payload?.model?.model_json || null;

  // A model with blocking validation errors cannot run. The engine would
  // throw, and the visitor would be shown a raw "Model has validation
  // errors" message with a list of developer-speak. Checking here gives
  // them a plain explanation instead, and stops the page pretending to
  // work. (The publish control refuses to publish such a model in the
  // first place — this is the belt to that braces.)
  const validation = useMemo(
    () => (modelJson ? validateModel(modelJson) : null),
    [modelJson],
  );
  const cannotRun = !!(validation && validation.errors.length > 0);

  // The owner's choices: which parameters a client may move, which
  // outputs they see.
  const exposedParamIds = useMemo(() => new Set(payload?.exposedParams || []), [payload]);
  // An empty exposed list falls back to the outputs ticked in the model's
  // Run settings — the owner's own shortlist, the same one the app shows.
  // Only when that is empty too does the page chart every variable.
  const exposedOutputIds = useMemo(() => exposedOutputsFor(payload?.exposedOutputs, modelJson), [payload, modelJson]);
  const exposedOutputList = useMemo(() => [...exposedOutputIds], [exposedOutputIds]);
  // The model as a visitor reads its names. Display only: runs use modelJson.
  const displayModel = useMemo(() => plainModel(modelJson), [modelJson]);

  // The published cases — the owner's saved scenarios, as named cases a
  // visitor can select. Selecting one loads its values into the sliders
  // and re-runs the model; the visitor can then keep moving a slider
  // from there, so a case is a starting point rather than a cage.
  const cases = useMemo(() => payload?.exposedScenarios || [], [payload]);
  // The link's own state, read once on load: the case and the slider values
  // the visitor moved. Written back to the address bar as they change.
  const [shared] = useState(() => readShareParams(typeof window !== 'undefined' ? window.location.search : ''));
  const [selectedCaseId, setSelectedCaseId] = useState(shared.caseId);
  // The slider values the visitor has moved (the link's `set` entries).
  const [sliderValuesRaw, setSliderValues] = useState(shared.values);
  const sliderValues = useMemo(() => onlyExposedValues(sliderValuesRaw, exposedParamIds), [sliderValuesRaw, exposedParamIds]);
  // Seeds the sliders from the link on load. Cleared once a case is picked,
  // because a case resets every slider.
  const [startValuesRaw, setStartValues] = useState(shared.values);
  const startValues = useMemo(() => onlyExposedValues(startValuesRaw, exposedParamIds), [startValuesRaw, exposedParamIds]);
  const [linkCopied, setLinkCopied] = useState(false);
  async function copyViewLink() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setLinkCopied(true);
      setTimeout(() => setLinkCopied(false), 1500);
    } catch (_) {
      setLinkCopied(false);
    }
  }
  const selectedCase = useMemo(
    () => cases.find(c => c.id === selectedCaseId) || null,
    [cases, selectedCaseId],
  );

  // The cases as table comparisons: the batch's baseline is results[0], and
  // each case follows in the same order as `cases`.
  const caseComparisons = useMemo(() => {
    if (!Array.isArray(caseResults) || caseResults.length < 2 || !modelJson) return [];
    return caseResults.slice(1).map((entry, index) => ({
      id: cases[index]?.id || `case-${index}`,
      label: entry.label,
      model: modelJson,
      result: entry.result,
    }));
  }, [caseResults, cases, modelJson]);

  // One config for every run on this page — one seed, one horizon — so
  // the cases differ only by their overrides.
  const config = useMemo(() => {
    if (!modelJson) return null;
    return publishedConfig(modelJson);
  }, [modelJson]);

  // Use the owner's precomputed runs only when their fingerprint is the one
  // this page computes now. Anything else (no stored set, a changed model, a
  // failed read) leaves the stored state at 'none', and the page runs live.
  useEffect(() => {
    if (!payload || !modelJson) return undefined;
    if (!payload.resultsFingerprint) {
      setStored({ status: 'none' });
      return undefined;
    }
    let cancelled = false;
    setStored({ status: 'checking' });
    (async () => {
      const fingerprint = await publishedFingerprint(modelJson, cases);
      let runs = null;
      if (fingerprint === payload.resultsFingerprint) {
        const keys = ['baseline', ...cases.map(c => c.id)];
        const files = await loadPrecomputedResults(modelId, fingerprint, keys);
        if (files) {
          const labels = publishedRuns(modelJson, cases).map(r => r.label);
          runs = keys.map((key, i) => ({ label: labels[i], result: files[key] }));
        }
      }
      if (!cancelled) setStored(runs ? { status: 'stored', runs } : { status: 'none' });
    })();
    return () => { cancelled = true; };
  }, [payload, modelJson, cases, modelId]);

  // With no cases there is nothing to compare, so the interactive view is
  // the only one on offer.
  const hasCases = cases.length > 0;
  const activeView = hasCases ? view : 'try';

  // What the selected case changes, by name. A visitor should be able to
  // see WHY the results differ from the baseline — including a parameter
  // the owner did not expose as a slider, which is the one case where
  // the explanation matters most. These ids are also what the slider
  // list marks, because a case IS a set of parameter values.
  const caseChanges = useMemo(() => {
    if (!selectedCase) return [];
    // Constants, and stocks — a scenario can set a stock's starting value.
    const nameById = new Map([
      ...(modelJson?.constants || []).map(c => [c.id, plainName(c.name)]),
      ...(modelJson?.stocks || []).map(st => [st.id, `${plainName(st.name)} (starting value)`]),
    ]);
    return Object.keys(selectedCase.overrides || {}).map(key => {
      const { id, element } = parseOverrideKey(key);
      const name = nameById.get(id) || plainName(id);
      return {
        key,
        id: key,
        name: element ? `${name}[${element.split('|').join(', ')}]` : name,
        value: selectedCase.overrides[key],
      };
    });
  }, [selectedCase, modelJson]);

  // The selected case's values keyed by slider row — what the sliders
  // load, what they mark, and what every run under the case starts from.
  const overridableRows = useMemo(
    () => (modelJson ? listOverridableVariables(modelJson) : []),
    [modelJson],
  );
  const caseRowOverrides = useMemo(
    () => (selectedCase ? caseOverridesByRow(selectedCase.overrides, overridableRows) : null),
    [selectedCase, overridableRows],
  );
  // Switches that are on in the run shade their charts from the event on.
  const eventBands = useMemo(
    () => eventBandsFor(modelJson, { ...(caseRowOverrides || {}), ...(sliderValues || {}) }),
    [modelJson, caseRowOverrides, sliderValues],
  );
  // The slider rows the selected case sets — the ones marked in the list.
  const caseParamIds = useMemo(
    () => new Set(Object.keys(caseRowOverrides || {})),
    [caseRowOverrides],
  );

  function handleSelectCase(caseId) {
    if (!modelJson || cannotRun) return;
    const c = cases.find(x => x.id === caseId) || null;
    setSelectedCaseId(c ? c.id : null);
    setSliderValues({});
    setStartValues({});
    const { model } = applyOverrides(cloneModel(modelJson), c?.overrides || {});
    setRunRequest({ model, config, isBaseline: !c });
  }

  // A run request is a state value rather than a direct call, so the
  // effect that performs it depends on ONE thing and cannot loop.
  useEffect(() => {
    if (runRequest?.isBaseline && sim.status === 'complete' && sim.result && !ownBaseline) setOwnBaseline(sim.result);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- captured once
  }, [sim.status, sim.result]);

  useEffect(() => {
    if (!runRequest) return;
    sim.run(runRequest.model, runRequest.config);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `sim.run` reads
    // only a ref and setState, so a stale closure is safe; the dependency
    // is the request itself.
  }, [runRequest]);

  // The first run, as soon as the model arrives — but only for the
  // interactive view. A model that cannot run is never run: the engine
  // would throw, and the visitor would get a raw error instead of an
  // explanation.
  const ranInitial = useRef(false);
  useEffect(() => {
    if (!modelJson || cannotRun || activeView !== 'try' || ranInitial.current) return;
    ranInitial.current = true;
    // A link to a case, or to moved sliders, starts from that view even when
    // the comparison has already run the baseline: the view shows the linked
    // state, not the model as published.
    const startCase = cases.find(c => c.id === shared.caseId) || null;
    const linked = { ...(startCase?.overrides || {}), ...onlyExposedValues(shared.values, exposedParamIds) };
    if (Object.keys(linked).length > 0) {
      const { model } = applyOverrides(cloneModel(modelJson), linked);
      setRunRequest({ model, config, isBaseline: false });
      return;
    }
    if (comparisonBaseline) return;
    setRunRequest({ model: cloneModel(modelJson), config, isBaseline: true });
  }, [modelJson, cannotRun, activeView, config, comparisonBaseline]);
  function handleRunWithOverrides(overrides) {
    if (!modelJson || cannotRun) return;
    // The selected case's overrides are applied first, and the slider
    // values second: a slider the visitor has moved wins, and a case
    // that sets a parameter the owner did NOT expose still applies — the
    // sliders know nothing about it, so without this it would be silently
    // dropped the moment a visitor touched anything.
    setSliderValues(movedValues(overrides, modelJson.constants));
    const merged = { ...(caseRowOverrides || {}), ...overrides };
    const { model } = applyOverrides(cloneModel(modelJson), merged);
    setRunRequest({ model, config });
  }

  const seriesList = useMemo(
    () => (result && modelJson ? expandSeries(result, modelJson) : []),
    [result, modelJson],
  );
  // The consolidated series for each segmented output — one line combining
  // every element — charted when "All segments" is chosen.
  const aggregateSeries = useMemo(
    () => (result && modelJson ? buildAggregateSeries(result, modelJson) : []),
    [result, modelJson],
  );
  // Chart data carries both readings, so switching segment does not rebuild
  // it; the visible series is what filters it.
  const allSeries = useMemo(() => [...seriesList, ...aggregateSeries], [seriesList, aggregateSeries]);
  const chartData = useMemo(
    () => (result && modelJson ? buildChartData(result, allSeries, modelJson.experimentDefaults) : []),
    [result, allSeries, modelJson],
  );

  // Only the outputs the owner exposed are charted.
  const exposedSeries = useMemo(
    () => (exposedOutputIds.size > 0
      ? seriesList.filter(s => exposedOutputIds.has(s.id))
      : seriesList).map(s => ({ ...s, label: plainSeriesLabel(s.label) })),
    [seriesList, exposedOutputIds],
  );
  const exposedAggregates = useMemo(
    () => (exposedOutputIds.size > 0
      ? aggregateSeries.filter(s => exposedOutputIds.has(s.id))
      : aggregateSeries).map(s => ({ ...s, label: plainSeriesLabel(s.label) })),
    [aggregateSeries, exposedOutputIds],
  );
  // One segment scope for the charts and the data table below, so a reader
  // never sees one segment charted and another in the rows. The first
  // element is the default, as before; "All segments" is a choice of its
  // own and is never picked silently.
  const segmentChoices = useMemo(() => segmentChoicesFor(exposedSeries), [exposedSeries]);
  const chosenSegment = useMemo(() => {
    if (segmentChoice === ALL_SEGMENTS && segmentChoices.some(c => c.value === ALL_SEGMENTS)) return ALL_SEGMENTS;
    if (segmentChoice && segmentChoices.some(c => c.value === segmentChoice)) return segmentChoice;
    return segmentChoices.find(c => c.value !== ALL_SEGMENTS)?.value ?? null;
  }, [segmentChoice, segmentChoices]);
  const visibleSeries = useMemo(
    () => seriesForSegment(exposedSeries, exposedAggregates, chosenSegment),
    [exposedSeries, exposedAggregates, chosenSegment],
  );
  // The Baseline as a comparison line on every chart, so a visitor always
  // sees how far their slider settings (or a case) move the model from it.
  // Left off while the result on screen IS the baseline: the two lines
  // would sit on top of each other.
  const baselineRuns = useMemo(() => {
    if (!baselineResult || !result || result === baselineResult || !modelJson) return [];
    // Its chart data is built from its own series, so a variable missing
    // from one run is a gap in that line rather than a crash.
    const baselineSeries = expandSeries(baselineResult, modelJson);
    const baselineAggregates = buildAggregateSeries(baselineResult, modelJson);
    return [{
      id: 'baseline',
      label: 'Baseline — the model as published',
      series: allSeries,
      chartData: buildChartData(baselineResult, [...baselineSeries, ...baselineAggregates], modelJson.experimentDefaults),
    }];
  }, [baselineResult, result, allSeries, modelJson]);
  const visibleChartData = useMemo(
    () => filterChartDataToSeries(mergeComparisonData(chartData, baselineRuns), visibleSeries, baselineRuns),
    [chartData, visibleSeries, baselineRuns],
  );
  // The outputs by sub-model, each group collapsible (null: render flat).
  const outputGroups = useMemo(
    () => publishedOutputGroups(visibleSeries, modelJson),
    [visibleSeries, modelJson],
  );
  const [allCharts, setAllCharts] = useState(false);
  const chartLimit = useMemo(
    () => limitChartGroups(outputGroups || [{ subModel: null, items: visibleSeries }], allCharts ? Infinity : FIRST_CHART_COUNT),
    [outputGroups, visibleSeries, allCharts],
  );

  // When the owner shares the evidence, one line says what stands behind the
  // model. The documentation lists each record; this is the count.
  const evidenceLine = useMemo(() => {
    if (payload?.includesEvidence !== true || !modelJson) return null;
    const records = (modelJson.evidence || []).length;
    const assumptions = (modelJson.assumptions || []).length;
    if (records === 0 && assumptions === 0) return null;
    const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
    return `${plural(records, 'evidence record', 'evidence records')} and ${plural(assumptions, 'assumption', 'assumptions')} stand behind this model. The documentation lists what each one backs.`;
  }, [payload, modelJson]);

  // The address bar follows the view, so copying it shares what is on screen.
  useEffect(() => {
    if (typeof window === 'undefined' || !window.history?.replaceState) return;
    const search = buildShareSearch(selectedCaseId, sliderValues);
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${search}${window.location.hash}`);
  }, [selectedCaseId, sliderValues]);

  // Slider values read as the visitor should see them: percents, and years
  // as a month and year. Looked up by the constant's own id.
  const sliderValueText = (p, value) => formatModelValue(value, (modelJson?.constants || []).find(c => c.id === (p.baseId || p.id)));

  const goals = useMemo(
    () => (result && modelJson ? evaluateGoals(modelJson.goals || [], result, modelJson) : []),
    [result, modelJson],
  );

  const title = payload?.title || payload?.model?.name || 'Model simulator';
  const description = payload?.description || payload?.model?.description || '';
  const notes = String(payload?.publicNotes || '').trim();
  // On unless the owner switched it off (undefined before migration 014,
  // which is fine: both documents are built from what the page already has).
  const offerDownloads = payload?.offerDownloads !== false;
  // The model documentation, built in the browser from the payload — so it
  // holds exactly what the owner published and nothing more. Without the
  // evidence it leaves the backing sections out rather than reporting
  // "none recorded" for everything.
  function buildDocumentation() {
    return buildModelDocumentation(
      // The documentation's Notes section is the publisher's text too.
      { ...modelJson, name: title, description, notes },
      // The run on screen, so a reader of the documentation sees the same caveat as the page.
      { includeEvidence: payload?.includesEvidence === true, robustness: robustnessFor(modelJson, result) },
    );
  }

  if (loading) {
    // The page's own shape — header, case cards, charts — in grey, so the
    // page does not jump from a centred line of text to a full layout
    // when the model arrives.
    const block = (h, w, extra = {}) => ({ height: h, width: w, background: d.border, borderRadius: 4, opacity: 0.35, ...extra });
    return (
      <div aria-busy="true" style={{ minHeight: '100dvh', background: d.bg, color: d.textMuted, fontFamily: t.fontFamily }}>
        <header style={{ borderBottom: `1px solid ${d.border}`, background: d.surfaceAlt, padding: `${t.space.lg} clamp(16px, 4vw, 48px)` }}>
          <div style={{ maxWidth: 1200, margin: '0 auto' }}>
            <div style={block(20, 'min(360px, 70%)', { marginBottom: 10 })} />
            <div style={block(12, 'min(720px, 100%)', { marginBottom: 6 })} />
            <div style={block(12, 'min(560px, 85%)')} />
          </div>
        </header>
        <div style={{ maxWidth: 1200, margin: '0 auto', padding: `${t.space.lg} clamp(16px, 4vw, 48px)` }}>
          <p role="status" style={{ margin: '0 0 12px', fontSize: t.fontSize.sm }}>Loading the model…</p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: t.space.sm, marginBottom: t.space.lg }}>
            {[0, 1, 2].map(i => <div key={i} style={block(44, undefined, { flex: '1 1 200px' })} />)}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : 'repeat(auto-fill, minmax(320px, 1fr))', gap: t.space.md }}>
            {[0, 1].map(i => <div key={i} style={block(220, undefined)} />)}
          </div>
        </div>
      </div>
    );
  }

  if (loadError || !payload) {
    return (
      <div style={{ minHeight: '100dvh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: d.bg, color: d.text, fontFamily: t.fontFamily, padding: 24, textAlign: 'center' }}>
        <div style={{ maxWidth: 460 }}>
          <h1 style={{ fontSize: 20, fontWeight: 600, margin: '0 0 8px' }}>This simulator is not available</h1>
          <p style={{ color: d.textMuted, fontSize: 14, margin: 0 }}>
            {loadError
              ? 'It could not be loaded. Please try again in a moment.'
              : 'The link may be wrong, or the author may have switched the simulator off.'}
          </p>
        </div>
      </div>
    );
  }

  const paramCount = exposedParamIds.size;
  // A model that cannot run gets no sliders — they would do nothing, and
  // inviting a visitor to try something that cannot work is worse than
  // saying plainly that it is not ready.
  //
  // And the sliders belong to the INTERACTIVE view only. The comparison
  // runs every case with its own overrides, so a slider moved there
  // changes nothing on screen — which is worse than not offering it, and
  // on a phone it also costs the comparison a third of the width.
  const showParams = paramCount > 0 && !cannotRun && activeView === 'try';
  // Two columns (parameters beside the results) only on a wide screen
  // AND when there are parameters to put there.
  const twoColumn = showParams && !isMobile;

  // The case buttons. The selected one is filled and marked, so a
  // visitor can see which case they are looking at.
  const caseButtonStyle = (selected) => ({
    flex: '1 1 180px',
    minWidth: 0,
    textAlign: 'left',
    padding: '8px 10px',
    background: selected ? d.accent : 'none',
    color: selected ? d.accentText : d.text,
    border: `1px solid ${selected ? d.accent : d.border}`,
    borderRadius: t.radius.md,
    cursor: 'pointer',
    fontSize: t.fontSize.sm,
  });

  // The view switch. Same segmented-control shape as the chart's
  // time-axis toggle.
  const viewButtonStyle = {
    padding: '5px 12px',
    border: `1px solid ${d.border}`,
    background: 'none',
    cursor: 'pointer',
    fontSize: t.fontSize.xs,
    color: d.text,
    whiteSpace: 'nowrap',
  };
  const viewButtonActive = { background: d.accent, color: d.accentText, borderColor: d.accent };

  return (
    <div style={{ minHeight: '100dvh', background: d.bg, color: d.text, fontFamily: t.fontFamily }}>
      {/* Header */}
      <header style={{ borderBottom: `1px solid ${d.border}`, background: d.surfaceAlt, padding: `${t.space.lg} clamp(16px, 4vw, 48px)` }}>
        <div style={{ maxWidth: 1200, margin: '0 auto' }}>
          <h1 style={{ fontSize: t.fontSize.lg, fontWeight: t.fontWeight.semibold, margin: '0 0 4px' }}>{title}</h1>
          {description && <ClampedDescription text={description} isMobile={isMobile} />}
          {evidenceLine && (
            <p style={{ margin: '0 0 8px', fontSize: t.fontSize.xs, color: d.textMuted }}>{evidenceLine}</p>
          )}
          {notes && <AboutThisModel notes={notes} />}
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: t.space.sm }}>
            <p style={{ margin: 0, fontSize: t.fontSize.xs, color: d.textMuted }}>
              {`Prepared with Loop`}
            </p>
            {offerDownloads && modelJson && (
              <DocumentMenu
                label="Model documentation"
                title="Every variable — what it is, its units and its equation. Open it as a web page, save it as a PDF, or download it."
                documentTitle={`${title} — Model Documentation`}
                fileStem={`${safeFileStem(title)}-documentation`}
                buildHtml={() => modelDocumentationHtml(buildDocumentation())}
                buildMarkdown={() => modelDocumentationMarkdown(buildDocumentation())}
              />
            )}
          </div>
        </div>
      </header>

      {/* The two columns — the parameters beside the results on a wide
          screen, STACKED on a phone. A 240px sidebar beside the charts
          on a 375px screen leaves the charts about 80px wide, which is
          not a layout, it is a squeeze.

          Three blocks, and the ORDER is the point: the case first (a
          case is a set of parameter values, so you cannot make sense of
          the parameters until you know which case you are in), then the
          parameters, then the results. The case block spans the full
          width; the parameters sit beside the results on a wide screen
          and above them on a phone. */}
      <div style={{
        maxWidth: 1200, margin: '0 auto', padding: `${t.space.lg} clamp(16px, 4vw, 48px)`,
        display: 'grid',
        gridTemplateColumns: twoColumn ? 'minmax(240px, 320px) 1fr' : '1fr',
        gap: isMobile ? t.space.md : t.space.xl,
        alignItems: 'start',
      }}>
        {/* 1. The case — full width, above everything. */}
        <div style={{ gridColumn: '1 / -1', gridRow: 1 }}>
          {activeView === 'compare' ? (
            <>
              <h2 style={{ fontSize: t.fontSize.sm, fontWeight: t.fontWeight.bold, margin: '0 0 2px' }}>The cases</h2>
              <p style={{ fontSize: t.fontSize.xs, color: d.textMuted, margin: '0 0 8px' }}>
                The author&rsquo;s own scenarios. Each is a different set of parameter
                values &mdash; the assumptions the case is built on.
              </p>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: t.space.sm }}>
                {cases.map(c => (
                  <div key={c.id} style={{ flex: '1 1 200px', minWidth: 0, background: d.surface, border: `1px solid ${d.border}`, borderRadius: t.radius.md, padding: '8px 10px' }}>
                    <div style={{ fontSize: t.fontSize.sm, fontWeight: t.fontWeight.semibold, color: d.text }}>{c.name}</div>
                    {c.description && <div style={{ fontSize: '11px', color: d.textMuted, lineHeight: 1.4 }}>{c.description}</div>}
                  </div>
                ))}
              </div>
            </>
          ) : (
            cases.length > 0 && (
              <div style={{ background: d.surface, border: `1px solid ${d.border}`, borderRadius: t.radius.md, padding: t.space.md }}>
                <h2 style={{ fontSize: t.fontSize.sm, fontWeight: t.fontWeight.bold, margin: '0 0 2px' }}>The case</h2>
                <p style={{ fontSize: t.fontSize.xs, color: d.textMuted, margin: '0 0 8px' }}>
                  A case is a set of parameter values. Pick one and the sliders take
                  its values &mdash; the ones it changes are marked.
                </p>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: t.space.sm }}>
                  <button
                    onClick={() => handleSelectCase(null)}
                    aria-pressed={selectedCaseId === null}
                    style={caseButtonStyle(selectedCaseId === null)}
                  >
                    <span style={{ fontWeight: t.fontWeight.semibold }}>Baseline</span>
                    <span style={{ display: 'block', fontSize: '11px', color: d.textMuted }}>The model as published</span>
                  </button>
                  {cases.map(c => (
                    <button
                      key={c.id}
                      onClick={() => handleSelectCase(c.id)}
                      aria-pressed={selectedCaseId === c.id}
                      style={caseButtonStyle(selectedCaseId === c.id)}
                    >
                      <span style={{ fontWeight: t.fontWeight.semibold }}>{c.name}</span>
                      {c.description && (
                        <span style={{ display: 'block', fontSize: '11px', color: d.textMuted, textAlign: 'left' }}>{c.description}</span>
                      )}
                    </button>
                  ))}
                </div>
                <div style={{ marginTop: t.space.sm, display: 'flex', alignItems: 'center', gap: t.space.sm, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    onClick={copyViewLink}
                    style={{ padding: '4px 10px', minHeight: '32px', background: 'transparent', color: d.accent, border: `1px solid ${d.accent}`, borderRadius: t.radius.md, cursor: 'pointer', fontSize: t.fontSize.xs, fontWeight: t.fontWeight.semibold }}
                  >
                    {linkCopied ? 'Link copied' : 'Copy link to this view'}
                  </button>
                  <span style={{ fontSize: '11px', color: d.textMuted }}>The link opens on the case and the slider values you have set.</span>
                </div>
                {selectedCase && caseChanges.length > 0 && (
                  <p style={{ margin: '8px 0 0', fontSize: '11px', color: d.textMuted, lineHeight: 1.5 }}>
                    {`This case sets: ${caseChanges.map(c => `${c.name} = ${c.value}`).join(', ')}.`}
                  </p>
                )}
              </div>
            )
          )}
        </div>
        {/* Parameters — ABOVE the results, on every screen. The controls
            come before the output they produce: that is the order the
            desktop layout has always read in (sliders on the left, chart
            on the right), and it is the order a reader expects. It also
            matters concretely here: this model has TWENTY charts, so
            parameters placed below them would be buried under the output
            they are meant to explain.

            On a phone the panel is collapsed by default and, when
            opened, is capped at 45vh with its own scroll — so the
            controls are never more than half a screen from the charts,
            whatever their number. */}
        {showParams && (
          <aside style={{ background: d.surface, border: `1px solid ${d.border}`, borderRadius: t.radius.md, padding: t.space.md, gridColumn: twoColumn ? 1 : '1 / -1', gridRow: 2 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: t.space.sm, marginBottom: t.space.xs }}>
              <h2 style={{ fontSize: t.fontSize.sm, fontWeight: t.fontWeight.bold, margin: 0 }}>
                {`Parameters (${paramCount})`}
              </h2>
              {isMobile && (
                <button
                  onClick={() => setParamsOpen(o => !o)}
                  aria-expanded={paramsOpen}
                  style={{ background: 'none', border: `1px solid ${d.border}`, borderRadius: t.radius.sm, padding: '4px 10px', color: d.text, cursor: 'pointer', fontSize: t.fontSize.xs }}
                >
                  {paramsOpen ? 'Hide' : 'Show'}
                </button>
              )}
            </div>
            {(!isMobile || paramsOpen) && (
              <div style={isMobile ? { maxHeight: '45vh', overflowY: 'auto' } : undefined}>
                <LiveParameterSliders
                  model={displayModel}
                  onRunWithOverrides={handleRunWithOverrides}
                  includeIds={exposedParamIds}
                  intro="Move a slider — the model re-runs and the results below update."
                  resetKey={selectedCaseId ?? BASELINE_KEY}
                  resetTo={startValues && Object.keys(startValues).length > 0 ? { ...(caseRowOverrides || {}), ...startValues } : caseRowOverrides}
                  highlightIds={caseParamIds}
                  groupOf={leverGroups}
                  valueText={sliderValueText}
                />
              </div>
            )}
          </aside>
        )}

        {/* Results */}
        <main style={{ minWidth: 0, gridColumn: twoColumn ? 2 : '1 / -1', gridRow: twoColumn ? 2 : (showParams ? 3 : 2) }}>
          {/* The three views. The cases are the deliverable — a client wants
              the cases the consultant ran for them — so the comparison is
              what a visitor sees first. "Try it" is the interactive model;
              "Data table" is the same run read as a statement. */}
          {(!cannotRun || hasCases) && (
            <div role="group" aria-label="View" style={{ display: 'inline-flex', gap: '2px', marginBottom: t.space.md }}>
              {hasCases && (
                <button
                  type="button"
                  onClick={() => setView('compare')}
                  aria-pressed={activeView === 'compare'}
                  style={{ ...viewButtonStyle, borderRadius: t.radius.md, ...(activeView === 'compare' ? viewButtonActive : {}) }}
                >Compare the cases</button>
              )}
              {!cannotRun && (
                <button
                  type="button"
                  onClick={() => setView('try')}
                  aria-pressed={activeView === 'try'}
                  style={{ ...viewButtonStyle, borderRadius: t.radius.md, ...(activeView === 'try' ? viewButtonActive : {}) }}
                >Try it</button>
              )}
            </div>
          )}

          {activeView === 'compare' ? (
            <>
              <h2 style={{ fontSize: t.fontSize.sm, fontWeight: t.fontWeight.bold, margin: '0 0 2px' }}>How the cases compare</h2>
              <p style={{ fontSize: t.fontSize.xs, color: d.textMuted, margin: '0 0 8px' }}>
                One chart per measure, with a line for each case. The key above the
                charts names the lines.
              </p>

              {/* The same guard as the interactive view: a model that
                  cannot run is never run, so the visitor never sees the
                  engine's own message. The comparison is the DEFAULT
                  view when there are cases, so this is the guard most
                  visitors would meet. */}
              {cannotRun ? (
                <CannotRunNotice modelName={payload?.model?.name} />
              ) : (
                awaitingStored ? (
                  <p role="status" style={{ color: d.textMuted, fontSize: t.fontSize.sm }}>Loading the results…</p>
                ) : (
                <PublishedCaseComparison
                  model={modelJson}
                  cases={cases}
                  exposedOutputIds={exposedOutputIds}
                  headlineOutputIds={payload?.headlineOutputs}
                  config={config}
                  onBaselineResult={setComparisonBaseline}
                  onResults={setCaseResults}
                  initialResults={stored.status === 'stored' ? stored.runs : caseResults}
                  download={offerDownloads ? { title, description, sourceUrl: simulatorUrl(modelId) } : null}
                  segment={chosenSegment}
                  segmentChoices={segmentChoices}
                  onSegmentChange={setSegmentChoice}
                />
                )
              )}
            </>
          ) : (
            <>
          {/* A model that cannot run. The engine's own message is
              "Model has validation errors. Call validate() first." plus
              the error list — developer-speak, and nobody visiting a
              client link should see it. */}
          {cannotRun ? (
            <CannotRunNotice modelName={payload?.model?.name} />
          ) : (
            <>
              {sim.error && (
                <p role="alert" style={{ color: d.danger, fontSize: t.fontSize.sm, margin: '0 0 12px' }}>
                  {`The model could not be run: ${sim.error}`}
                </p>
              )}

              {sim.status === 'running' && (
                <p role="status" style={{ color: d.textMuted, fontSize: t.fontSize.sm, margin: '0 0 12px' }}>
                  {rerunning ? 'Updating the results…' : 'Running the model…'}
                </p>
              )}

              {goals.length > 0 && (
                <div style={{ background: d.surface, border: `1px solid ${d.border}`, borderRadius: t.radius.md, padding: t.space.md, marginBottom: t.space.lg }}>
                  <h2 style={{ fontSize: t.fontSize.sm, fontWeight: t.fontWeight.bold, margin: '0 0 8px' }}>Goals</h2>
                  {goals.map(g => (
                    <div key={g.id || g.label} style={{ display: 'flex', alignItems: 'baseline', gap: 8, fontSize: t.fontSize.xs, marginBottom: 4 }}>
                      {/* evaluateGoals returns `pass` and `evaluated` —
                          `evaluated: false` means the goal could not be
                          checked at all (a subscripted variable, say),
                          which is not the same as having failed. */}
                      <span style={{ fontWeight: g.evaluated ? t.fontWeight.semibold : t.fontWeight.normal, color: !g.evaluated ? d.textMuted : g.pass ? d.success : d.danger }}>
                        {!g.evaluated ? '—' : g.pass ? '✓' : '✗'}
                      </span>
                      <span style={{ color: d.text }}>{g.label}</span>
                      {typeof g.actual === 'number' && Number.isFinite(g.actual) && (
                        <span style={{ color: d.textMuted }}>{`(${formatGoalValue(g.actual, findVariable(modelJson, g.variableId)?.variable?.units)})`}</span>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {result && <RunRobustNotice model={modelJson} result={result} />}

              {result && visibleSeries.length > 0 ? (
                <>
                  <h2 style={{ fontSize: t.fontSize.sm, fontWeight: t.fontWeight.bold, margin: '0 0 2px' }}>The results</h2>
                  <p style={{ fontSize: t.fontSize.xs, color: d.textMuted, margin: '0 0 8px' }}>
                    {selectedCase
                      ? `The model under “${selectedCase.name}”.`
                      : 'The model as published.'}
                  </p>
                  {segmentChoices.length > 0 && (
                    <SegmentPicker choices={segmentChoices} value={chosenSegment} onChange={setSegmentChoice} />
                  )}
                  <div style={{ opacity: rerunning ? 0.5 : 1, transition: 'opacity 150ms' }} aria-busy={rerunning}>
                  {outputGroups ? chartLimit.groups.map(g => (
                    <ResultsSubGroup key={g.subModel?.id ?? 'ungrouped'} subModel={g.subModel} count={g.items.length}>
                      <ResultsPerVariableGrid
                        model={modelJson}
                        seriesList={g.items}
                        chartData={visibleChartData}
                        comparisonRuns={baselineRuns}
                        eventBands={eventBands}
                        hiddenKeys={new Set()}
                        emptyMessage={VISITOR_EMPTY}
                      />
                    </ResultsSubGroup>
                  )) : (
                    <ResultsPerVariableGrid
                      model={modelJson}
                      seriesList={chartLimit.groups[0]?.items ?? []}
                      chartData={visibleChartData}
                      comparisonRuns={baselineRuns}
                      eventBands={eventBands}
                      hiddenKeys={new Set()}
                      emptyMessage={VISITOR_EMPTY}
                    />
                  )}
                  </div>
                  <ShowAllCharts hidden={chartLimit.hidden} onShow={() => setAllCharts(true)} />
                </>
              ) : sim.status === 'complete' ? (
                <p style={{ color: d.textMuted, fontSize: t.fontSize.sm }}>
                  This model has no outputs to show.
                </p>
              ) : null}
            </>
          )}
            </>
          )}

          {/* The data behind the charts, as a statement. A way of reading
              the results, not an action, so it sits below them. Its CSV is
              the download, and it follows the offer-downloads setting. The
              result is the baseline in Compare and the live run in Try. */}
          {!cannotRun && result && (
            <section aria-labelledby="see-the-data" style={{ marginTop: t.space.xl }}>
              <h2 id="see-the-data" style={{ fontSize: t.fontSize.sm, fontWeight: t.fontWeight.bold, margin: '0 0 2px' }}>See the data</h2>
              <p style={{ fontSize: t.fontSize.xs, color: d.textMuted, margin: '0 0 8px' }}>
                The published lines by period. Each line says whether it is summed over the period,
                read at period end, or averaged.
              </p>
              <StatementPanel
                model={modelJson}
                result={result}
                showScope={false}
                exposedIds={exposedOutputList}
                allowDownload={!!offerDownloads}
                comparisons={caseComparisons}
                element={chosenSegment === ALL_SEGMENTS ? undefined : (chosenSegment ?? undefined)}
                aggregate={chosenSegment === ALL_SEGMENTS}
                filterNote={chosenSegment === ALL_SEGMENTS
                  ? 'All segments combined: levels and rates are summed; per-unit and ratio lines are averaged.'
                  : chosenSegment
                    ? `Showing ${segmentChoices.find(c => c.value === chosenSegment)?.label ?? chosenSegment}. Change the segment above.`
                    : null}
              />
            </section>
          )}

          {/* The way out: the app's normal, signed-in flow. Offered only
              when a visitor could actually open the model there — a
              published simulator does not make the model itself public,
              and a private one would open to "Failed to load model".
              `is_public` is unknown (undefined) until migration 013 is
              applied; the link is kept then, as before. */}
          {payload?.model?.is_public !== false && (
            <div style={{ marginTop: t.space.xl, paddingTop: t.space.md, borderTop: `1px solid ${d.border}`, display: 'flex', flexWrap: 'wrap', gap: t.space.md, alignItems: 'center' }}>
              <a
                href={`/project/${modelId}`}
                style={{ fontSize: t.fontSize.sm, color: d.accent, textDecoration: 'none' }}
              >Open in Loop</a>
              <span style={{ fontSize: t.fontSize.xs, color: d.textMuted }}>
                Want your own copy? Open it in Loop and use “Make a copy”.
              </span>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
