import { useState, useEffect } from 'react';
import ExecutePanel from './ExecutePanel.jsx';
import SensitivityPanel from './SensitivityPanel.jsx';
import ScenarioPanel from './ScenarioPanel.jsx';
import AIInsightsPanel from './AIInsightsPanel.jsx';
import FitToDataPanel from './FitToDataPanel.jsx';
import ModelTestsPanel from './ModelTestsPanel.jsx';
import LoopDominancePanel from './LoopDominancePanel.jsx';
import t from '../shared/tokens.js';
import { useTheme } from '../shared/ThemeContext.jsx';
import { getScenarios } from '../../db/models.js';
import { runnableScenarios } from './runScenario.js';
import { useMediaQuery } from '../shared/useMediaQuery.js';

const TABS = [
  { key: 'run', label: 'Run' },
  { key: 'sensitivity', label: 'Sensitivity' },
  { key: 'scenarios', label: 'Scenarios' },
  // Model Fit and Calibrate used to be two tabs over the same attached
  // data; one tab now runs the whole check → improve → re-check loop.
  { key: 'fit', label: 'Fit to data' },
  // The model's own test suite: stored expected values, checked against
  // every run. A goal says what must be true; a test says what the model
  // did, so a change that moves its behaviour is visible rather than
  // discovered later. Nothing in the field has this.
  { key: 'tests', label: 'Tests' },
  // Display label only -- 'Loops' collided with the Draw canvas's own
  // Loops panel (structure detection, always available, no run needed)
  // and, one level deeper, AI Insights' own inner "Loops" tab (LLM
  // narrative over this same dominance data). "Dominance" says what this
  // sub-tab actually computes (which loop drove the behavior, and when)
  // and leaves the Draw canvas's Loops panel as the sole thing still
  // called "Loops" in the app. Internal `key` stays 'loops' -- nothing
  // downstream (tab routing, LoopDominancePanel) needs to change.
  { key: 'loops', label: 'Dominance' },
  { key: 'ai', label: 'AI Insights' },
];

function SubTab({ label, active, onClick, d }) {
  return (
    <button
      onClick={onClick}
      style={{
        padding: '8px 16px', minHeight: '36px', boxSizing: 'border-box', border: 'none', background: 'none', cursor: 'pointer',
        fontSize: t.fontSize.sm, fontWeight: active ? t.fontWeight.semibold : t.fontWeight.normal,
        color: active ? d.accent : d.textMuted,
        borderBottom: active ? `2px solid ${d.accent}` : '2px solid transparent',
        marginBottom: '-1px', whiteSpace: 'nowrap', flexShrink: 0,
      }}
    >{label}</button>
  );
}

// Owns the state that's shared across the Run / Sensitivity / Scenarios /
// AI Insights sub-tabs — the latest sensitivity sweep and every successful
// scenario-comparison run. The completed simulation result itself
// (`simulationResult`/`onResult`) is owned by ModelDetail, not here — replay
// (scrubbing, sparklines) now renders directly on the Draw canvas instead of
// a separate tab, so the result needs to be visible there too, not just in
// this shell. See docs/decisions/ADR-010-canvas-replay.md.
export default function ExecuteShell({ model, modelId, validationErrors, userId, onChange, simulationResult, onResult, resultContext = null, onFocusVariable, zenMode, onZenModeChange, onBeforeRun, runComparison, onOpenRunHistory, viewOnly = false, onAdoptProposal, activeTab, onTabChange, stepRun, onStepRun, onOpenEvidence }) {
  const { C: d } = useTheme();
  const isMobile = useMediaQuery(`(max-width: ${t.breakpoints.mobile}px)`);
  const [localTab, setLocalTab] = useState('run');
  const tab = activeTab ?? localTab;
  const setTab = onTabChange || setLocalTab;
  const [sensitivityResults, setSensitivityResults] = useState(null);
  const [allRunResults, setAllRunResults] = useState([]);
  // 5B: an experiment the AI proposed in AI Insights, headed for its panel.
  // Switching tab and handing the payload down are separate steps because the
  // child only exists after the tab switch — it consumes the payload and
  // clears it (so a later manual visit starts clean).
  const [pendingSensitivity, setPendingSensitivity] = useState(null);
  const [pendingScenario, setPendingScenario] = useState(null);
  // The saved scenarios the Run tab can run on their own instead of the base
  // model. Loaded whenever the Run tab is shown, so a scenario just made in
  // the Scenarios tab is offered straight away. The choice lives here, not in
  // ExecutePanel, so it survives a visit to another sub-tab. A failed lookup
  // leaves the list empty: the Run tab still runs the base model.
  const [runScenarios, setRunScenarios] = useState([]);
  const [runScenarioId, setRunScenarioId] = useState(null);
  useEffect(() => {
    if (!modelId || tab !== 'run') return undefined;
    let cancelled = false;
    Promise.resolve()
      .then(() => getScenarios(modelId))
      .then(res => { if (!cancelled && !res?.error) setRunScenarios(runnableScenarios(res?.data)); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [modelId, tab]);
  function handleRunExperiment(p) {
    if (!p) return;
    if (p.kind === 'sensitivity') { setPendingSensitivity(p); setTab('sensitivity'); }
    else if (p.kind === 'scenario') { setPendingScenario(p); setTab('scenarios'); }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>
      {/* Wraps rather than horizontally scrolling on a narrow screen —
          same flexWrap pattern FormsEditor.jsx's Details sub-tabs use. */}
      {!zenMode && (
        <div
          data-testid="run-subtabs"
          style={isMobile
            // Phone: one swipeable row instead of a wrapped second line, with
            // the scrollbar hidden. Desktop keeps the wrapping row.
            ? { display: 'flex', flexWrap: 'nowrap', overflowX: 'auto', overflowY: 'hidden', scrollbarWidth: 'none', WebkitOverflowScrolling: 'touch', background: d.surfaceAlt, borderBottom: `1px solid ${d.border}`, paddingLeft: t.space.sm, flexShrink: 0 }
            : { display: 'flex', flexWrap: 'wrap', background: d.surfaceAlt, borderBottom: `1px solid ${d.border}`, paddingLeft: t.space.lg, flexShrink: 0 }}
        >
          {TABS.map(tb => (
            <SubTab key={tb.key} label={tb.label} active={tab === tb.key} onClick={() => setTab(tb.key)} d={d} />
          ))}
        </div>
      )}
      {/* overflowY: 'run' clips instead of scrolling here so ExecutePanel's
          own root can be the scroll owner instead (see its `height:'100%'`
          + conditional `overflowY`) -- Flow view needs a real bounded,
          non-scrolling ancestor for its canvas to fill via flex, matching
          how the Design tab's canvas fills the viewport. The other 4
          sub-tabs are untouched -- they still rely on this wrapper for
          their own scrolling, exactly as before. */}
      <div style={{ flex: 1, overflowY: tab === 'run' ? 'hidden' : 'auto', overflowX: 'hidden', WebkitOverflowScrolling: 'touch', minHeight: 0, background: d.bg }}>
        {tab === 'run' && <ExecutePanel model={model} validationErrors={validationErrors} userId={userId} onResult={onResult} simulationResult={simulationResult} resultContext={resultContext} onChange={onChange} onFocusVariable={onFocusVariable} zenMode={zenMode} onZenModeChange={onZenModeChange} onBeforeRun={onBeforeRun} runComparison={runComparison} viewOnly={viewOnly} onProposeValues={handleRunExperiment} scenarios={runScenarios} scenarioId={runScenarioId} onScenarioChange={setRunScenarioId} />}
        {tab === 'sensitivity' && <SensitivityPanel model={model} onResults={setSensitivityResults} initialExperiment={pendingSensitivity} onExperimentApplied={() => setPendingSensitivity(null)} />}
        {tab === 'scenarios' && <ScenarioPanel model={model} modelId={modelId} userId={userId} onResults={setAllRunResults} onOpenRunHistory={onOpenRunHistory} viewOnly={viewOnly} onAdoptProposal={onAdoptProposal} initialScenario={pendingScenario} onScenarioApplied={() => setPendingScenario(null)} />}
        {tab === 'fit' && <FitToDataPanel model={model} result={simulationResult} resultContext={resultContext} onChange={onChange} onResult={onResult} viewOnly={viewOnly} onAdopt={onAdoptProposal} onOpenEvidence={onOpenEvidence} />}
        {tab === 'tests' && <ModelTestsPanel model={model} onChange={onChange} result={simulationResult} resultContext={resultContext} />}
        {tab === 'loops' && <LoopDominancePanel model={model} result={simulationResult} onChange={onChange} />}
        {tab === 'ai' && <AIInsightsPanel model={model} result={simulationResult} sensitivityResults={sensitivityResults} allRunResults={allRunResults} onRunExperiment={handleRunExperiment} />}
      </div>
    </div>
  );
}
