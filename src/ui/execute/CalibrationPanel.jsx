import { useState, useMemo } from 'react';
import { useCalibration } from './useCalibration.js';
import { defaultSearchBounds, rangeProblem, listFittableParameters } from '../../engine/calibrate.js';
import { applyOverrides } from '../../engine/applyOverrides.js';
import { gatherTargets, compareEmpiricalData, subscriptedTargets } from '../../engine/compareData.js';
import { typicalGap, formatGap, overallFit } from '../../engine/fitSummary.js';
import { SkippedNote } from './ModelFitPanel.jsx';
import t from '../shared/tokens.js';
import { useTheme } from '../shared/ThemeContext.jsx';
import { IconCheck, IconAlertTriangle } from '../shared/Icon.jsx';

const DEFAULT_MAX_EVALUATIONS = 500;
const DEFAULT_RESTARTS = 3;

// 4D (FN-12): parameter calibration — pick parameters + bounds, run
// Nelder-Mead against the model's own empirical data (evidence/reference-
// mode backing links), then explicitly apply the best fit back into the
// model. Never auto-applies — see the Apply button below. The second half
// of Run → Fit to data (FitToDataPanel.jsx), worded for modellers rather
// than optimisation specialists; `onRerun` re-runs the model after Apply so
// the fit report above shows the new values' fit.
export default function CalibrationPanel({ model, result, onChange, onRerun = null, rerunning = false, viewOnly = false, onAdopt = null }) {
  const { C: d } = useTheme();
  const { run, cancel, status, outcome, progress, error } = useCalibration();

  const overridable = useMemo(() => listFittableParameters(model), [model]);
  const skipped = useMemo(() => subscriptedTargets(model), [model]);
  const targets = useMemo(() => {
    const skippedKeys = new Set(skipped.map(s => s.key));
    return gatherTargets(model).filter(tg => !skippedKeys.has(tg.key));
  }, [model, skipped]);
  const [startValues, setStartValues] = useState({});
  const [selectedIds, setSelectedIds] = useState(new Set());
  const [bounds, setBounds] = useState({}); // id -> { min, max }
  const [maxEvaluations, setMaxEvaluations] = useState(DEFAULT_MAX_EVALUATIONS);
  const [restarts, setRestarts] = useState(DEFAULT_RESTARTS);
  const [applied, setApplied] = useState(false);
  const [applying, setApplying] = useState(false);
  const [applyError, setApplyError] = useState(null);
  const [before, setBefore] = useState(null); // the model as it was before Apply, for Undo

  // Ranges are kept as the text typed, so clearing a box or typing "0." is
  // not turned into a number under the user's fingers. Only the edited box
  // changes; the other keeps what it showed.
  function boundsText(v) {
    if (bounds[v.id]) return bounds[v.id];
    const constant = (model.constants || []).find(c => c.id === v.baseId);
    const b = constant?.min != null && constant?.max != null ? { min: constant.min, max: constant.max } : defaultSearchBounds(v.value);
    return { min: String(b.min), max: String(b.max) };
  }
  const parse = text => (String(text).trim() === '' ? NaN : Number(text));
  function boundsFor(v) {
    const b = boundsText(v);
    return { min: parse(b.min), max: parse(b.max) };
  }

  function toggle(id) {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  function setBound(v, field, value) {
    setBounds(prev => ({ ...prev, [v.id]: { ...boundsText(v), [field]: value } }));
  }

  const rangeProblems = {};
  for (const id of selectedIds) {
    const v = overridable.find(o => o.id === id);
    if (!v) continue;
    const b = boundsFor(v);
    const problem = rangeProblem(b.min, b.max);
    if (problem) rangeProblems[id] = problem;
  }
  const hasRangeProblem = Object.keys(rangeProblems).length > 0;

  function handleRun() {
    setApplied(false);
    const paramSpecs = [...selectedIds].map(id => {
      const v = overridable.find(o => o.id === id);
      const b = boundsFor(v);
      return { id, min: b.min, max: b.max };
    });
    setStartValues(Object.fromEntries(paramSpecs.map(p => [p.id, overridable.find(o => o.id === p.id)?.value])));
    const config = { ...model.experimentDefaults, outputVariables: model.experimentDefaults?.outputVariables || [] };
    run(model, paramSpecs, config, { maxEvaluations: Number(maxEvaluations), restarts: Number(restarts), seed: 42 });
  }

  // Write a model into the editor. For the owner this goes through the same
  // path as adopting a proposal: a checkpoint of the model as it is first
  // (Versions tab), then a checked save. Anyone else edits in place.
  async function commit(nextModel, label) {
    if (onAdopt) {
      const { error: adoptError } = await onAdopt(nextModel, label);
      if (adoptError) { setApplyError(adoptError); return false; }
    } else {
      onChange?.(nextModel);
    }
    return true;
  }

  async function handleApply() {
    if (!outcome?.bestParams || applying) return;
    const { model: nextModel } = applyOverrides(model, outcome.bestParams);
    const changes = Object.entries(outcome.bestParams).map(([id, value]) => `${overridable.find(v => v.id === id)?.name || id} ${String(Number(Number(startValues[id] ?? overridable.find(v => v.id === id)?.value).toPrecision(4)))} → ${String(Number(Number(value).toPrecision(4)))}`).join(', ');
    setApplying(true);
    setApplyError(null);
    const ok = await commit(nextModel, `Before fit to data: ${changes}`.slice(0, 120));
    setApplying(false);
    if (!ok) return;
    setBefore(model);
    setApplied(true);
    onRerun?.(nextModel); // show the new fit straight away
  }

  async function handleUndo() {
    if (!before || applying) return;
    setApplying(true);
    setApplyError(null);
    const ok = await commit(before, 'Before undoing the fit to data values');
    setApplying(false);
    if (!ok) return;
    setBefore(null);
    setApplied(false);
    onRerun?.(before);
  }

  const running = status === 'running';
  const canRun = selectedIds.size > 0 && targets.length > 0 && !running && !hasRangeProblem;

  const inputStyle = { padding: '4px 6px', fontSize: t.fontSize.xs, background: d.inputBg, border: `1px solid ${d.inputBorder}`, borderRadius: t.radius.sm, color: d.text };

  return (
    <section>
      <h3 style={{ fontSize: t.fontSize.md, fontWeight: t.fontWeight.semibold, color: d.text, margin: `0 0 ${t.space.sm}` }}>Improve the fit</h3>
      <p style={{ fontSize: t.fontSize.sm, color: d.textMuted, margin: `0 0 ${t.space.md}`, lineHeight: 1.5 }}>
        Pick the values you’re unsure of: constants, or where a stock starts. The model is re-run many times with different values for them, and the values that bring it closest to the data are kept. Nothing in your model changes until you click Apply.
      </p>

      {targets.length === 0 ? (
        <div style={{ padding: t.space.md, background: d.surfaceAlt, border: `1px solid ${d.border}`, borderRadius: t.radius.md, color: d.textMuted, fontSize: t.fontSize.sm, marginBottom: t.space.lg }}>
          No data attached to any variable yet — add data points to an evidence record, or sketch a reference mode, and back a variable with it first.
        </div>
      ) : (
        <div style={{ marginBottom: t.space.md, fontSize: t.fontSize.sm, color: d.textMuted }}>
          {`It will try to match the data for: ${targets.map(tg => tg.label || tg.name).join(', ')}.`}
        </div>
      )}
      <SkippedNote skipped={skipped} d={d} />

      <h4 style={{ fontSize: t.fontSize.sm, fontWeight: t.fontWeight.semibold, color: d.text, margin: `0 0 ${t.space.xs}` }}>Which values may it change?</h4>
      <p style={{ fontSize: t.fontSize.xs, color: d.textMuted, margin: `0 0 ${t.space.sm}` }}>For each, the range it may search. It starts from the constant’s own min/max, or a quarter to four times its value.</p>
      {overridable.length === 0 ? (
        <p style={{ fontSize: t.fontSize.xs, color: d.textMuted }}>No constants, or stocks that start at a plain number, in this model to adjust.</p>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: t.space.xs, marginBottom: t.space.lg }}>
          {overridable.map(v => {
            const b = boundsFor(v);
            const t_ = boundsText(v);
            const checked = selectedIds.has(v.id);
            return (
              <div key={v.id} style={{ display: 'flex', alignItems: 'center', gap: t.space.sm, padding: '4px 0', flexWrap: 'wrap' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: '6px', flex: '1 1 160px', fontSize: t.fontSize.sm, color: d.text, cursor: 'pointer' }}>
                  <input type="checkbox" checked={checked} onChange={() => toggle(v.id)} aria-label={`Adjust ${v.name}`} />
                  {v.name}
                  <span style={{ color: d.textMuted, fontSize: t.fontSize.xs }}>{`now ${String(Number(Number(v.value).toPrecision(6)))}`}</span>
                </label>
                {checked && (
                  <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <span style={{ color: d.textMuted, fontSize: t.fontSize.xs }}>between</span>
                    <input type="number" value={t_.min} onChange={e => setBound(v, 'min', e.target.value)} aria-label={`${v.name} minimum`} aria-invalid={!!rangeProblems[v.id]} style={{ ...inputStyle, width: '80px', borderColor: rangeProblems[v.id] ? d.danger : d.inputBorder }} />
                    <span style={{ color: d.textMuted, fontSize: t.fontSize.xs }}>and</span>
                    <input type="number" value={t_.max} onChange={e => setBound(v, 'max', e.target.value)} aria-label={`${v.name} maximum`} aria-invalid={!!rangeProblems[v.id]} style={{ ...inputStyle, width: '80px', borderColor: rangeProblems[v.id] ? d.danger : d.inputBorder }} />
                  </span>
                )}
                {checked && rangeProblems[v.id] && (
                  <span role="alert" style={{ flexBasis: '100%', fontSize: t.fontSize.xs, color: d.danger }}>{rangeProblems[v.id]}</span>
                )}
                {checked && !rangeProblems[v.id] && (Number(v.value) < b.min || Number(v.value) > b.max) && (
                  <span style={{ flexBasis: '100%', fontSize: t.fontSize.xs, color: d.warning }}>{`The value it has now (${String(Number(Number(v.value).toPrecision(6)))}) is outside this range.`}</span>
                )}
              </div>
            );
          })}
        </div>
      )}

      <details style={{ marginBottom: t.space.lg, fontSize: t.fontSize.xs, color: d.textMuted }}>
        <summary style={{ cursor: 'pointer' }}>Advanced settings</summary>
        <div style={{ display: 'flex', gap: t.space.md, flexWrap: 'wrap', marginTop: t.space.sm }}>
          <label>
            Model runs per start{' '}
            <input type="number" min="10" max="2000" value={maxEvaluations} onChange={e => setMaxEvaluations(e.target.value)} style={{ ...inputStyle, width: '80px' }} />
          </label>
          <label>
            Fresh starts{' '}
            <input type="number" min="1" max="10" value={restarts} onChange={e => setRestarts(e.target.value)} style={{ ...inputStyle, width: '60px' }} />
          </label>
        </div>
        <p style={{ margin: `${t.space.xs} 0 0` }}>More runs or fresh starts can find a better fit but take longer. Fresh starts help when there are several plausible answers. (The search is Nelder-Mead.)</p>
      </details>

      <div style={{ display: 'flex', gap: t.space.sm, alignItems: 'center', marginBottom: t.space.lg, flexWrap: 'wrap' }}>
        <button
          onClick={handleRun}
          disabled={!canRun}
          style={{ padding: '9px 20px', background: d.accent, color: d.accentText, border: 'none', borderRadius: t.radius.md, cursor: canRun ? 'pointer' : 'default', fontWeight: t.fontWeight.semibold, fontSize: t.fontSize.base, opacity: canRun ? 1 : 0.5 }}
        >{running ? 'Searching…' : 'Find better values'}</button>
        {running && (
          <button onClick={cancel} style={{ padding: '9px 16px', border: `1px solid ${d.border}`, borderRadius: t.radius.md, background: 'none', color: d.text, cursor: 'pointer', fontSize: t.fontSize.sm }}>Stop</button>
        )}
        {running && (
          <span style={{ fontSize: t.fontSize.xs, color: d.textMuted }}>{`Tried ${progress.evaluations} of ${progress.total} runs…`}</span>
        )}
        {!running && selectedIds.size === 0 && targets.length > 0 && (
          <span style={{ fontSize: t.fontSize.xs, color: d.textMuted }}>Tick at least one value first.</span>
        )}
        {!running && hasRangeProblem && (
          <span style={{ fontSize: t.fontSize.xs, color: d.danger }}>Fix the ranges above first.</span>
        )}
      </div>

      {error && (
        <div role="alert" style={{ padding: t.space.md, background: d.danger + '18', border: `1px solid ${d.danger}`, borderRadius: t.radius.md, color: d.danger, fontSize: t.fontSize.sm, marginBottom: t.space.lg }}>
          {`The search stopped with an error: ${error}`}
        </div>
      )}

      {outcome && (status === 'complete' || status === 'cancelled') && (
        <div data-testid="calibration-results">
          <h4 style={{ fontSize: t.fontSize.sm, fontWeight: t.fontWeight.semibold, color: d.text, margin: `0 0 ${t.space.xs}` }}>What it found</h4>
          {outcome.improved === false ? (
            <div data-testid="calibration-no-better" style={{ padding: t.space.md, background: d.surfaceAlt, border: `1px solid ${d.border}`, borderRadius: t.radius.md, fontSize: t.fontSize.sm, color: d.text, lineHeight: 1.5 }}>
              <p style={{ margin: '0 0 6px', fontWeight: t.fontWeight.semibold }}>No better values found in these ranges</p>
              <p style={{ margin: 0, color: d.textMuted }}>
                {`The model as it is fits at least as well as anything the search tried (typically ${formatGap(overallFit(outcome.startComparisons).gap)} off), so nothing is offered. Try a wider range, tick another constant you are unsure of, or check that the data and the variable it is attached to measure the same thing.`}
              </p>
            </div>
          ) : (<>
          <p data-testid="calibration-summary" style={{ fontSize: t.fontSize.sm, color: d.text, margin: `0 0 ${t.space.sm}`, lineHeight: 1.5 }}>
            {`Typical gap from the data: ${formatGap(overallFit(outcome.startComparisons).gap)} now, ${formatGap(overallFit(outcome.comparisons).gap)} with these values.`}
          </p>
          {outcome.atBounds?.length > 0 && (
            <p data-testid="calibration-at-bounds" style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: t.fontSize.xs, color: d.warning, margin: `0 0 ${t.space.xs}` }}>
              <IconAlertTriangle size={11} />{`${outcome.atBounds.map(id => overridable.find(v => v.id === id)?.name || id).join(', ')} ended at the edge of ${outcome.atBounds.length === 1 ? 'its range' : 'their ranges'}. A wider range might fit better, so treat the value with care.`}
            </p>
          )}
          <p style={{ fontSize: t.fontSize.xs, color: d.textMuted, margin: `0 0 ${t.space.xs}` }}>A close fit shows these values are consistent with the data, not that they are right. Check they are believable before relying on them.</p>
          </>)}
          {status === 'cancelled' && <p style={{ fontSize: t.fontSize.xs, color: d.warning, margin: `0 0 ${t.space.xs}` }}>Stopped early — these are the best values found before stopping.</p>}
          {status !== 'cancelled' && !outcome.converged && (
            <p style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: t.fontSize.xs, color: d.textMuted, margin: `0 0 ${t.space.xs}` }}>
              <IconAlertTriangle size={11} />It ran out of runs before settling, so these are the best values found, not necessarily the best possible. More runs (Advanced settings) may do better.
            </p>
          )}
          {outcome.subscriptedTargetsSkipped.length > 0 && skipped.length === 0 && (
            <p style={{ fontSize: t.fontSize.xs, color: d.warning, margin: `0 0 ${t.space.xs}` }}>{`Not matched (no element chosen): ${outcome.subscriptedTargetsSkipped.join(', ')}.`}</p>
          )}

          {outcome.improved !== false && (<>
          <table style={{ width: '100%', borderCollapse: 'collapse', margin: `${t.space.sm} 0 ${t.space.md}`, fontSize: t.fontSize.sm }}>
            <thead>
              <tr style={{ borderBottom: `2px solid ${d.border}` }}>
                <th style={{ textAlign: 'left', padding: '6px', color: d.textMuted }}>Value</th>
                <th style={{ textAlign: 'right', padding: '6px', color: d.textMuted }}>Was</th>
                <th style={{ textAlign: 'right', padding: '6px', color: d.textMuted }}>Best value</th>
              </tr>
            </thead>
            <tbody>
              {Object.entries(outcome.bestParams).map(([id, value]) => {
                const was = startValues[id] ?? overridable.find(v => v.id === id)?.value;
                return (
                  <tr key={id} style={{ borderBottom: `1px solid ${d.border}` }}>
                    <td style={{ padding: '6px', color: d.text }}>{overridable.find(v => v.id === id)?.name || id}</td>
                    <td style={{ textAlign: 'right', padding: '6px', color: d.textMuted }}>{was != null ? String(Number(Number(was).toPrecision(6))) : '—'}</td>
                    <td style={{ textAlign: 'right', padding: '6px', color: d.text, fontWeight: t.fontWeight.semibold }}>{String(Number(Number(value).toPrecision(6)))}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          {outcome.comparisons.length > 0 && (
            <table style={{ width: '100%', borderCollapse: 'collapse', marginBottom: t.space.md, fontSize: t.fontSize.sm }}>
              <thead>
                <tr style={{ borderBottom: `2px solid ${d.border}` }}>
                  <th style={{ textAlign: 'left', padding: '6px', color: d.textMuted }}>Data for</th>
                  <th style={{ textAlign: 'right', padding: '6px', color: d.textMuted }}>Typical gap before</th>
                  <th style={{ textAlign: 'right', padding: '6px', color: d.textMuted }}>With these values</th>
                </tr>
              </thead>
              <tbody>
                {outcome.comparisons.map(c => {
                  const before = (outcome.startComparisons || []).find(b => b.variableId === c.variableId && b.element === c.element && b.aggregate === c.aggregate);
                  const beforeGap = before ? typicalGap(before) : null;
                  const afterGap = typicalGap(c);
                  return (
                    <tr key={`${c.variableId}::${c.element || ''}::${c.aggregate || ''}`} style={{ borderBottom: `1px solid ${d.border}` }}>
                      <td style={{ padding: '6px', color: d.text }}>{c.label || c.name}</td>
                      <td style={{ textAlign: 'right', padding: '6px', color: d.textMuted }} title={before ? `RMSE ${before.rmse.toExponential(3)}` : undefined}>{before ? formatGap(beforeGap) : '—'}</td>
                      <td style={{ textAlign: 'right', padding: '6px', color: d.text, fontWeight: t.fontWeight.semibold }} title={`RMSE ${c.rmse.toExponential(3)}`}>{formatGap(afterGap)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}

          {!viewOnly && (
            <div style={{ display: 'flex', gap: t.space.sm, alignItems: 'center', flexWrap: 'wrap' }}>
              {!applied ? (
                <button
                  onClick={handleApply}
                  disabled={applying}
                  style={{ padding: '8px 16px', border: `1px solid ${d.accent}`, borderRadius: t.radius.md, background: 'none', color: d.accent, cursor: applying ? 'default' : 'pointer', fontSize: t.fontSize.sm, fontWeight: t.fontWeight.semibold, opacity: applying ? 0.6 : 1 }}
                >{applying ? 'Applying…' : 'Apply these values to the model'}</button>
              ) : (
                <>
                  <span data-testid="calibration-applied" style={{ display: 'flex', alignItems: 'center', gap: '6px', color: d.accent, fontSize: t.fontSize.sm, fontWeight: t.fontWeight.semibold }}><IconCheck size={13} />{rerunning ? 'Applied. Re-running the model…' : 'Applied. The fit above is for the new values.'}</span>
                  <button
                    onClick={handleUndo}
                    disabled={applying || rerunning}
                    style={{ padding: '6px 14px', border: `1px solid ${d.border}`, borderRadius: t.radius.md, background: 'none', color: d.text, cursor: 'pointer', fontSize: t.fontSize.sm }}
                  >Undo</button>
                </>
              )}
            </div>
          )}
          {applyError && <p role="alert" style={{ fontSize: t.fontSize.xs, color: d.danger, margin: `${t.space.xs} 0 0` }}>{applyError}</p>}
          {applied && onAdopt && (
            <p style={{ fontSize: t.fontSize.xs, color: d.textMuted, margin: `${t.space.xs} 0 0` }}>The model as it was is saved as a version (the Versions tab), so you can also go back from there.</p>
          )}
          {applied && !onRerun && (
            <p style={{ fontSize: t.fontSize.xs, color: d.textMuted, margin: `${t.space.xs} 0 0` }}>Run the model again to see the new fit.</p>
          )}
          </>)}
        </div>
      )}
    </section>
  );
}
