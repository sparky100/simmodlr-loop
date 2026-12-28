import { useEffect, useRef } from 'react';
import ModelFitPanel from './ModelFitPanel.jsx';
import CalibrationPanel from './CalibrationPanel.jsx';
import { useSimulation } from './useSimulation.js';
import { gatherTargets } from '../../engine/compareData.js';
import { simulationSignature } from '../../engine/modelTests.js';
import t from '../shared/tokens.js';
import { useTheme } from '../shared/ThemeContext.jsx';

// Run → Fit to data: one tab for the whole "does my model match reality,
// and if not, which numbers would make it?" loop. It used to be two
// unrelated tabs (Model Fit, Calibrate) over the same attached data.
//   1. How close is the model? (ModelFitPanel) — plain verdict first.
//   2. Improve the fit (CalibrationPanel) — search, Apply, then re-run here
//      so section 1 immediately shows the new values' fit.

// Same run settings ExecutePanel builds for a normal Run.
export function runConfigFor(model) {
  const ed = model.experimentDefaults || {};
  return {
    stopTime: ed.stopTime || 100,
    dt: ed.dt || 0.25,
    integrationMethod: ed.integrationMethod || 'rk4',
    warmupPeriod: ed.warmupPeriod || 0,
    seed: ed.seed !== null && ed.seed !== undefined ? ed.seed : Math.floor(Math.random() * 2147483647),
    stochasticTerms: !!ed.stochasticTerms,
    outputVariables: ed.outputVariables || [],
    timeUnit: ed.timeUnit,
    startDate: ed.startDate,
    // The model's own stop rule travels with every run, including the ones
    // this panel starts: a saved run and a fresh one must end in the same place.
    stopWhen: ed.stopWhen,
  };
}

// Why the result on screen is not the model as it stands, or null. The fit is
// only worth reading against a run of this model with its own values.
export function staleReason(model, result, resultContext) {
  if (!result) return null;
  if (resultContext?.sliderRun) return 'This result is a slider preview, not the model as it is saved.';
  if (resultContext?.scenarioName) return `This result is the scenario “${resultContext.scenarioName}”, not the model as it is.`;
  if (resultContext?.signature && resultContext.signature !== simulationSignature(model)) return 'The model has changed since this run.';
  return null;
}

export default function FitToDataPanel({ model, result, resultContext = null, onChange, onResult, viewOnly = false, onAdopt = null, onOpenEvidence = null }) {
  const { C: d } = useTheme();
  const sim = useSimulation();
  const improveRef = useRef(null);
  const hasData = gatherTargets(model).length > 0;

  useEffect(() => {
    if (sim.status === 'complete' && sim.result) onResult?.(sim.result);
  }, [sim.status]); // eslint-disable-line react-hooks/exhaustive-deps

  // The same seed the search uses, so after Apply the fit shown here is the
  // fit the search found, even for a model with random terms.
  // `m` is passed by Apply and Undo, which re-run the model they have just
  // written, before this component has rendered with it.
  const rerun = onResult ? (m) => {
    const target = m && Array.isArray(m.stocks) ? m : model;
    sim.run(JSON.parse(JSON.stringify(target)), { ...runConfigFor(target), seed: target.experimentDefaults?.seed ?? 42 });
  } : null;
  const running = sim.status === 'running';
  const stale = staleReason(model, result, resultContext);

  return (
    <div style={{ padding: t.page.gutter, fontFamily: t.fontFamily, display: 'flex', justifyContent: 'center' }}>
      <div style={{ width: '100%', maxWidth: '100%' }}>
        <h2 style={{ fontSize: t.fontSize.lg, fontWeight: t.fontWeight.semibold, color: d.text, margin: '0 0 4px' }}>Fit to data</h2>
        <p style={{ fontSize: t.fontSize.xs, color: d.textMuted, margin: `0 0 ${t.space.lg}` }}>
          Check how closely the model matches the real data attached to its variables, then let it search for constant values that match better.
        </p>

        {!hasData ? (
          <div data-testid="fit-no-data" style={{ padding: t.space.md, background: d.surfaceAlt, border: `1px solid ${d.border}`, borderRadius: t.radius.md, color: d.text, fontSize: t.fontSize.sm, lineHeight: 1.5 }}>
            <p style={{ margin: '0 0 6px', fontWeight: t.fontWeight.semibold }}>No data to fit to yet</p>
            <p style={{ margin: 0, color: d.textMuted }}>
              Add an Evidence record with data points (type them in, or import a CSV or Excel file) and back a variable with it, or sketch a reference mode for a variable. Once a variable has data, this tab shows how close the model gets and can search for better values.
            </p>
            {onOpenEvidence && (
              <button type="button" onClick={onOpenEvidence}
                style={{ marginTop: t.space.sm, padding: '8px 16px', border: 'none', borderRadius: t.radius.md, background: d.accent, color: d.accentText, cursor: 'pointer', fontSize: t.fontSize.sm, fontWeight: t.fontWeight.semibold }}
              >Add or import data</button>
            )}
          </div>
        ) : (
          <>
            {!result && rerun && (
              <div style={{ marginBottom: t.space.md }}>
                <button type="button" onClick={() => rerun()} disabled={running}
                  style={{ padding: '8px 16px', border: 'none', borderRadius: t.radius.md, background: d.accent, color: d.accentText, cursor: running ? 'default' : 'pointer', fontSize: t.fontSize.sm, fontWeight: t.fontWeight.semibold, opacity: running ? 0.6 : 1 }}
                >{running ? 'Running…' : 'Run the model and check the fit'}</button>
              </div>
            )}
            {sim.status === 'error' && (
              <div role="alert" style={{ padding: t.space.sm, color: d.danger, fontSize: t.fontSize.sm, marginBottom: t.space.md }}>{`The run failed: ${sim.error}`}</div>
            )}
            {stale && rerun && (
              <div data-testid="fit-stale" role="status" style={{ display: 'flex', alignItems: 'center', gap: t.space.sm, flexWrap: 'wrap', padding: t.space.sm, marginBottom: t.space.md, background: d.surfaceAlt, border: `1px solid ${d.warning}`, borderRadius: t.radius.md, fontSize: t.fontSize.sm, color: d.text }}>
                <span style={{ flex: '1 1 220px' }}>{`${stale} The fit below is about that run.`}</span>
                <button type="button" onClick={() => rerun()} disabled={running}
                  style={{ padding: '6px 14px', border: 'none', borderRadius: t.radius.md, background: d.accent, color: d.accentText, cursor: running ? 'default' : 'pointer', fontSize: t.fontSize.sm, fontWeight: t.fontWeight.semibold, opacity: running ? 0.6 : 1 }}
                >{running ? 'Running…' : 'Re-run the model'}</button>
              </div>
            )}
            <ModelFitPanel model={model} result={result} onImprove={() => improveRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })} />
            <div ref={improveRef} style={{ borderTop: `1px solid ${d.border}`, marginTop: t.space.lg, paddingTop: t.space.lg }}>
              <CalibrationPanel model={model} result={result} onChange={onChange} onRerun={rerun} rerunning={running} viewOnly={viewOnly} onAdopt={onAdopt} />
            </div>
          </>
        )}
      </div>
    </div>
  );
}
