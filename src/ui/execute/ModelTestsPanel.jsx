import { useMemo, useState } from 'react';
import {
  isScopedTest, checkModelTests, testSummary, captureTest, testValue, testVariableName,
  simulationSignature, TEST_METRICS, TEST_METRIC_LABEL, TEST_REASON_LABEL, TOLERANCE_MODES,
} from '../../engine/modelTests.js';
import { evaluateGoals } from '../../engine/goalsEvaluation.js';
import { subModelTestStatus } from '../../engine/subModelTests.js';
import { getSubscripts, elementsOfSubscripts, elementVariableName } from '../../engine/subscriptUtils.js';
import t from '../shared/tokens.js';
import { useTheme } from '../shared/ThemeContext.jsx';
import { IconCheck, IconCircleX } from '../shared/Icon.jsx';

// The model's own test suite — the green/red report.
//
// A goal says what must be true. A test says what the model DID, and
// is checked against every run. This panel is both:
//
//   - the report: every test green or red, with the actual value, the
//     expected one, and the deviation;
//   - the recorder: run the model, record what it gave, and every later
//     run is checked against that.
//
// The goal assertions (a goal whose metric is 'always' or 'never') are
// shown alongside, because they are the same kind of verdict from a
// different source: the author's intent, rather than a recorded fact.
//
// Nothing here can change the model's equations. It changes the model's
// TESTS, which is the point.

function formatNumber(value) {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'number' || !Number.isFinite(value)) return '';
  const abs = Math.abs(value);
  if (abs >= 10000) return value.toFixed(0);
  if (abs >= 100) return value.toFixed(1);
  return value.toFixed(2);
}

// A conservation check has a different verdict from a recorded value:
// the worst gap between two sides (and when), or a stock clamp. Keep its
// row separate so the recorded-test row is not forced to pretend it has
// an expected value.
function BalanceRow({ o, d, noRun, onUpdate, onDelete }) {
  const stockCheck = o.kind === 'stock_balance';
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: t.space.sm, background: d.bg, padding: '6px 10px', borderRadius: t.radius.sm, border: `1px solid ${d.border}`, flexWrap: 'wrap' }}>
      {o.evaluated && (
        <span style={{ display: 'flex', color: o.passed ? d.success : d.danger, flexShrink: 0 }}>
          {o.passed ? <IconCheck size={12} /> : <IconCircleX size={12} />}
        </span>
      )}
      <span style={{ fontSize: t.fontSize.xs, color: o.evaluated ? d.text : d.textMuted, minWidth: 0, flex: '1 1 140px', overflowWrap: 'anywhere' }}>
        {o.label || (stockCheck ? 'Stock flows balance' : 'Balance')}
      </span>
      <span style={{ fontSize: t.fontSize.xs, color: d.textMuted }}>
        {o.metric}
      </span>
      {o.evaluated && o.passed && (
        <span style={{ fontSize: t.fontSize.xs, color: d.success }}>
          {stockCheck ? 'no clamp' : 'balanced'}
        </span>
      )}
      {o.evaluated && !o.passed && (
        <span style={{ fontSize: t.fontSize.xs, color: d.danger }}>
          {o.reason === 'clamp'
            ? 'a stock outflow was clamped'
            : `gap ${formatNumber(o.deviation)}${o.time !== null && o.time !== undefined ? ` at t=${o.time}` : ''}`}
        </span>
      )}
      {!o.evaluated && (
        <span style={{ fontSize: t.fontSize.xs, color: noRun ? d.textMuted : d.warning }}>
          {noRun ? 'Not run' : `could not be checked${o.reason && TEST_REASON_LABEL[o.reason] ? ` — ${TEST_REASON_LABEL[o.reason]}` : ''}`}
        </span>
      )}
      <span style={{ display: 'flex', alignItems: 'center', gap: 4, marginLeft: 'auto', flexWrap: 'wrap', maxWidth: '100%' }}>
        {!stockCheck && (
          <>
            <input
              type="number"
              step="any"
              value={o.tolerance ?? 0}
              onChange={e => onUpdate({ tolerance: Number(e.target.value) })}
              title="How far the two sides may differ and still pass"
              style={{ width: '56px', padding: '3px 5px', border: `1px solid ${d.border}`, borderRadius: t.radius.sm, background: d.inputBg, color: d.text, fontSize: t.fontSize.xs }}
            />
            <select
              value={o.toleranceMode || 'percent'}
              onChange={e => onUpdate({ toleranceMode: e.target.value })}
              title="Whether the tolerance is a percentage of the larger side or an absolute amount"
              style={{ padding: '3px 4px', border: `1px solid ${d.border}`, borderRadius: t.radius.sm, background: d.inputBg, color: d.text, fontSize: t.fontSize.xs }}
            >
              <option value="percent">%</option>
              <option value="absolute">abs</option>
            </select>
          </>
        )}
        <button onClick={onDelete} title="Remove this check" style={{ background: 'none', border: 'none', cursor: 'pointer', color: d.textMuted, fontSize: '12px', padding: 0, lineHeight: 1 }}>×</button>
      </span>
    </div>
  );
}

// `resultContext` (optional) says where `result` came from:
// { sliderRun, signature } — whether it was a slider preview, and the
// simulationSignature of the model when it finished. Without it the
// panel cannot tell, and says nothing.
export default function ModelTestsPanel({ model, onChange, result, resultContext = null }) {
  const { C: d } = useTheme();
  const [pickVariable, setPickVariable] = useState('');
  const [pickMetric, setPickMetric] = useState('final');
  const [pickTime, setPickTime] = useState('');
  const [balanceTotalId, setBalanceTotalId] = useState('');
  const [balanceSegmentsId, setBalanceSegmentsId] = useState('');
  const [stockBalanceId, setStockBalanceId] = useState('');

  // Whole-model tests only. A test scoped to a sub-model (ADR-042) is run
  // on that sub-model by itself, from its Inspector; it stays in
  // model.tests, so every edit below rebuilds the list around it.
  const allTests = model?.tests || [];
  const tests = useMemo(() => (model?.tests || []).filter(x => !isScopedTest(x)), [model?.tests]);

  // The sub-models that have tests of their own, with the badge each earns.
  const subModelBadges = useMemo(
    () => (model?.subModels || [])
      .map(sm => ({ sm, status: subModelTestStatus(model, sm.id) }))
      .filter(x => x.status.label),
    [model],
  );

  // The verdicts for this run.
  const outcomes = useMemo(
    () => checkModelTests(model, result),
    [model, result],
  );
  const summary = useMemo(() => testSummary(outcomes), [outcomes]);
  // Definitions exist before any run. Only the evaluator supplies verdicts;
  // keep unevaluated rows editable without manufacturing a pass or failure.
  const rows = useMemo(() => {
    const byId = new Map(outcomes.map(o => [o.id, o]));
    return tests.map(test => ({ ...test, metric: test.metric || 'final', ...byId.get(test.id) }));
  }, [tests, outcomes]);

  // The goal assertions — goals whose condition must hold at EVERY
  // step. The goals panel owns the editor for these; here they are a
  // verdict like any other.
  const goalAssertions = useMemo(() => {
    const goals = (model?.goals || []).filter(g => g.metric === 'always' || g.metric === 'never');
    if (!result || goals.length === 0) return [];
    return evaluateGoals(goals, result, model);
  }, [model, result]);

  const recordable = useMemo(() => {
    if (!result) return [];
    const rangeById = Object.fromEntries((model?.subscriptRanges || []).map(r => [r.id, r]));
    const out = [];
    for (const kind of ['stocks', 'flows', 'auxiliaries']) {
      for (const v of model?.[kind] || []) {
        const subs = getSubscripts(v);
        if (subs.length === 0) {
          if (testValue(result, v.id, pickMetric, Number(pickTime)) !== null) {
            out.push({ key: v.id, variableId: v.id, element: null, name: v.name, kind, units: v.units || '' });
          }
          continue;
        }
        for (const element of elementsOfSubscripts(subs, rangeById)) {
          if (testValue(result, v.id, pickMetric, Number(pickTime), element) !== null) {
            out.push({
              key: `${v.id}::${element}`,
              variableId: v.id,
              element,
              name: elementVariableName(v.name, element),
              kind,
              units: v.units || '',
            });
          }
        }
      }
    }
    return out;
  }, [model, result, pickMetric, pickTime]);

  // Conservation builders. A total is a scalar output; its segments are a
  // subscripted one. A stock balance needs only the stock.
  const scalarOutputs = useMemo(
    () => [...(model?.stocks || []), ...(model?.flows || []), ...(model?.auxiliaries || [])]
      .filter(v => getSubscripts(v).length === 0),
    [model],
  );
  const segmentedOutputs = useMemo(
    () => [...(model?.stocks || []), ...(model?.flows || []), ...(model?.auxiliaries || [])]
      .filter(v => getSubscripts(v).length > 0),
    [model],
  );
  const stockVars = model?.stocks || [];

  function addTotalBalance() {
    const total = scalarOutputs.find(v => v.id === balanceTotalId);
    const segments = segmentedOutputs.find(v => v.id === balanceSegmentsId);
    if (!total || !segments) return;
    const test = {
      id: `c${Date.now().toString(36)}`,
      kind: 'balance',
      label: `${total.name} = SUM(${segments.name})`,
      left: { variableId: total.id },
      right: { sumOf: segments.id },
      tolerance: 0.1,
      toleranceMode: 'percent',
      at: 'every',
    };
    onChange({ ...model, tests: [...allTests, test] });
    setBalanceTotalId('');
    setBalanceSegmentsId('');
  }

  function addStockBalance() {
    const stock = stockVars.find(v => v.id === stockBalanceId);
    if (!stock) return;
    const test = {
      id: `c${Date.now().toString(36)}`,
      kind: 'stock_balance',
      label: `${stock.name} flows balance`,
      variableId: stock.id,
      at: 'every',
    };
    onChange({ ...model, tests: [...allTests, test] });
    setStockBalanceId('');
  }

  function updateTest(id, patch) {
    onChange({ ...model, tests: allTests.map(t => (t.id === id ? { ...t, ...patch } : t)) });
  }

  function deleteTest(id) {
    onChange({ ...model, tests: allTests.filter(t => t.id !== id) });
  }

  function handleRecord() {
    const chosen = recordable.find(v => v.key === pickVariable);
    if (!chosen || !result || !canRecord) return;
    const test = captureTest(model, result, {
      id: `t${Date.now().toString(36)}`,
      variableId: chosen.variableId,
      element: chosen.element,
      metric: pickMetric,
      time: pickMetric === 'at' ? Number(pickTime) : undefined,
      tolerance: 1,
      toleranceMode: 'percent',
      capturedAt: new Date().toISOString(),
    });
    if (!test) return;
    onChange({ ...model, tests: [...allTests, test] });
    setPickVariable('');
  }

  const noRun = !result;
  // Which run this is. A slider preview ran the model with values the
  // model does not have, and a run from before the latest edit ran a
  // different model. Checking tests against either reports verdicts that
  // are not about this model — and recording from either would pin a
  // number the model does not produce.
  const currentSignature = useMemo(() => simulationSignature(model), [model]);
  const sliderRun = !!resultContext?.sliderRun;
  // A run of a saved scenario is not the model as it is either: its values
  // are the scenario's, so recording from it would store the wrong answer.
  const scenarioName = resultContext?.scenarioName || null;
  const outOfDate = !!resultContext && resultContext.signature !== currentSignature;
  const canRecord = !noRun && !sliderRun && !scenarioName && !outOfDate;
  const totalVerdicts = summary.total + goalAssertions.length;
  const allPassed = summary.failed === 0 && goalAssertions.every(g => g.evaluated ? g.pass : true);
  const passedCount = summary.passed + goalAssertions.filter(g => g.evaluated && g.pass).length;
  const failedCount = summary.failed + goalAssertions.filter(g => g.evaluated && !g.pass).length;
  // Nothing could be checked: neither a pass nor a fail, so not green.
  const nothingChecked = passedCount === 0 && failedCount === 0;

  return (
    <div style={{ maxWidth: '100%', minWidth: 0, boxSizing: 'border-box', overflowWrap: 'anywhere', margin: '0 auto 16px', padding: t.space.md, background: d.surfaceAlt, border: `1px solid ${d.border}`, borderRadius: t.radius.md }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: t.space.sm, flexWrap: 'wrap', gap: t.space.sm }}>
        <span style={{ fontSize: t.fontSize.xs, fontWeight: t.fontWeight.semibold, color: d.textMuted }}>
          {`Model tests (${tests.length})`}
        </span>
        {totalVerdicts > 0 && !noRun && (
          <span style={{ fontSize: t.fontSize.xs, fontWeight: t.fontWeight.semibold, color: nothingChecked ? d.textMuted : allPassed ? d.success : d.danger }}>
            {nothingChecked
              ? `${totalVerdicts} not evaluated`
              : allPassed
                ? `${passedCount} of ${totalVerdicts} passed`
                : `${failedCount} failed`}
          </span>
        )}
      </div>

      {noRun && (
        <p style={{ fontSize: t.fontSize.xs, color: d.textMuted, margin: '0 0 8px' }}>
          Run the model to check its tests.
        </p>
      )}
        <>
          {!noRun && (sliderRun || scenarioName || outOfDate) && (
            <p role="status" style={{ fontSize: t.fontSize.xs, color: d.warning, margin: '0 0 8px', lineHeight: 1.5 }}>
              {scenarioName && !sliderRun
                ? `These results are the scenario "${scenarioName}", not the model as it is. The tests below are checked against the scenario, and recording is off — run the base model to check the tests properly.`
                : sliderRun
                ? 'These results are a slider preview, not the model as it is. The tests below are checked against the preview, and recording is off — run the model to check the tests properly.'
                : 'The model has changed since this run. The tests below are checked against the old run, and recording is off — run the model again to check them.'}
            </p>
          )}
          {tests.length === 0 && !noRun && (
            <p style={{ fontSize: t.fontSize.xs, color: d.textMuted, margin: '0 0 8px' }}>
              No tests yet. Record what this run gave, and every later run is checked
              against it — so a change that moves the model&rsquo;s behaviour is visible
              rather than discovered later.
            </p>
          )}

          {tests.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: t.space.sm, marginBottom: t.space.md }}>
              {rows.map(o => (
                o.kind === 'balance' || o.kind === 'stock_balance' ? (
                  <BalanceRow
                    key={o.id}
                    o={o}
                    d={d}
                    noRun={noRun}
                    onUpdate={patch => updateTest(o.id, patch)}
                    onDelete={() => deleteTest(o.id)}
                  />
                ) : (
                <div key={o.id} style={{ display: 'flex', alignItems: 'center', gap: t.space.sm, background: d.bg, padding: '6px 10px', borderRadius: t.radius.sm, border: `1px solid ${d.border}`, flexWrap: 'wrap' }}>
                  {o.evaluated && (
                    <span style={{ display: 'flex', color: o.passed ? d.success : d.danger, flexShrink: 0 }}>
                      {o.passed ? <IconCheck size={12} /> : <IconCircleX size={12} />}
                    </span>
                  )}
                  <span style={{ fontSize: t.fontSize.xs, color: o.evaluated ? d.text : d.textMuted, minWidth: 0, flex: '1 1 140px', overflowWrap: 'anywhere' }}>
                    {o.label || testVariableName(model, o.variableId, o.element)}
                  </span>
                  <span style={{ fontSize: t.fontSize.xs, color: d.textMuted }}>
                    {`${TEST_METRIC_LABEL[o.metric] || o.metric}`}
                  </span>
                  <span style={{ fontSize: t.fontSize.xs, color: d.textMuted }}>
                    {`expected ${formatNumber(o.expected)}`}
                  </span>
                  {o.reason === 'non-finite' ? (
                    <span style={{ fontSize: t.fontSize.xs, color: d.danger }}>{TEST_REASON_LABEL['non-finite']}</span>
                  ) : o.evaluated ? (
                    <>
                      <span style={{ fontSize: t.fontSize.xs, color: o.passed ? d.textMuted : d.danger }}>
                        {`got ${formatNumber(o.actual)}`}
                      </span>
                      {o.deviationPct !== null && !o.passed && (
                        <span style={{ fontSize: t.fontSize.xs, color: d.danger }}>
                          {`(${o.deviationPct > 0 ? '+' : ''}${o.deviationPct.toFixed(1)}%)`}
                        </span>
                      )}
                    </>
                  ) : (
                    <span style={{ fontSize: t.fontSize.xs, color: noRun ? d.textMuted : d.warning }}>
                      {noRun ? 'Not run' : `could not be checked${o.reason && TEST_REASON_LABEL[o.reason] ? ` — ${TEST_REASON_LABEL[o.reason]}` : ''}`}
                    </span>
                  )}
                  <span style={{ display: 'flex', alignItems: 'center', gap: 4, marginLeft: 'auto', flexWrap: 'wrap', maxWidth: '100%' }}>
                    <input
                      type="number"
                      step="any"
                      value={o.expected ?? ''}
                      onChange={e => updateTest(o.id, { expected: e.target.value === '' ? undefined : Number(e.target.value) })}
                      title="The expected value"
                      style={{ width: '68px', padding: '3px 5px', border: `1px solid ${d.border}`, borderRadius: t.radius.sm, background: d.inputBg, color: d.text, fontSize: t.fontSize.xs }}
                    />
                    <input
                      type="number"
                      step="any"
                      value={o.tolerance ?? 0}
                      onChange={e => updateTest(o.id, { tolerance: Number(e.target.value) })}
                      title="How far the value may move and still pass"
                      style={{ width: '56px', padding: '3px 5px', border: `1px solid ${d.border}`, borderRadius: t.radius.sm, background: d.inputBg, color: d.text, fontSize: t.fontSize.xs }}
                    />
                    <select
                      value={o.toleranceMode || 'percent'}
                      onChange={e => updateTest(o.id, { toleranceMode: e.target.value })}
                      title="Whether the tolerance is a percentage or an absolute amount"
                      style={{ padding: '3px 4px', border: `1px solid ${d.border}`, borderRadius: t.radius.sm, background: d.inputBg, color: d.text, fontSize: t.fontSize.xs }}
                    >
                      {TOLERANCE_MODES.map(mode => (
                        <option key={mode} value={mode}>{mode === 'percent' ? '%' : 'abs'}</option>
                      ))}
                    </select>
                    <button onClick={() => deleteTest(o.id)} title="Remove this test" style={{ background: 'none', border: 'none', cursor: 'pointer', color: d.textMuted, fontSize: '12px', padding: 0, lineHeight: 1 }}>×</button>
                  </span>
                </div>
                )
              ))}
            </div>
          )}

          {/* Record a new test from this run's value. */}
          <div style={{ display: 'flex', alignItems: 'center', gap: t.space.sm, flexWrap: 'wrap', marginTop: tests.length > 0 ? t.space.sm : 0 }}>
            <select
              value={pickVariable}
              onChange={e => setPickVariable(e.target.value)}
              aria-label="Variable to record a test for"
              style={{ padding: '4px 6px', border: `1px solid ${d.border}`, borderRadius: t.radius.sm, background: d.inputBg, color: d.text, fontSize: t.fontSize.xs, minWidth: 0, maxWidth: '100%' }}
            >
              <option value="">Select a variable…</option>
              {recordable.map(v => (
                <option key={v.key} value={v.key}>{v.name}{v.units ? ` (${v.units})` : ''}</option>
              ))}
            </select>
            <select
              value={pickMetric}
              onChange={e => setPickMetric(e.target.value)}
              aria-label="What to record"
              style={{ padding: '4px 6px', border: `1px solid ${d.border}`, borderRadius: t.radius.sm, background: d.inputBg, color: d.text, fontSize: t.fontSize.xs }}
            >
              {TEST_METRICS.map(m => (
                <option key={m} value={m}>{TEST_METRIC_LABEL[m]}</option>
              ))}
            </select>
            {pickMetric === 'at' && (
              <input
                type="number"
                step="any"
                value={pickTime}
                onChange={e => setPickTime(e.target.value)}
                placeholder="time"
                aria-label="Time to record the value at"
                style={{ width: '70px', padding: '4px 6px', border: `1px solid ${d.border}`, borderRadius: t.radius.sm, background: d.inputBg, color: d.text, fontSize: t.fontSize.xs }}
              />
            )}
            <button
              onClick={handleRecord}
              disabled={!canRecord || !pickVariable || (pickMetric === 'at' && pickTime === '')}
              style={{ padding: '4px 10px', fontSize: t.fontSize.xs, color: d.accent, background: 'none', border: `1px solid ${d.accent}44`, borderRadius: t.radius.sm, cursor: canRecord && pickVariable ? 'pointer' : 'default', opacity: canRecord && pickVariable ? 1 : 0.6 }}
            >Record this run&rsquo;s value</button>
          </div>
        </>

      {/* Conservation checks: a total that must equal the sum of its
          segments, and a stock whose flows must not be clamped. They are
          authored here, not recorded from a run, because they are
          invariants rather than observations. */}
      <div data-testid="conservation-checks" style={{ marginTop: t.space.md, paddingTop: t.space.sm, borderTop: `1px solid ${d.border}` }}>
        <div style={{ fontSize: t.fontSize.xs, fontWeight: t.fontWeight.semibold, color: d.textMuted, marginBottom: 6 }}>
          Conservation checks
        </div>
        {scalarOutputs.length === 0 || segmentedOutputs.length === 0 ? (
          <p style={{ fontSize: t.fontSize.xs, color: d.textMuted, margin: '0 0 6px' }}>
            A total-and-segments check needs a scalar output and a subscripted output.
          </p>
        ) : (
          <div style={{ display: 'flex', alignItems: 'center', gap: t.space.sm, flexWrap: 'wrap', marginBottom: 6 }}>
            <select
              value={balanceTotalId}
              onChange={e => setBalanceTotalId(e.target.value)}
              aria-label="Total variable"
              style={{ padding: '4px 6px', border: `1px solid ${d.border}`, borderRadius: t.radius.sm, background: d.inputBg, color: d.text, fontSize: t.fontSize.xs, minWidth: 0, maxWidth: '100%' }}
            >
              <option value="">Total…</option>
              {scalarOutputs.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
            </select>
            <span style={{ fontSize: t.fontSize.xs, color: d.textMuted }}>= sum of</span>
            <select
              value={balanceSegmentsId}
              onChange={e => setBalanceSegmentsId(e.target.value)}
              aria-label="Segments variable"
              style={{ padding: '4px 6px', border: `1px solid ${d.border}`, borderRadius: t.radius.sm, background: d.inputBg, color: d.text, fontSize: t.fontSize.xs, minWidth: 0, maxWidth: '100%' }}
            >
              <option value="">Segments…</option>
              {segmentedOutputs.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
            </select>
            <button
              onClick={addTotalBalance}
              disabled={!balanceTotalId || !balanceSegmentsId}
              style={{ padding: '4px 10px', fontSize: t.fontSize.xs, color: d.accent, background: 'none', border: `1px solid ${d.accent}44`, borderRadius: t.radius.sm, cursor: balanceTotalId && balanceSegmentsId ? 'pointer' : 'default', opacity: balanceTotalId && balanceSegmentsId ? 1 : 0.6 }}
            >Add check</button>
          </div>
        )}
        {stockVars.length > 0 && (
          <div style={{ display: 'flex', alignItems: 'center', gap: t.space.sm, flexWrap: 'wrap' }}>
            <select
              value={stockBalanceId}
              onChange={e => setStockBalanceId(e.target.value)}
              aria-label="Stock to balance"
              style={{ padding: '4px 6px', border: `1px solid ${d.border}`, borderRadius: t.radius.sm, background: d.inputBg, color: d.text, fontSize: t.fontSize.xs, minWidth: 0, maxWidth: '100%' }}
            >
              <option value="">Stock…</option>
              {stockVars.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
            </select>
            <button
              onClick={addStockBalance}
              disabled={!stockBalanceId}
              style={{ padding: '4px 10px', fontSize: t.fontSize.xs, color: d.accent, background: 'none', border: `1px solid ${d.accent}44`, borderRadius: t.radius.sm, cursor: stockBalanceId ? 'pointer' : 'default', opacity: stockBalanceId ? 1 : 0.6 }}
            >Add stock balance</button>
          </div>
        )}
      </div>

      {/* Sub-models with tests of their own (ADR-042): the badge each has
          earned, run from the sub-model's Inspector. The whole-model
          tests above and loop dominance still decide whether the model
          as a whole is fit for purpose. */}
      {subModelBadges.length > 0 && (
        <div data-testid="submodel-test-badges" style={{ marginTop: t.space.md, paddingTop: t.space.sm, borderTop: `1px solid ${d.border}` }}>
          <div style={{ fontSize: t.fontSize.xs, fontWeight: t.fontWeight.semibold, color: d.textMuted, marginBottom: 4 }}>
            Sub-models tested on their own
          </div>
          {subModelBadges.map(({ sm, status }) => (
            <div key={sm.id} style={{ display: 'flex', alignItems: 'center', gap: t.space.sm, fontSize: t.fontSize.xs, marginBottom: 3 }}>
              <span style={{ color: d.text }}>{sm.name}</span>
              <span style={{ color: status.state === 'passing' ? d.success : status.state === 'changed' ? d.warning : d.textMuted }}>{status.label}</span>
            </div>
          ))}
        </div>
      )}

      {/* The goal assertions — the same kind of verdict, from the
          author's intent rather than a recorded fact. */}
      {goalAssertions.length > 0 && (
        <div style={{ marginTop: t.space.md, paddingTop: t.space.sm, borderTop: `1px solid ${d.border}` }}>
          <div style={{ fontSize: t.fontSize.xs, fontWeight: t.fontWeight.semibold, color: d.textMuted, marginBottom: 4 }}>
            Goal assertions
          </div>
          {goalAssertions.map(g => (
            <div key={g.id} style={{ display: 'flex', alignItems: 'center', gap: t.space.sm, fontSize: t.fontSize.xs, marginBottom: 3 }}>
              {g.evaluated && (
                <span style={{ display: 'flex', color: g.pass ? d.success : d.danger, flexShrink: 0 }}>
                  {g.pass ? <IconCheck size={12} /> : <IconCircleX size={12} />}
                </span>
              )}
              <span style={{ color: d.text }}>{g.label || g.variableId}</span>
              <span style={{ color: d.textMuted }}>{`${g.metric} ${g.operator} ${g.target}`}</span>
              {g.evaluated && !g.pass && g.violatedAt != null && (
                <span style={{ color: d.danger }}>{`at t=${g.violatedAt}`}</span>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
