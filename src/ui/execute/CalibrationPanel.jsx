import { useState, useMemo } from 'react';
import { useCalibration } from './useCalibration.js';
import { defaultSearchBounds } from '../../engine/calibrate.js';
import { listOverridableVariables, applyOverrides } from '../../engine/applyOverrides.js';
import { gatherTargets, compareEmpiricalData, subscriptedTargets } from '../../engine/compareData.js';
import { typicalGap, formatGap } from '../../engine/fitSummary.js';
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
export default function CalibrationPanel({ model, result, onChange, onRerun = null, rerunning = false }) {
  const { C: d } = useTheme();
  const { run, cancel, status, outcome, progress, error } = useCalibration();

  const overridable = useMemo(() => listOverridableVariables(model).filter(v => v.kind === 'constant'), [model]);
  const skipped = useMemo(() => subscriptedTargets(model), [model]);
  const targets = useMemo(() => {
    const skippedKeys = new Set(skipped.map(s => s.key));
    return gatherTargets(model).filter(tg => !skippedKeys.has(tg.key));
  }, [model, skipped]);
  const [startValues, setStartValues] = useState({});
  const currentFit = useMemo(() => (result ? compareEmpiricalData(model, result) : { comparisons: [] }), [model, result]);
  // "Before" is the fit when the search started — frozen, so re-running
  // after Apply doesn't overwrite it with the improved fit.
  const [fitAtStart, setFitAtStart] = useState(null);
  const baselineFit = fitAtStart || currentFit;

  const [selectedIds, setSelectedIds] = useState(new Set());
  const [bounds, setBounds] = useState({}); // id -> { min, max }
  const [maxEvaluations, setMaxEvaluations] = useState(DEFAULT_MAX_EVALUATIONS);
  const [restarts, setRestarts] = useState(DEFAULT_RESTARTS);
  const [applied, setApplied] = useState(false);

  function boundsFor(v) {
    if (bounds[v.id]) return bounds[v.id];
    const constant = (model.constants || []).find(c => c.id === v.baseId);
    if (constant?.min != null && constant?.max != null) return { min: constant.min, max: constant.max };
    return defaultSearchBounds(v.value);
  }

  function toggle(id) {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  function setBound(id, field, value) {
    setBounds(prev => ({ ...prev, [id]: { ...boundsFor({ id, baseId: id, value: 0 }), ...prev[id], [field]: Number(value) } }));
  }

  function handleRun() {
    setApplied(false);
    const paramSpecs = [...selectedIds].map(id => {
      const v = overridable.find(o => o.id === id);
      const b = boundsFor(v);
      return { id, min: b.min, max: b.max };
    });
    setFitAtStart(currentFit);
    setStartValues(Object.fromEntries(paramSpecs.map(p => [p.id, overridable.find(o => o.id === p.id)?.value])));
    const config = { ...model.experimentDefaults, outputVariables: model.experimentDefaults?.outputVariables || [] };
    run(model, paramSpecs, config, { maxEvaluations: Number(maxEvaluations), restarts: Number(restarts), seed: 42 });
  }

  function handleApply() {
    if (!outcome?.bestParams) return;
    const { model: nextModel } = applyOverrides(model, outcome.bestParams);
    onChange?.(nextModel);
    setApplied(true);
  }

  const running = status === 'running';
  const canRun = selectedIds.size > 0 && targets.length > 0 && !running;

  const inputStyle = { padding: '4px 6px', fontSize: t.fontSize.xs, background: d.inputBg, border: `1px solid ${d.inputBorder}`, borderRadius: t.radius.sm, color: d.text };

  return (
    <section>
      <h3 style={{ fontSize: t.fontSize.md, fontWeight: t.fontWeight.semibold, color: d.text, margin: `0 0 ${t.space.sm}` }}>Improve the fit</h3>
      <p style={{ fontSize: t.fontSize.sm, color: d.textMuted, margin: `0 0 ${t.space.md}`, lineHeight: 1.5 }}>
        Pick the constants you’re unsure of. The model is re-run many times with different values for them, and the values that bring it closest to the data are kept. Nothing in your model changes until you click Apply.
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

      <h4 style={{ fontSize: t.fontSize.sm, fontWeight: t.fontWeight.semibold, color: d.text, margin: `0 0 ${t.space.xs}` }}>Which constants may it change?</h4>
      <p style={{ fontSize: t.fontSize.xs, color: d.textMuted, margin: `0 0 ${t.space.sm}` }}>For each, the range it may search. It starts from the constant’s own min/max, or a quarter to four times its value.</p>
      {overridable.length === 0 ? (
        <p style={{ fontSize: t.fontSize.xs, color: d.textMuted }}>No constants in this model to adjust.</p>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: t.space.xs, marginBottom: t.space.lg }}>
          {overridable.map(v => {
            const b = boundsFor(v);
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
                    <input type="number" value={b.min} onChange={e => setBound(v.id, 'min', e.target.value)} aria-label={`${v.name} minimum`} style={{ ...inputStyle, width: '80px' }} />
                    <span style={{ color: d.textMuted, fontSize: t.fontSize.xs }}>and</span>
                    <input type="number" value={b.max} onChange={e => setBound(v.id, 'max', e.target.value)} aria-label={`${v.name} maximum`} style={{ ...inputStyle, width: '80px' }} />
                  </span>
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
          <span style={{ fontSize: t.fontSize.xs, color: d.textMuted }}>Tick at least one constant first.</span>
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
          {status === 'cancelled' && <p style={{ fontSize: t.fontSize.xs, color: d.warning, margin: `0 0 ${t.space.xs}` }}>Stopped early — these are the best values found before stopping.</p>}
          {status !== 'cancelled' && !outcome.converged && (
            <p style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: t.fontSize.xs, color: d.textMuted, margin: `0 0 ${t.space.xs}` }}>
              <IconAlertTriangle size={11} />It ran out of runs before settling, so these are the best values found, not necessarily the best possible. More runs (Advanced settings) may do better.
            </p>
          )}
          {outcome.subscriptedTargetsSkipped.length > 0 && skipped.length === 0 && (
            <p style={{ fontSize: t.fontSize.xs, color: d.warning, margin: `0 0 ${t.space.xs}` }}>{`Not matched (no element chosen): ${outcome.subscriptedTargetsSkipped.join(', ')}.`}</p>
          )}

          <table style={{ width: '100%', borderCollapse: 'collapse', margin: `${t.space.sm} 0 ${t.space.md}`, fontSize: t.fontSize.sm }}>
            <thead>
              <tr style={{ borderBottom: `2px solid ${d.border}` }}>
                <th style={{ textAlign: 'left', padding: '6px', color: d.textMuted }}>Constant</th>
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
                  const before = baselineFit.comparisons.find(b => b.variableId === c.variableId);
                  const beforeGap = before ? typicalGap(before) : null;
                  const afterGap = typicalGap(c);
                  return (
                    <tr key={c.variableId} style={{ borderBottom: `1px solid ${d.border}` }}>
                      <td style={{ padding: '6px', color: d.text }}>{c.name}</td>
                      <td style={{ textAlign: 'right', padding: '6px', color: d.textMuted }} title={before ? `RMSE ${before.rmse.toExponential(3)}` : undefined}>{before ? formatGap(beforeGap) : '—'}</td>
                      <td style={{ textAlign: 'right', padding: '6px', color: d.text, fontWeight: t.fontWeight.semibold }} title={`RMSE ${c.rmse.toExponential(3)}`}>{formatGap(afterGap)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}

          <div style={{ display: 'flex', gap: t.space.sm, alignItems: 'center', flexWrap: 'wrap' }}>
            <button
              onClick={handleApply}
              style={{ padding: '8px 16px', border: `1px solid ${d.accent}`, borderRadius: t.radius.md, background: applied ? d.accent + '18' : 'none', color: d.accent, cursor: 'pointer', fontSize: t.fontSize.sm, fontWeight: t.fontWeight.semibold, display: 'flex', alignItems: 'center', gap: '6px' }}
            >{applied ? <><IconCheck size={13} />Applied to model</> : 'Apply these values to the model'}</button>
            {applied && onRerun && (
              <button
                onClick={onRerun}
                disabled={rerunning}
                style={{ padding: '8px 16px', border: 'none', borderRadius: t.radius.md, background: d.accent, color: d.accentText, cursor: rerunning ? 'default' : 'pointer', fontSize: t.fontSize.sm, fontWeight: t.fontWeight.semibold, opacity: rerunning ? 0.6 : 1 }}
              >{rerunning ? 'Running…' : 'Re-run and check the fit'}</button>
            )}
          </div>
          {applied && !onRerun && (
            <p style={{ fontSize: t.fontSize.xs, color: d.textMuted, margin: `${t.space.xs} 0 0` }}>Run the model again to see the new fit.</p>
          )}
        </div>
      )}
    </section>
  );
}
