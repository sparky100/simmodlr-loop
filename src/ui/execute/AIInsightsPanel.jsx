import { useState, useEffect } from 'react';
import { callLLM } from '../../llm/apiClient.js';
import { buildNarrativePrompt, buildLoopAnalysisPrompt, buildSensitivityPrompt, buildComparisonPrompt, buildResultsQueryPrompt, buildAnomalyPrompt, buildExperimentProposalsPrompt, parseExperimentProposals } from '../../llm/prompts.js';
import { detectLoops } from '../../engine/loops.js';
import { computeLoopDominance } from '../../engine/loopDominance.js';
import { fullLoopDominanceFor } from '../shared/useFullLoopAnalysis.js';
import { groupByDesignLoop } from '../../engine/loopDominanceSummary.js';
import { rankParameterSensitivity } from '../../engine/sensitivityRanking.js';
import { findAnomalies, explainAnomaly } from '../../llm/anomalyAnalysis.js';
import { resolveExperiments } from '../../llm/experimentProposals.js';
import t from '../shared/tokens.js';
import { useTheme } from '../shared/ThemeContext.jsx';
import Markdown from '../shared/Markdown.jsx';

// The narrative is told which loop drove which phase when that can be
// worked out; a model it can't score still gets a narrative. A full loop
// analysis the user ran on the Dominance page wins over the quick one: it
// scores loops through delays and works on models the quick one can't.
// On a subscripted model each element's copy of a loop is folded into one
// loop per Design loop, as the Dominance page shows them by default.
function safeDominance(model, result) {
  const full = fullLoopDominanceFor(result);
  if (full) return groupByDesignLoop(full);
  try { return groupByDesignLoop(computeLoopDominance(model, result)); } catch { return null; }
}

function Tab({ label, active, onClick, disabled, d }) {
  return (
    <button
      onClick={onClick} disabled={disabled}
      style={{
        padding: '10px 14px', minHeight: '40px', boxSizing: 'border-box', border: 'none', background: 'none', cursor: disabled ? 'default' : 'pointer',
        fontSize: t.fontSize.sm, fontWeight: active ? t.fontWeight.semibold : t.fontWeight.normal,
        color: disabled ? d.border : active ? d.accent : d.textMuted,
        borderBottom: active ? `2px solid ${d.accent}` : '2px solid transparent',
        whiteSpace: 'nowrap', flexShrink: 0,
      }}
    >{label}</button>
  );
}

function TextArea({ text, loading, error, d }) {
  if (loading) return <p style={{ color: d.textMuted, fontSize: t.fontSize.sm }}>Generating analysis…</p>;
  if (error) return <p style={{ color: d.danger, fontSize: t.fontSize.sm }}>Analysis unavailable. Try again.</p>;
  if (!text) return null;
  return <Markdown text={text} d={d} />;
}

export default function AIInsightsPanel({ model, result, sensitivityResults = null, allRunResults = [], onRunExperiment }) {
  const { C: d } = useTheme();
  const [activeTab, setActiveTab] = useState('Narrative');
  const [texts, setTexts] = useState({});
  const [loading, setLoading] = useState({});
  const [errors, setErrors] = useState({});
  const [question, setQuestion] = useState('');
  const [qaHistory, setQaHistory] = useState([]);
  const [compareA, setCompareA] = useState(0);
  const [compareB, setCompareB] = useState(1);
  // 5B: AI-proposed runnable experiments — { runnable, dropped } from
  // resolveExperiments, or null before the user asks for suggestions.
  const [experiments, setExperiments] = useState(null);

  // A previously generated insight describes a specific run's numbers — if
  // the user re-runs the simulation (a new `result` flows in), that old
  // text no longer matches what's on screen but nothing about it visually
  // says so. Clear it so each tab goes back to its "Generate…" prompt
  // instead of silently displaying a stale narrative next to fresh numbers.
  useEffect(() => {
    setTexts({});
    setErrors({});
    setQaHistory([]);
    setExperiments(null);
  }, [result]);

  const loops = detectLoops(model);
  const hasLoops = loops.reinforcing.length + loops.balancing.length > 0;
  // Deterministic, pre-AI: a stock gone negative or a goal the run missed.
  // Each gets its own "Explain" that sends just that anomaly's context.
  const anomalies = result ? findAnomalies(model, result) : [];

  async function generate(tab, prompt, maxTokens) {
    setLoading(l => ({ ...l, [tab]: true }));
    setErrors(e => ({ ...e, [tab]: null }));
    try {
      const text = await callLLM(prompt, maxTokens, { feature: 'results' });
      setTexts(tx => ({ ...tx, [tab]: text }));
    } catch (err) {
      setErrors(e => ({ ...e, [tab]: err.message }));
    } finally {
      setLoading(l => ({ ...l, [tab]: false }));
    }
  }

  async function handleAsk() {
    if (!question.trim() || !result) return;
    const q = question.trim();
    setQuestion('');
    setLoading(l => ({ ...l, Ask: true }));
    try {
      const text = await callLLM(buildResultsQueryPrompt(model, result, q), 450, { feature: 'ask_model' });
      setQaHistory(h => [...h, { q, a: text }]);
    } catch (_) {
      setQaHistory(h => [...h, { q, a: 'Unable to answer. Please try again.' }]);
    } finally {
      setLoading(l => ({ ...l, Ask: false }));
    }
  }

  // result.meta is the config the engine actually ran with (stopTime, dt,
  // integrationMethod, ...) — prefer it over model.experimentDefaults,
  // which reflects the model's CURRENT settings and can have since drifted
  // from what produced this result (a scenario/slider run with parameter
  // overrides, or the user tweaking settings after running). Falling back
  // to experimentDefaults only covers the "no result yet" case.
  const config = result?.meta || model.experimentDefaults || {};
  const btnStyle = { marginBottom: t.space.md, padding: '6px 14px', border: `1px solid ${d.border}`, borderRadius: t.radius.md, background: 'none', cursor: 'pointer', fontSize: t.fontSize.sm, color: d.text };
  const selectStyle = { padding: '7px 8px', minHeight: '34px', maxWidth: '100%', width: 'min(220px, 100%)', border: `1px solid ${d.border}`, borderRadius: t.radius.md, fontSize: t.fontSize.sm, background: d.inputBg, color: d.text };

  // 5B: ask for experiment proposals, then resolve them against THIS model —
  // the AI returns names and numbers, resolveExperiments maps names to ids
  // and drops anything naming a variable the model doesn't have, so only
  // genuinely runnable experiments reach the Run buttons.
  async function handleSuggestExperiments() {
    if (!result) return;
    setLoading(l => ({ ...l, Experiments: true }));
    setErrors(e => ({ ...e, Experiments: null }));
    try {
      const text = await callLLM(buildExperimentProposalsPrompt(model, result), 600, { feature: 'results' });
      setExperiments(resolveExperiments(model, parseExperimentProposals(text)));
    } catch (err) {
      setErrors(e => ({ ...e, Experiments: err.message }));
    } finally {
      setLoading(l => ({ ...l, Experiments: false }));
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', fontFamily: t.fontFamily }}>
      {/* Wraps rather than horizontally scrolling — same flexWrap pattern
          FormsEditor.jsx's Details sub-tabs use. */}
      <div style={{ display: 'flex', flexWrap: 'wrap', borderBottom: `1px solid ${d.border}`, flexShrink: 0 }}>
        <Tab label="Narrative" active={activeTab === 'Narrative'} onClick={() => setActiveTab('Narrative')} disabled={!result} d={d} />
        {/* Display label only ("Dominance", not "Loops") -- the internal
            activeTab/texts/loading/errors key stays 'Loops' unchanged.
            Mirrors "Compare Scenarios" below: the old bare "Loops" label
            collided with both the Draw canvas's own Loops panel (structure
            detection, no run needed) and the Run tab's own "Loops" sub-tab,
            itself renamed to "Dominance" for the same reason -- this tab is
            an LLM narrative over that same dominance data, so matching its
            name keeps the two obviously connected instead of coincidentally
            homonymous. */}
        <Tab label="Dominance" active={activeTab === 'Loops'} onClick={() => setActiveTab('Loops')} disabled={!result || !hasLoops} d={d} />
        <Tab label="Sensitivity" active={activeTab === 'Sensitivity'} onClick={() => setActiveTab('Sensitivity')} disabled={!sensitivityResults} d={d} />
        {/* Display label only ("Compare Scenarios", not "Compare") — the
            internal activeTab value stays 'Compare' unchanged. This tab is
            narrower than it sounds: an LLM narrative over Scenario batch
            results specifically (allRunResults, populated only from
            ScenarioPanel's onResults), not Run History — its old bare
            "Compare" label collided in name with RunControls' "Compare vs.
            previous run" and RunComparisonPicker's "Compare saved runs ▾",
            which are both broader, different mechanisms. */}
        <Tab label="Compare Scenarios" active={activeTab === 'Compare'} onClick={() => setActiveTab('Compare')} disabled={allRunResults.length < 2} d={d} />
        <Tab label="Ask" active={activeTab === 'Ask'} onClick={() => setActiveTab('Ask')} disabled={!result} d={d} />
      </div>
      <div style={{ flex: 1, overflowY: 'auto', padding: t.page.gutter }}>
        {activeTab === 'Narrative' && (
          <div>
            {anomalies.length > 0 && (
              <div style={{ marginBottom: t.space.lg, border: `1px solid ${d.border}`, borderRadius: t.radius.md, padding: t.space.md, background: d.surface }}>
                <p style={{ fontSize: t.fontSize.xs, color: d.textMuted, marginBottom: t.space.sm }}>
                  {anomalies.length === 1 ? '1 thing to check in this run' : `${anomalies.length} things to check in this run`}
                </p>
                {anomalies.map(a => {
                  const key = `Anomaly:${a.id}`;
                  return (
                    <div key={a.id} style={{ marginBottom: t.space.sm }}>
                      <div style={{ display: 'flex', gap: t.space.sm, alignItems: 'baseline', flexWrap: 'wrap' }}>
                        <span style={{ fontSize: t.fontSize.sm, color: a.kind === 'negative-stock' ? d.warning : d.text }}>{a.title}</span>
                        <button
                          onClick={() => generate(key, buildAnomalyPrompt(model, result, a, explainAnomaly(model, result, a)), 450)}
                          disabled={loading[key]}
                          style={{ ...btnStyle, marginBottom: 0, padding: '3px 10px', fontSize: t.fontSize.xs }}
                        >{loading[key] ? 'Explaining…' : texts[key] ? 'Regenerate' : 'Explain'}</button>
                      </div>
                      <p style={{ fontSize: t.fontSize.xs, color: d.textMuted, margin: '2px 0 0' }}>{a.detail}</p>
                      <TextArea text={texts[key]} loading={loading[key]} error={errors[key]} d={d} />
                    </div>
                  );
                })}
              </div>
            )}
            <button
              onClick={() => generate('Narrative', buildNarrativePrompt(model, config, result, { loopDominance: safeDominance(model, result) }), 600)}
              disabled={loading.Narrative}
              style={btnStyle}
            >{loading.Narrative ? 'Generating…' : texts.Narrative ? 'Regenerate' : 'Generate Narrative'}</button>
            <TextArea text={texts.Narrative} loading={loading.Narrative} error={errors.Narrative} d={d} />

            {/* 5B: runnable next steps. The AI proposes; each Run button hands
                the resolved experiment to ExecuteShell, which switches to the
                right panel and prefills it. */}
            {onRunExperiment && (
              <div style={{ marginTop: t.space.lg, border: `1px solid ${d.border}`, borderRadius: t.radius.md, padding: t.space.md, background: d.surface }}>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: t.space.sm, flexWrap: 'wrap' }}>
                  <span style={{ fontSize: t.fontSize.sm, fontWeight: t.fontWeight.semibold, color: d.text }}>Experiments to run next</span>
                  <button
                    onClick={handleSuggestExperiments}
                    disabled={loading.Experiments}
                    style={{ ...btnStyle, marginBottom: 0, padding: '3px 10px', fontSize: t.fontSize.xs }}
                  >{loading.Experiments ? 'Thinking…' : experiments ? 'Regenerate' : 'Suggest experiments'}</button>
                </div>
                {errors.Experiments && <p style={{ color: d.danger, fontSize: t.fontSize.xs, margin: `${t.space.sm} 0 0` }}>Couldn't get suggestions. Try again.</p>}
                {experiments && experiments.runnable.length === 0 && experiments.dropped.length === 0 && (
                  <p style={{ color: d.textMuted, fontSize: t.fontSize.xs, margin: `${t.space.sm} 0 0` }}>No experiments suggested. Try again.</p>
                )}
                {experiments && experiments.runnable.map((p, i) => (
                  <div key={i} style={{ marginTop: t.space.md }}>
                    <div style={{ display: 'flex', gap: t.space.sm, alignItems: 'baseline', flexWrap: 'wrap' }}>
                      <span style={{ fontSize: t.fontSize.sm, color: d.text }}>{p.title || (p.kind === 'sensitivity' ? 'Sensitivity sweep' : 'Scenario')}</span>
                      <span style={{ fontSize: '10px', color: d.textMuted, textTransform: 'uppercase', letterSpacing: '0.04em' }}>{p.kind === 'sensitivity' ? 'Sensitivity' : 'Scenario'}</span>
                      <button
                        onClick={() => onRunExperiment(p)}
                        style={{ marginLeft: 'auto', padding: '3px 10px', border: `1px solid ${d.accent}`, borderRadius: t.radius.md, background: 'none', color: d.accent, cursor: 'pointer', fontSize: t.fontSize.xs }}
                      >Set up & run →</button>
                    </div>
                    {p.why && <p style={{ fontSize: t.fontSize.xs, color: d.textMuted, margin: '2px 0 0' }}>{p.why}</p>}
                    <p style={{ fontSize: t.fontSize.xs, color: d.textMuted, margin: '2px 0 0' }}>
                      {p.kind === 'sensitivity'
                        ? `Sweep ${p.parameterName} over ${p.min}–${p.max}, watching ${p.outputName}.`
                        : `${p.name}: ${p.overrides.map(o => `${o.name} = ${o.value}`).join(', ')}.`}
                    </p>
                  </div>
                ))}
                {experiments && experiments.dropped.map((dr, i) => (
                  <p key={i} style={{ fontSize: t.fontSize.xs, color: d.textMuted, margin: `${t.space.sm} 0 0`, fontStyle: 'italic' }}>
                    {`Skipped "${dr.proposal?.title || dr.proposal?.kind || 'experiment'}" — ${dr.reason}.`}
                  </p>
                ))}
              </div>
            )}
          </div>
        )}
        {activeTab === 'Loops' && (
          <div>
            {!hasLoops && <p style={{ color: d.textMuted, fontSize: t.fontSize.sm }}>No feedback loops detected in this model.</p>}
            {hasLoops && (
              <div>
                <button
                  // 4I (FN-29): ground the prompt in 4G's own dominance
                  // shares for THIS result, computed fresh here (cheap,
                  // one-off, and result-specific — see analysisGrounding.js
                  // for why this isn't computed inside the grounding
                  // builder itself).
                  onClick={() => generate('Loops', buildLoopAnalysisPrompt(model, result, { loopDominance: safeDominance(model, result) }), 650)}
                  disabled={loading.Loops}
                  style={btnStyle}
                >{loading.Loops ? 'Analysing…' : texts.Loops ? 'Regenerate' : 'Analyse Dominance'}</button>
                <p style={{ fontSize: t.fontSize.xs, color: d.textMuted, margin: `0 0 ${t.space.sm}` }}>
                  {fullLoopDominanceFor(result)
                    ? 'Uses the full loop analysis you ran on the Dominance tab.'
                    : 'Uses the quick loop analysis. Run a full loop analysis on the Dominance tab first to explain loops through delays, or a model too large for the quick one.'}
                </p>
                <TextArea text={texts.Loops} loading={loading.Loops} error={errors.Loops} d={d} />
              </div>
            )}
          </div>
        )}
        {activeTab === 'Sensitivity' && (
          <div>
            {!sensitivityResults ? (
              <p style={{ color: d.textMuted, fontSize: t.fontSize.sm }}>Run a sensitivity analysis first.</p>
            ) : (
              <div>
                <p style={{ fontSize: t.fontSize.xs, color: d.textMuted, marginBottom: t.space.sm }}>
                  {sensitivityResults.isMonteCarlo ? (
                    `Monte Carlo · ${sensitivityResults.nRuns} runs · ${sensitivityResults.paramSpecs.map(p => p.name).join(', ')} · Output: ${sensitivityResults.outputName}`
                  ) : (
                    <>
                      {`Parameter: ${sensitivityResults.parameterName} · Range: ${sensitivityResults.min}–${sensitivityResults.max}`}
                      {sensitivityResults.parameterBName && ` · Parameter B: ${sensitivityResults.parameterBName} · Range B: ${sensitivityResults.minB}–${sensitivityResults.maxB}`}
                      {` · Output: ${sensitivityResults.outputName}`}
                    </>
                  )}
                </p>
                <button
                  // 4I (FN-29): ground the prompt in 4F's own tornado
                  // ranking when this was a Monte Carlo sweep with its
                  // structural draws available (SensitivityPanel.jsx's
                  // onResults passes them through for exactly this).
                  onClick={() => generate('Sensitivity', buildSensitivityPrompt(model, result, sensitivityResults, sensitivityResults.isMonteCarlo && sensitivityResults.draws
                    ? { sensitivityRanking: rankParameterSensitivity(sensitivityResults.paramSpecs, sensitivityResults.draws, sensitivityResults.results, sensitivityResults.outputId, 'final', sensitivityResults.outputElement || null) }
                    : {}), 500)}
                  disabled={loading.Sensitivity}
                  style={btnStyle}
                >{loading.Sensitivity ? 'Analysing…' : texts.Sensitivity ? 'Regenerate' : 'Analyse Sensitivity'}</button>
                <TextArea text={texts.Sensitivity} loading={loading.Sensitivity} error={errors.Sensitivity} d={d} />
              </div>
            )}
          </div>
        )}
        {activeTab === 'Compare' && (
          <div>
            {allRunResults.length < 2 ? (
              <p style={{ color: d.textMuted, fontSize: t.fontSize.sm }}>Run at least two scenarios to compare.</p>
            ) : (
              <div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: t.space.sm, marginBottom: t.space.md }}>
                  <select value={compareA} onChange={e => setCompareA(Number(e.target.value))} style={selectStyle}>
                    {allRunResults.map((r, i) => <option key={i} value={i}>{r.run_label}</option>)}
                  </select>
                  <span style={{ alignSelf: 'center', color: d.textMuted, fontSize: t.fontSize.sm }}>vs.</span>
                  <select value={compareB} onChange={e => setCompareB(Number(e.target.value))} style={selectStyle}>
                    {allRunResults.map((r, i) => <option key={i} value={i}>{r.run_label}</option>)}
                  </select>
                </div>
                <button
                  onClick={() => generate('Compare', buildComparisonPrompt(model.name, allRunResults[compareA], allRunResults[compareB], model), 500)}
                  disabled={loading.Compare || compareA === compareB}
                  style={btnStyle}
                >{loading.Compare ? 'Comparing…' : texts.Compare ? 'Regenerate' : 'Compare Runs'}</button>
                {compareA === compareB && <p style={{ color: d.warning, fontSize: t.fontSize.xs, marginBottom: t.space.sm }}>Choose two different runs to compare.</p>}
                <TextArea text={texts.Compare} loading={loading.Compare} error={errors.Compare} d={d} />
              </div>
            )}
          </div>
        )}
        {activeTab === 'Ask' && (
          <div>
            {qaHistory.map((item, i) => (
              <div key={i} style={{ marginBottom: t.space.md }}>
                <p style={{ fontWeight: t.fontWeight.medium, fontSize: t.fontSize.sm, color: d.accent }}>{item.q}</p>
                <Markdown text={item.a} d={d} style={{ marginLeft: '12px' }} />
              </div>
            ))}
            <div style={{ display: 'flex', gap: t.space.sm }}>
              <input
                type="text" value={question} onChange={e => setQuestion(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && handleAsk()}
                placeholder="Ask a question about this run…"
                style={{ flex: 1, padding: '7px 10px', border: `1px solid ${d.border}`, borderRadius: t.radius.md, fontSize: t.fontSize.sm, background: d.inputBg, color: d.text }}
              />
              <button
                onClick={handleAsk} disabled={loading.Ask || !question.trim()}
                style={{ padding: '7px 14px', background: d.accent, color: d.accentText, border: 'none', borderRadius: t.radius.md, cursor: 'pointer', fontSize: t.fontSize.sm }}
              >{loading.Ask ? '…' : 'Ask'}</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
