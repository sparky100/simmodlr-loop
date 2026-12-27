import { useState, useEffect, useMemo, useRef } from 'react';
import { useBatchSimulation } from './useBatchSimulation.js';
import { buildComparisonRuns } from './comparisonRuns.js';
import { applyOverrides, listOverridableVariables } from '../../engine/applyOverrides.js';
import { getScenarios, createScenario, updateScenario, deleteScenario, createRun } from '../../db/models.js';
import { ENGINE_VERSION } from '../../engine/engineVersion.js';
import t from '../shared/tokens.js';
import { useTheme } from '../shared/ThemeContext.jsx';
import ResultsCanvas from './ResultsCanvas.jsx';
import { IconPencil, IconCheck, IconAlertTriangle } from '../shared/Icon.jsx';
import { MAX_COMPARISON_RUNS } from './RunComparisonPicker.jsx';
import { NODE_LABELS } from '../../shared/nodeLabels.js';
import { expandSeries, buildChartData, computeDefaultHiddenKeys, isBooleanConstant } from './resultsSeries.js';
import { useTimeAxisMode } from '../shared/charts/useTimeAxisMode.js';
import CommentsSection from '../shared/CommentsSection.jsx';
import { useComments } from '../shared/CommentsContext.jsx';
import { createProposal, withdrawProposal } from '../../db/proposals.js';
import ProposalReview from './ProposalReview.jsx';
import { isProposal, isStaleProposal, proposalSummary, PROPOSAL_STATUS_LABELS } from '../../engine/proposals.js';

const BASELINE_LABEL = 'Baseline';
// Scenarios are listed a page at a time inside a bounded scroll area. Without
// this a long list pushed "Run & Save Comparison" off the bottom of the panel.
const SCENARIO_PAGE = 10;
// Per variable first, matching the Run tab / Run History's own default —
// Scenarios never offered Diagram (a scenario has no single "the" model
// snapshot the way a saved run does — each variant has its own).
// The Data table is offered here as on the Run tab and the published
// simulator: each scenario carries its own model and result, so the table's
// run picker can show any scenario, or its difference from the baseline.
const VIEW_OPTIONS = ['Per variable', 'Overlay', 'Table', 'Statement'];
const VIEW_LABELS = { Table: 'Raw data', Statement: 'Data table' };

// listOverridableVariables() returns lowercase semantic kinds ('constant' /
// 'stock-initial') — format them for display here rather than in the engine.
function overrideKindLabel(kind) {
  return kind === 'stock-initial' ? `${NODE_LABELS.stock.singular} (initial)` : NODE_LABELS.constant.singular;
}

// Overrides that reference a variable no longer present in the current model
// (e.g. deleted since the scenario was saved) — surfaced so the UI can warn.
export function staleOverrideIds(scenario, overridables) {
  const ids = new Set(overridables.map(v => v.id));
  return Object.keys(scenario.overrides || {}).filter(id => !ids.has(id));
}

export function buildScenarioRuns(model, baseConfig, scenarios) {
  const runs = [{ label: BASELINE_LABEL, modelJson: model, config: baseConfig }];
  for (const s of scenarios) {
    runs.push({ label: s.name, modelJson: applyOverrides(model, s.overrides || {}).model, config: baseConfig });
  }
  return runs;
}

// A: multi-variable comparison — replaces the old single-`outputId` overlay
// chart. `buildComparisonRuns` lives in comparisonRuns.js: the published
// simulator's case comparison needs the same entries, and the public page
// should not pull this whole panel into its bundle to reach one function.
// It takes the same arguments this panel has always passed it —
// `results` is useBatchSimulation's own [{label, result, error}],
// order-preserving 1:1 with buildScenarioRuns' runs array (results[0] is
// always Baseline). `ranScenarios` is a snapshot of {id, name} for the
// scenarios actually part of THIS run, captured at handleRunComparison
// time — the live `scenarios`/`selected` state can keep changing while a
// run is in flight or after it completes, so results[i+1] must be paired
// against what was true when the run started, not the current selection.
// `series` rides along too (same `seriesList` every entry, and the
// baseline, are built from — every variant shares the base model's
// structure, only override VALUES differ) so this is a drop-in
// ResultsCanvas `comparisons` entry, Overlay view included.
//
// `runsMeta` (optional): the exact per-variant array `buildScenarioRuns`
// produced and `handleRunComparison` cached (`lastRunsRef.current` —
// `[{label, modelJson, config}]`, index-aligned with `results`/`ranAt`+1)
// — attaches `result`/`model`/`config`/`seed` to each entry, which
// ResultsTable.jsx's JSON/Markdown export needs (it filters its own
// `comparisons` down to ones carrying a `.result`; without these fields
// every scenario variant silently dropped out of the export, leaving only
// Baseline — user report: "this should have both runs in the JSON
// files"). Defaults to `[]` so an omitted/absent runsMeta just degrades to
// today's id/label/series/chartData-only entries, same as before this fix.
export { buildComparisonRuns };

const labelStyle = { display: 'block', fontSize: t.fontSize.sm, fontWeight: t.fontWeight.medium, marginBottom: t.space.xs };

// Drives both creating a new scenario and editing an existing one —
// `initialValues` (optional): { name, overrides, description } pre-fills
// the form and switches the submit button's label; `onSubmit(name,
// overrides, description)` either way.
function ScenarioForm({ model, initialValues, onSubmit, onCancel, proposal = false }) {
  const { C: d } = useTheme();
  const selectStyle = { width: '100%', padding: '7px 10px', border: `1px solid ${d.border}`, borderRadius: t.radius.md, fontSize: t.fontSize.base, background: d.inputBg, color: d.text, boxSizing: 'border-box' };
  const btnStyle = { padding: '4px 10px', border: `1px solid ${d.border}`, borderRadius: t.radius.md, background: 'none', cursor: 'pointer', fontSize: t.fontSize.xs, color: d.text };
  const overridables = listOverridableVariables(model);
  const initOverrides = initialValues?.overrides || {};
  const [name, setName] = useState(initialValues?.name || '');
  const [description, setDescription] = useState(initialValues?.description || '');
  const [needsReason, setNeedsReason] = useState(false);
  const [nameError, setNameError] = useState('');
  const [checked, setChecked] = useState(() => Object.fromEntries(Object.keys(initOverrides).map(id => [id, true])));
  const [values, setValues] = useState(() => ({ ...initOverrides }));
  // A display-only filter over which rows are shown — never touches
  // `checked`/`values` (a hidden-by-filter row keeps whatever
  // included/value state it already has), same convention as
  // SeriesSelectList.jsx's own filter.
  const [filter, setFilter] = useState('');
  const filteredOverridables = filter
    ? overridables.filter(v => v.name.toLowerCase().includes(filter.toLowerCase()))
    : overridables;

  function toggle(id, base) {
    setChecked(c => ({ ...c, [id]: !c[id] }));
    if (values[id] === undefined) setValues(v => ({ ...v, [id]: base }));
  }

  function submit() {
    const overrides = {};
    for (const id of Object.keys(checked)) {
      if (checked[id] && values[id] !== undefined && values[id] !== '') overrides[id] = Number(values[id]);
    }
    if (!name.trim() || Object.keys(overrides).length === 0) return;
    // Comparisons label the unchanged model "Baseline"; a scenario with that
    // name would be confused with it (matched by label).
    if (name.trim().toLowerCase() === BASELINE_LABEL.toLowerCase()) { setNameError(`"${BASELINE_LABEL}" is the unchanged model in comparisons. Choose another name.`); return; }
    // A proposal without a reason is a bare diff; the reason is what the
    // owner reads first.
    if (proposal && !description.trim()) { setNeedsReason(true); return; }
    onSubmit(name.trim(), overrides, description.trim());
  }

  return (
    <div style={{ border: `1px solid ${d.border}`, borderRadius: t.radius.md, padding: t.space.md, marginBottom: t.space.lg }}>
      <span style={{ ...labelStyle, color: d.textMuted }}>Scenario name</span>
      <input type="text" value={name} onChange={e => { setName(e.target.value); if (nameError) setNameError(''); }} placeholder="e.g. Aggressive expansion" style={{ ...selectStyle, marginBottom: nameError ? t.space.xs : t.space.md }} />
      {nameError && <p role="alert" style={{ color: d.danger, fontSize: t.fontSize.xs, margin: `0 0 ${t.space.md}` }}>{nameError}</p>}
      <span style={{ ...labelStyle, color: d.textMuted }}>{proposal ? 'Why do you propose this? (required)' : 'Description (optional)'}</span>
      <textarea
        value={description} onChange={e => { setDescription(e.target.value); setNeedsReason(false); }} rows={proposal ? 3 : 2}
        placeholder={proposal ? 'e.g. ICE asks 20% in stress, and 15% looks low next to that' : 'What does this scenario represent, and why?'}
        aria-label={proposal ? 'Reason for the proposal' : 'Description'}
        style={{ ...selectStyle, resize: 'vertical', fontFamily: t.fontFamily, marginBottom: needsReason ? t.space.xs : t.space.md }}
      />
      {needsReason && <div role="alert" style={{ fontSize: t.fontSize.xs, color: d.danger, marginBottom: t.space.md }}>Say why you are proposing this change.</div>}
      <span style={{ ...labelStyle, color: d.textMuted }}>Parameter overrides</span>
      <div style={{ marginBottom: t.space.md }}>
        {/* Filter — shown only once the list is long enough to need one,
            same threshold SeriesSelectList.jsx already uses. */}
        {overridables.length > 6 && (
          <input
            type="text" value={filter} placeholder="Filter parameters…" onChange={e => setFilter(e.target.value)}
            style={{ ...selectStyle, marginBottom: t.space.sm }}
          />
        )}
        {filteredOverridables.length === 0 && (
          <p style={{ fontSize: t.fontSize.sm, color: d.textMuted, margin: '6px 0' }}>No parameters match "{filter}".</p>
        )}
        {filteredOverridables.map(v => {
          const isBool = isBooleanConstant(v, model);
          const boolVal = values[v.id] ?? v.value;
          return (
            <div key={v.id} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: t.space.sm, padding: '6px 0' }}>
              <input type="checkbox" checked={!!checked[v.id]} onChange={() => toggle(v.id, v.value)} />
              {/* v.description (when present) rides straight through
                  listOverridableVariables now — same field FormsEditor's
                  "Description (optional)" textarea writes, just surfaced
                  here as a hover tooltip on the existing label rather than a
                  new UI element, matching this list's dense checklist chrome. */}
              <span title={v.description} style={{ fontSize: t.fontSize.sm, flex: '1 1 140px', minWidth: 0, color: d.text }}>{`${v.name} (${overrideKindLabel(v.kind)})`}</span>
              {isBool ? (
                // Same checkbox + ON/OFF label as LiveParameterSliders.jsx's
                // boolean row — an override VALUE this is boolean is edited
                // as a toggle everywhere it appears, not a raw 1/0 (user
                // report: "should be edited as checkboxes rather than 1 and
                // 0, as in the slider").
                <label style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0, cursor: checked[v.id] ? 'pointer' : 'default' }}>
                  <input
                    type="checkbox" disabled={!checked[v.id]} checked={!!boolVal}
                    aria-label={v.name}
                    onChange={e => setValues(val => ({ ...val, [v.id]: e.target.checked ? 1 : 0 }))}
                  />
                  <span style={{ minWidth: '30px', fontSize: t.fontSize.xs, color: boolVal ? d.success : d.textMuted, fontWeight: t.fontWeight.semibold }}>{boolVal ? 'ON' : 'OFF'}</span>
                </label>
              ) : (
                <input
                  type="number" step="any" disabled={!checked[v.id]}
                  value={boolVal}
                  onChange={e => setValues(val => ({ ...val, [v.id]: e.target.value }))}
                  style={{ width: '110px', flexShrink: 0, boxSizing: 'border-box', padding: '7px 8px', minHeight: '34px', border: `1px solid ${d.border}`, borderRadius: t.radius.sm, fontSize: t.fontSize.sm, background: d.inputBg, color: d.text }}
                />
              )}
            </div>
          );
        })}
      </div>
      <div style={{ display: 'flex', gap: t.space.sm }}>
        <button onClick={submit} style={{ ...btnStyle, background: d.accent, color: d.accentText, border: 'none' }}>{proposal ? (initialValues?.id ? 'Save proposal' : 'Submit proposal') : initialValues?.id ? 'Save Changes' : 'Save Scenario'}</button>
        <button onClick={onCancel} style={btnStyle}>Cancel</button>
      </div>
    </div>
  );
}

export default function ScenarioPanel({ model, modelId, userId, onResults, onOpenRunHistory, viewOnly = false, initialScenario = null, onScenarioApplied, onAdoptProposal }) {
  const { C: d } = useTheme();
  const rowStyle = { display: 'flex', alignItems: 'center', gap: t.space.sm, padding: '8px 0', borderBottom: `1px solid ${d.border}` };
  const btnStyle = { padding: '4px 10px', border: `1px solid ${d.border}`, borderRadius: t.radius.md, background: 'none', cursor: 'pointer', fontSize: t.fontSize.xs, color: d.text };
  const iconBtnStyle = { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: '26px', height: '26px', padding: 0, border: `1px solid ${d.border}`, borderRadius: t.radius.md, background: 'none', cursor: 'pointer', color: d.textMuted, flexShrink: 0 };

  const [scenarios, setScenarios] = useState([]);
  const experimentScenarios = useMemo(() => scenarios.filter(s => !isProposal(s)), [scenarios]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState({});
  // A display-only filter over the scenario list. It never changes what is
  // selected or what a comparison runs; it is how to find one among many.
  const [scenarioFilter, setScenarioFilter] = useState('');
  const [visibleScenarios, setVisibleScenarios] = useState(SCENARIO_PAGE);
  const filteredScenarios = useMemo(() => {
    const q = scenarioFilter.trim().toLowerCase();
    if (!q) return scenarios;
    return scenarios.filter(s => [s.name, s.description].some(text => String(text || '').toLowerCase().includes(q)));
  }, [scenarios, scenarioFilter]);
  useEffect(() => { setVisibleScenarios(SCENARIO_PAGE); }, [scenarioFilter, modelId]);
  const shownScenarios = filteredScenarios.slice(0, visibleScenarios);
  const [showForm, setShowForm] = useState(false);
  const [editingScenario, setEditingScenario] = useState(null); // the scenario row being edited, or null
  // ADR-046: the form is saving a proposal (a scenario for the owner to
  // decide), not a private scenario. Offered to everyone but the owner.
  const comments = useComments();
  const role = comments?.role ?? null;
  const canPropose = !!role && role !== 'owner';
  const [proposalMode, setProposalMode] = useState(false);
  const [reviewingId, setReviewingId] = useState(null); // the proposal the owner has open for review
  const reviewing = scenarios.find(x => x.id === reviewingId) || null;
  const [proposalError, setProposalError] = useState(null);
  // A: snapshot of {id, name} for the scenarios actually included in the
  // LAST run — see buildComparisonRuns' own comment for why this can't just
  // be derived from the live `selected` state.
  const [ranScenarios, setRanScenarios] = useState([]);
  // The exact per-variant runs (with each variant's own modelJson) passed
  // to useBatchSimulation's run() — captured so the "save every variant as
  // a real run" step below persists the SAME snapshot that was actually
  // simulated, without recomputing applyOverrides a second time.
  const lastRunsRef = useRef([]);
  const [runSaved, setRunSaved] = useState(null); // null | 'saved' | 'error'
  const { run, status, results, progress, error } = useBatchSimulation();

  const [view, setView] = useState('Per variable');
  const [hiddenKeys, setHiddenKeys] = useState(new Set());

  // Axis toggle for the comparison chart — dates only when the model's Start
  // Date + Time unit can actually produce them.
  const { dateMode, canToggle: canToggleTimeAxis, setShowDates: setTimeAxisDates } = useTimeAxisMode(model.experimentDefaults);

  const overridables = listOverridableVariables(model);
  const selectedCount = Object.values(selected).filter(Boolean).length;

  function reload() {
    setLoading(true);
    getScenarios(modelId).then(({ data }) => { setScenarios(data || []); setLoading(false); });
  }

  useEffect(reload, [modelId]);

  // 5B: an AI-proposed scenario experiment seeds the New Scenario form and
  // opens it (the user still reviews and clicks Save Scenario — the AI
  // proposes, the modeller decides). Keyed on the proposal's identity so
  // re-applying the same one doesn't re-open the form.
  const initialScenarioRef = useRef(null);
  useEffect(() => {
    if (!initialScenario || initialScenario === initialScenarioRef.current) return;
    initialScenarioRef.current = initialScenario;
    setEditingScenario(null);
    setProposalMode(!!initialScenario.proposal);
    setShowForm(true);
    onScenarioApplied?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialScenario]);

  const seedScenario = initialScenario && initialScenario === initialScenarioRef.current
    ? { name: initialScenario.name, overrides: initialScenario.overridesById, description: initialScenario.description }
    : null;

  async function handleCreate(name, overrides, description) {
    if (proposalMode) {
      const { error: err } = await createProposal(modelId, userId, { name, overrides, reason: description, baseRowVersion: comments?.rowVersion });
      if (err) { setProposalError(err.message || 'Could not send the proposal.'); return; }
      setProposalError(null);
      setProposalMode(false);
    } else {
      const { error: err } = (await createScenario(modelId, userId, name, overrides, description)) || {};
      if (err) { setProposalError(err.message || 'Could not save the scenario.'); return; }
      setProposalError(null);
    }
    setShowForm(false);
    reload();
  }

  async function handleWithdraw(id) {
    const { error: err } = await withdrawProposal(id);
    if (err) { setProposalError(err.message || 'Could not withdraw the proposal.'); return; }
    setProposalError(null);
    reload();
  }

  async function handleUpdate(name, overrides, description) {
    const { error: err } = (await updateScenario(editingScenario.id, { name, overrides, description })) || {};
    if (err) { setProposalError(err.message || 'Could not save the scenario.'); return; }
    setProposalError(null);
    setEditingScenario(null);
    reload();
  }

  async function handleDelete(id) {
    const { error: err } = (await deleteScenario(id)) || {};
    if (err) { setProposalError(err.message || 'Could not delete the scenario.'); return; }
    setProposalError(null);
    setSelected(s => { const n = { ...s }; delete n[id]; return n; });
    if (editingScenario?.id === id) setEditingScenario(null);
    reload();
  }

  function handleRunComparison(extraIds = []) {
    const chosen = scenarios.filter(s => selected[s.id] || extraIds.includes(s.id)).slice(0, MAX_COMPARISON_RUNS);
    const ed = model.experimentDefaults || {};
    const config = {
      stopTime: ed.stopTime || 100, dt: ed.dt || 0.25,
      integrationMethod: ed.integrationMethod || 'rk4',
      warmupPeriod: ed.warmupPeriod || 0, seed: ed.seed ?? 42,
      stochasticTerms: !!ed.stochasticTerms,
      // The model's stop rule applies to every case in the comparison.
      stopWhen: ed.stopWhen,
      // No outputVariables union needed — the engine records every
      // stock/flow/auxiliary unconditionally regardless of this field; only
      // UI-side default-hidden logic (computeDefaultHiddenKeys, below)
      // reads it, and this comparison now charts every variable anyway.
    };
    const runs = buildScenarioRuns(model, config, chosen);
    lastRunsRef.current = runs;
    setRanScenarios(chosen.map(s => ({ id: s.id, name: s.name, overrides: s.overrides || {}, description: s.description || '' })));
    run(runs);
  }

  // Persist every variant (baseline + each ran scenario) as a real sd_runs
  // row — a Scenario comparison used to be entirely ephemeral (re-simulated
  // live, never written to Run History), which is also why it only ever got
  // the bare Per-variable grid instead of the full results canvas: there was
  // no permanent run to build the richer views against. Fire-and-forget,
  // same pattern ExecutePanel.jsx's saveSliderRun/auto-save already
  // establish — a slow/failed save shouldn't block the on-screen comparison.
  function persistComparisonRuns(finishedResults, ranAt) {
    if (!userId || !modelId) return;
    const runsMeta = lastRunsRef.current;
    const ed = model.experimentDefaults || {};
    const writes = finishedResults.map((r, i) => {
      if (!r.result || !runsMeta[i]) return null;
      const cfg = runsMeta[i].config;
      const scenario = i === 0 ? null : ranAt[i - 1];
      return createRun({
        model_id: modelId, user_id: userId,
        model_snapshot: runsMeta[i].modelJson, engine_version: ENGINE_VERSION,
        prng_algorithm: 'mulberry32', base_seed: cfg.seed,
        experiment_config: {
          stopTime: cfg.stopTime, dt: cfg.dt,
          integrationMethod: cfg.integrationMethod,
          warmupPeriod: cfg.warmupPeriod,
          stochasticTerms: cfg.stochasticTerms,
          outputVariables: ed.outputVariables || [],
          timeUnit: ed.timeUnit, startDate: ed.startDate,
          // Lets HistoryPanel show a "Scenario" source badge, same
          // convention as saveSliderRun's 'slider' marker — and, for a
          // scenario-derived variant (not the baseline), names which saved
          // scenario produced it.
          sourceType: 'scenario',
          ...(scenario ? { scenarioId: scenario.id } : {}),
        },
        results: r.result, run_label: r.label, notes: '',
      });
    }).filter(Boolean);
    if (writes.length === 0) return;
    Promise.all(writes).then(outcomes => {
      const failed = outcomes.some(o => o?.error);
      if (failed) console.error('Failed to save one or more comparison runs:', outcomes.filter(o => o?.error).map(o => o.error));
      setRunSaved(failed ? 'error' : 'saved');
      setTimeout(() => setRunSaved(null), failed ? 6000 : 4000);
    });
  }

  useEffect(() => {
    if (status === 'complete' && results) {
      // Each variant carries what it changed from the baseline, so AI
      // Insights' comparison can say why two runs differ rather than guess.
      const byId = new Map(overridables.map(v => [v.id, v]));
      const changesFor = scenario => Object.entries(scenario?.overrides || {}).map(([id, value]) => ({
        name: byId.get(id)?.name || id, value, baseline: byId.get(id)?.value ?? null,
      }));
      onResults?.(results.map((r, i) => (r.result ? {
        run_label: r.label, results: r.result,
        changes: i === 0 ? [] : changesFor(ranScenarios[i - 1]),
        description: i === 0 ? '' : ranScenarios[i - 1]?.description || '',
      } : null)).filter(Boolean));
      persistComparisonRuns(results, ranScenarios);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  const baselineEntry = results?.find(r => r.label === BASELINE_LABEL);
  const seriesList = useMemo(() => expandSeries(baselineEntry?.result, model), [baselineEntry, model]);
  const comparisonRuns = useMemo(
    () => buildComparisonRuns(results, ranScenarios, seriesList, model.experimentDefaults, lastRunsRef.current),
    [results, ranScenarios, seriesList, model.experimentDefaults],
  );
  // Which parameters the cases in THIS comparison set, so the read-only
  // baseline Parameters list can say so. A case is a set of values; naming it
  // is what makes that visible without opening every case.
  const scenarioOverrideLabels = useMemo(() => {
    const namesById = new Map();
    for (const s of ranScenarios) {
      for (const id of Object.keys(s.overrides || {})) {
        const names = namesById.get(id) || [];
        names.push(s.name);
        namesById.set(id, names);
      }
    }
    const out = new Map();
    for (const [id, names] of namesById) {
      out.set(id, {
        label: names.length === 1 ? `Set by ${names[0]}` : `Set by ${names.length} cases`,
        title: `Set by ${names.join(', ')}`,
      });
    }
    return out.size > 0 ? out : null;
  }, [ranScenarios]);
  const failedResults = results ? results.filter(r => r.error) : [];
  const hasResults = status === 'complete' && !!baselineEntry?.result;

  // Reset the temporary legend-hide/view state to a fresh default whenever a
  // new comparison completes — same convention ExecutePanel/
  // ResultsSummaryPanel use for a just-arrived result.
  useEffect(() => {
    if (!baselineEntry?.result) return;
    setView('Per variable');
    setHiddenKeys(computeDefaultHiddenKeys(seriesList, model.experimentDefaults?.outputVariables));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [baselineEntry]);

  function toggleSeriesKey(key) {
    setHiddenKeys(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  }

  const runMeta = useMemo(() => {
    const ed = model.experimentDefaults || {};
    return {
      id: null, label: 'Baseline', runAt: null, seed: lastRunsRef.current[0]?.config?.seed ?? null,
      config: {
        integrationMethod: ed.integrationMethod, dt: ed.dt, stopTime: ed.stopTime, warmupPeriod: ed.warmupPeriod,
        stochasticTerms: ed.stochasticTerms, timeUnit: ed.timeUnit, startDate: ed.startDate,
      },
      model,
    };
  }, [model]);

  return (
    <div style={{ padding: t.page.gutter, display: 'flex', justifyContent: 'center' }}>
      <div style={{ width: '100%', maxWidth: '100%' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: t.space.sm, justifyContent: 'space-between', alignItems: 'center', marginBottom: t.space.xs }}>
          <h3 style={{ margin: 0, fontSize: t.fontSize.lg, color: d.text }}>Scenarios</h3>
          {!showForm && !editingScenario && (
            <div style={{ display: 'flex', gap: t.space.xs }}>
              {canPropose && (
                <button onClick={() => { setProposalMode(true); setShowForm(true); }} disabled={overridables.length === 0} title="Suggest different values to the model's owner, with your reason" style={{ ...btnStyle, background: d.accent, color: d.accentText, border: 'none' }}>Propose a change</button>
              )}
              <button onClick={() => { setProposalMode(false); setShowForm(true); }} disabled={overridables.length === 0 || viewOnly} title={viewOnly ? 'Make a copy of this model to save your own scenarios' : undefined} style={{ ...btnStyle, ...(canPropose ? {} : { background: d.accent, color: d.accentText, border: 'none' }), opacity: viewOnly ? 0.5 : 1 }}>+ New Scenario</button>
            </div>
          )}
        </div>
        {/* B1: always visible (not just the empty state below) — the
            "muddled, what does this give me over changing parameters"
            feedback persisted even after scenarios existed, so this needs
            to be here regardless of scenario count. */}
        <p style={{ fontSize: t.fontSize.xs, color: d.textMuted, margin: `0 0 ${t.space.md} 0` }}>
          A saved, named set of overrides you can re-run and compare side by side — unlike the Live Parameter Sliders (a quick, one-at-a-time preview) or editing the model directly (a permanent change).
        </p>

        {overridables.length === 0 && <p style={{ color: d.textMuted, fontSize: t.fontSize.sm }}>{`No ${NODE_LABELS.constant.plural.toLowerCase()} or ${NODE_LABELS.stock.plural.toLowerCase()} to override. Add a constant to the model first.`}</p>}

        {proposalError && <div role="alert" style={{ fontSize: t.fontSize.xs, color: d.danger, marginBottom: t.space.sm }}>{proposalError}</div>}
        {showForm && <ScenarioForm key={`${proposalMode ? 'proposal|' : ''}${seedScenario ? `${seedScenario.name}|${JSON.stringify(seedScenario.overrides)}` : 'new'}`} model={model} proposal={proposalMode} initialValues={seedScenario || undefined} onSubmit={handleCreate} onCancel={() => { setShowForm(false); setProposalMode(false); setProposalError(null); initialScenarioRef.current = null; }} />}
        {reviewing && isProposal(reviewing) && (
          <ProposalReview
            key={reviewing.id} model={model} proposal={reviewing} userId={userId} rowVersion={comments?.rowVersion}
            onAdopt={onAdoptProposal}
            onCompare={() => { setSelected(sel => ({ ...sel, [reviewing.id]: true })); handleRunComparison([reviewing.id]); }}
            onDecided={() => { setReviewingId(null); reload(); }}
            onClose={() => setReviewingId(null)}
          />
        )}
        {editingScenario && (
          <ScenarioForm
            model={model} initialValues={editingScenario} proposal={isProposal(editingScenario)}
            onSubmit={handleUpdate} onCancel={() => setEditingScenario(null)}
          />
        )}

        {/* Run & Save lives above the list and stays there while the list
            scrolls. It used to sit after the list, so a long scenario list
            pushed the only way to run a comparison off the bottom. */}
        {scenarios.length > 0 && (
          <div style={{
            position: 'sticky', top: 0, zIndex: 6, background: d.bg,
            paddingTop: t.space.sm, paddingBottom: t.space.sm,
            borderBottom: `1px solid ${d.border}`, marginBottom: t.space.md,
            display: 'flex', gap: t.space.md, alignItems: 'center', flexWrap: 'wrap',
          }}>
            <button
              onClick={() => handleRunComparison()} disabled={status === 'running'}
              style={{
                padding: '9px 20px', background: d.accent, color: d.accentText, border: 'none', borderRadius: t.radius.md,
                cursor: 'pointer', fontWeight: t.fontWeight.semibold, fontSize: t.fontSize.base,
                opacity: status === 'running' ? 0.6 : 1,
              }}
            >{status === 'running' ? `Running ${progress.done}/${progress.total}…` : '▶ Run & Save Comparison'}</button>
            {runSaved === 'saved' && <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: t.fontSize.xs, color: d.success, fontWeight: t.fontWeight.medium }}><IconCheck size={12} />Saved to Run History</span>}
            {runSaved === 'error' && <span title="The comparison finished but couldn't be written to Run History — check your connection and try again." style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: t.fontSize.xs, color: d.danger, fontWeight: t.fontWeight.medium }}><IconAlertTriangle size={12} />Couldn't save to Run History</span>}
          </div>
        )}

        {loading ? (
          <p style={{ color: d.textMuted, fontSize: t.fontSize.sm }}>Loading scenarios…</p>
        ) : scenarios.length === 0 ? (
          <p style={{ color: d.textMuted, fontSize: t.fontSize.sm }}>No scenarios yet. Create one to compare against the baseline.</p>
        ) : (
          <div style={{ marginBottom: t.space.sm }}>
            {scenarios.length > 6 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: t.space.xs, marginBottom: t.space.sm }}>
                <input
                  type="search"
                  value={scenarioFilter}
                  onChange={e => setScenarioFilter(e.target.value)}
                  placeholder="Filter scenarios by name or description…"
                  aria-label="Filter scenarios by name or description"
                  style={{
                    flex: '1 1 200px', minWidth: 150, background: 'transparent',
                    border: `1px solid ${d.border}`, borderRadius: 4, color: d.text,
                    fontSize: '11px', padding: '5px 8px', fontFamily: 'inherit',
                  }}
                />
                <span style={{ fontSize: '11px', color: d.textMuted, whiteSpace: 'nowrap' }} aria-live="polite">
                  {filteredScenarios.length} of {scenarios.length}
                </span>
                {scenarioFilter && (
                  <button type="button" onClick={() => setScenarioFilter('')} style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', fontSize: '10px', color: d.accent }}>Clear</button>
                )}
              </div>
            )}
            <div style={{
              maxHeight: 'min(50vh, 460px)', overflowY: 'auto',
              border: `1px solid ${d.border}`, borderRadius: t.radius.md, padding: '0 10px',
            }}>
            {shownScenarios.map(s => {
              const stale = staleOverrideIds(s, overridables);
              const checked = !!selected[s.id];
              // A: cap simultaneous scenario selection at MAX_COMPARISON_RUNS
              // (same constant RunComparisonPicker already enforces) —
              // comparisonLineStyle only has that many visual tiers, so a
              // 4th+ simultaneous scenario would silently collide with an
              // existing one's dash/opacity on every tile.
              const disabled = !checked && selectedCount >= MAX_COMPARISON_RUNS;
              const proposal = isProposal(s);
              const mineOpen = proposal && s.proposed_by === userId && s.proposal_status === 'open';
              return (
                <div key={s.id}>
                <div style={rowStyle}>
                  <input
                    type="checkbox" checked={checked} disabled={disabled} aria-label={s.name}
                    onChange={() => setSelected(sel => ({ ...sel, [s.id]: !sel[s.id] }))}
                  />
                  <div style={{ flex: 1, minWidth: 0, opacity: disabled ? 0.5 : 1 }}>
                    <div style={{ fontSize: t.fontSize.sm, fontWeight: t.fontWeight.medium, color: d.text }}>{s.name}</div>
                    {s.description && <div style={{ fontSize: t.fontSize.xs, color: d.textMuted, fontStyle: 'italic', marginTop: '1px' }}>{s.description}</div>}
                    <div style={{ fontSize: t.fontSize.xs, color: d.textMuted }}>{`${Object.keys(s.overrides || {}).length} override(s)`}</div>
                    {proposal && (
                      <div data-testid="proposal-line" style={{ fontSize: t.fontSize.xs, color: d.textMuted, marginTop: '2px' }}>
                        <span style={{ fontWeight: t.fontWeight.bold, color: s.proposal_status === 'open' ? d.accent : s.proposal_status === 'adopted' ? d.success : d.textMuted }}>{PROPOSAL_STATUS_LABELS[s.proposal_status] || s.proposal_status}</span>
                        {` proposal by ${s.proposed_by === userId ? 'you' : (s.proposed_by_email || 'someone').split('@')[0]} · ${proposalSummary(model, s.overrides)}`}
                        {s.proposal_status === 'open' && isStaleProposal(s, comments?.rowVersion) && ' · written against an earlier version of the model'}
                        {s.decision_note && <div style={{ fontStyle: 'italic' }}>{`Owner's note: ${s.decision_note}`}</div>}
                      </div>
                    )}
                    {stale.length > 0 && <div style={{ fontSize: t.fontSize.xs, color: d.warning }}>{`${stale.length} override(s) reference a deleted variable and will be ignored.`}</div>}
                  </div>
                  {/* Someone else's proposal is the owner's to decide, not to
                      edit or delete; the author can change or withdraw it
                      while it is open. */}
                  {(!proposal || mineOpen) && (
                    <button
                      onClick={() => { setShowForm(false); setEditingScenario(s); }}
                      title={proposal ? 'Edit proposal' : 'Edit scenario'} aria-label={`Edit ${s.name}`} style={iconBtnStyle}
                    ><IconPencil size={13} /></button>
                  )}
                  {proposal && role === 'owner' && s.proposal_status === 'open' && onAdoptProposal && (
                    <button onClick={() => setReviewingId(s.id)} style={{ ...btnStyle, flexShrink: 0, color: d.accent }}>Review</button>
                  )}
                  {mineOpen && <button onClick={() => handleWithdraw(s.id)} style={{ ...btnStyle, flexShrink: 0 }}>Withdraw</button>}
                  {(!proposal || (s.proposed_by === userId && s.proposal_status !== 'adopted' && s.proposal_status !== 'declined')) && (
                    <button onClick={() => handleDelete(s.id)} style={{ ...btnStyle, flexShrink: 0 }}>Delete</button>
                  )}
                </div>
                <CommentsSection anchorType="scenario" anchorId={s.id} anchorLabel={s.name} />
                </div>
              );
            })}
            {filteredScenarios.length === 0 && (
              <p style={{ fontSize: t.fontSize.sm, color: d.textMuted, padding: t.space.md, margin: 0 }}>No scenarios match this filter.</p>
            )}
            </div>
            {filteredScenarios.length > visibleScenarios && (
              <button
                type="button"
                onClick={() => setVisibleScenarios(n => n + SCENARIO_PAGE)}
                style={{ ...btnStyle, marginTop: t.space.sm }}
              >{`Show ${Math.min(SCENARIO_PAGE, filteredScenarios.length - visibleScenarios)} more`}</button>
            )}
            {selectedCount >= MAX_COMPARISON_RUNS && (
              <div style={{ fontSize: '10px', color: d.textMuted, marginTop: '4px' }}>{`Up to ${MAX_COMPARISON_RUNS} scenarios at a time (plus baseline).`}</div>
            )}
            {/* The path to publishing a scenario as a case a client can
                select is two tabs away, and nothing said so. */}
            <div style={{ fontSize: '10px', color: d.textMuted, marginTop: '6px' }}>
              These same scenarios can be published as named cases on a public
              simulator: Access &amp; Sharing → Published simulator → Cases to publish.
            </div>
          </div>
        )}

        {status === 'error' && (
          <div
            role="alert"
            style={{ background: d.danger + '18', border: `1px solid ${d.danger}`, borderRadius: t.radius.md, padding: t.space.md, marginBottom: t.space.lg, fontSize: t.fontSize.sm, color: d.danger }}
          >{`Comparison run failed: ${error}`}</div>
        )}

        {hasResults && (
          <div>
            <div style={{ display: 'flex', gap: t.space.md, borderBottom: `1px solid ${d.border}`, marginBottom: t.space.md, flexWrap: 'wrap' }}>
              {VIEW_OPTIONS.map(v => (
                <button
                  key={v}
                  onClick={() => setView(v)}
                  style={{
                    padding: '6px 2px', background: 'none', border: 'none', borderBottom: `2px solid ${view === v ? d.accent : 'transparent'}`,
                    color: view === v ? d.accent : d.textMuted, fontSize: t.fontSize.sm,
                    fontWeight: view === v ? t.fontWeight.semibold : t.fontWeight.normal, cursor: 'pointer',
                  }}
                >{VIEW_LABELS[v] || v}</button>
              ))}
            </div>
            <ResultsCanvas
              model={model} result={baselineEntry.result} comparisons={comparisonRuns}
              hiddenKeys={hiddenKeys} onToggleHiddenKey={toggleSeriesKey} onHiddenKeysChange={setHiddenKeys}
              view={view} dateMode={dateMode} runMeta={runMeta}
              canToggleTimeAxis={canToggleTimeAxis}
              onTimeAxisModeChange={setTimeAxisDates}
              parameterOverrides={scenarioOverrideLabels}
            />
            {failedResults.length > 0 && (
              <p style={{ color: d.danger, fontSize: t.fontSize.xs, marginTop: t.space.sm }}>
                {`${failedResults.length} run(s) failed validation: ${failedResults.map(r => r.label).join(', ')}`}
              </p>
            )}
            {/* Cross-link to the app's other comparison surface — every
                variant is now a real saved run (persistComparisonRuns
                above), so anyone who'd rather compare via Run History can
                already find them there too. */}
            {onOpenRunHistory && (
              <p style={{ fontSize: t.fontSize.xs, color: d.textMuted, marginTop: t.space.sm }}>
                Comparing saved runs instead?{' '}
                <button
                  onClick={onOpenRunHistory}
                  style={{ background: 'none', border: 'none', padding: 0, color: d.accent, cursor: 'pointer', fontSize: t.fontSize.xs, textDecoration: 'underline' }}
                >Open Run History →</button>
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
