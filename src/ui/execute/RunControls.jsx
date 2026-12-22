import { Fragment, useState } from 'react';
import ValidationPanel from '../shared/ValidationPanel.jsx';
import RunComparisonPicker from './RunComparisonPicker.jsx';
import t from '../shared/tokens.js';
import { useTheme } from '../shared/ThemeContext.jsx';
import { IconSave, IconMenu, IconGear, IconAlertTriangle, IconCheck } from '../shared/Icon.jsx';
import { progressText, heavyRunHint } from './runTime.js';

// 4E: Reality Checks reuses the alert-triangle glyph (no dedicated icon in
// Icon.jsx) — fitting for "stress-test the model at its edges", and
// distinguished from the validation-error use of the same glyph by label.
const IconRealityChecks = IconAlertTriangle;

// Sliders glyph for the Parameters toggle — no dedicated icon in
// Icon.jsx, and it's used nowhere else, so it stays local like
// IconRealityChecks above.
function IconSliders({ size = 12 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true" style={{ flexShrink: 0 }}>
      <line x1="2" y1="5" x2="14" y2="5" />
      <circle cx="10.5" cy="5" r="1.7" fill="currentColor" stroke="none" />
      <line x1="2" y1="11" x2="14" y2="11" />
      <circle cx="5.5" cy="11" r="1.7" fill="currentColor" stroke="none" />
    </svg>
  );
}

// The top control row: run/cancel, validation summary, settings/goals
// toggles (collapsed into a hamburger menu on mobile), the slider-run save
// prompt, seed display, baseline overlay toggle, and — once a result exists —
// the results-view switcher (Overlay / Per variable / Data / Diagram).

// UX-11: "Table" and "Flow" collided with the Design tab's Table sub-tab
// (since renamed "Edit") and the Flow variable kind respectively. Display labels only — `view`
// state, onViewChange, and every `view === 'Table'|'Flow'` comparison
// elsewhere (ExecutePanel.jsx, ResultsSummaryPanel.jsx) keep the original
// values as their stable id, unaffected by this rename.
const VIEW_LABELS = {
  'Per variable': 'Per variable',
  Overlay: 'Overlay',
  Table: 'Raw data',
  Flow: 'Diagram',
  Statement: 'Data table',
};
export default function RunControls({
  status, onRun, onCancel, validationErrors,
  // Saved scenarios the run can use instead of the base model, the chosen
  // one's id (null = the base model) and the setter. No scenarios, no picker.
  scenarios = [], scenarioId = null, onScenarioChange,
  // progress: the running run's { done, total, elapsedMs } (useSimulation);
  // costNote: runCostNote() for the current settings, for the long-run hint.
  progress, costNote,
  isMobile,
  showSettings, onToggleSettings,
  showRealityChecks, onToggleRealityChecks,
  showSliders, onToggleSliders,
  canSaveRun, onSaveRun, runSaved,
  canProposeValues = false, onProposeValues,
  resolvedSeed,
  hasBaseline, showBaseline, onShowBaselineChange,
  // 4A: additional saved-run comparisons, alongside the existing baseline
  // toggle — modelId gates rendering (RunComparisonPicker needs it to fetch
  // the run list; undefined/no modelId means an unsaved model, nothing to
  // compare against yet).
  modelId, comparisonIds, onToggleComparison,
  showViewToggle, view, onViewChange, viewOptions,
  // Phone only: extra controls (Run report, time-axis toggle) that share the
  // view-mode row, which scrolls sideways instead of wrapping.
  phoneExtras = null,
}) {
  const { C: d } = useTheme();
  const [showMenu, setShowMenu] = useState(false);
  const chosenScenario = scenarios.find(s => s.id === scenarioId) || null;

  // Compare saved runs (with its "Previous run" preset). The desktop toolbar
  // shows it inline; a phone moves it into the menu.
  const compareNode = ((modelId && comparisonIds) || onShowBaselineChange) ? (

        <RunComparisonPicker
          modelId={modelId} selectedIds={comparisonIds ?? new Set()} onToggle={onToggleComparison}
          preset={onShowBaselineChange ? {
            label: 'Previous run',
            checked: !!showBaseline,
            disabled: !hasBaseline,
            title: hasBaseline ? "Overlay the previous run's result on the chart for comparison." : 'Run the model again to compare this result against the one before it.',
            onToggle: onShowBaselineChange,
          } : undefined}
        />
  ) : null;

  if (isMobile) {
    // Phone: one compact main row (Run & Save, scenario picker, Valid, menu);
    // everything else wraps beneath it and takes no room when it is empty.
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: t.space.sm, marginBottom: t.space.sm }}>
        <div data-testid="run-main-row" style={{ display: 'flex', flexWrap: 'nowrap', alignItems: 'center', gap: t.space.sm }}>
      <button
        onClick={status === 'running' ? onCancel : onRun}
        disabled={validationErrors.length > 0 && status !== 'running'}
        title={
          validationErrors.length > 0 ? 'Fix validation errors before running.'
          : status === 'running' ? undefined
          : chosenScenario ? `Runs the scenario "${chosenScenario.name}" (the model with its values) and automatically saves the result to Run History.`
          : 'Runs the model with its saved settings and automatically saves the result to Run History.'
        }
        style={{
          padding: '9px 14px', flexShrink: 0, whiteSpace: 'nowrap', background: status === 'running' ? d.danger : d.accent,
          color: status === 'running' ? '#fff' : d.accentText, border: 'none', borderRadius: t.radius.md, cursor: 'pointer',
          fontWeight: t.fontWeight.semibold, fontSize: t.fontSize.base,
          opacity: validationErrors.length > 0 && status !== 'running' ? 0.5 : 1,
        }}
      >{status === 'running' ? '⏹ Running…' : '▶ Run & Save'}</button>
      {scenarios.length > 0 && onScenarioChange && (
        <label style={{ display: 'flex', alignItems: 'center', flex: '1 1 0', minWidth: 0, fontSize: t.fontSize.xs, color: d.textMuted }}>
          <select
            aria-label="Scenario to run"
            value={chosenScenario ? String(chosenScenario.id) : ''}
            disabled={status === 'running'}
            onChange={e => {
              const picked = scenarios.find(s => String(s.id) === e.target.value);
              onScenarioChange(picked ? picked.id : null);
            }}
            title={chosenScenario?.description || 'Run the base model, or one of its saved scenarios.'}
            style={{ padding: '6px 8px', minHeight: '32px', width: '100%', minWidth: 0, border: `1px solid ${chosenScenario ? d.accent : d.border}`, borderRadius: t.radius.md, background: d.inputBg, color: d.text, fontSize: t.fontSize.xs }}
          >
            <option value="">Base model</option>
            {scenarios.map(s => <option key={s.id} value={String(s.id)}>{s.name}</option>)}
          </select>
        </label>
      )}
      <span style={{ marginLeft: 'auto', flexShrink: 0, display: 'flex' }}><ValidationPanel errors={validationErrors} warnings={[]} compact /></span>
        <Fragment>
          <div style={{ position: 'relative', flexShrink: 0 }}>
            <button
              onClick={() => setShowMenu(m => !m)}
              aria-label="Menu"
              style={{ padding: '7px 12px', minHeight: '32px', border: `1px solid ${d.border}`, borderRadius: t.radius.md, background: 'none', color: d.textMuted, cursor: 'pointer', display: 'flex', alignItems: 'center' }}
            ><IconMenu size={13} /></button>
            {showMenu && (
              <div style={{ position: 'absolute', top: '100%', right: 0, zIndex: 20, background: d.surfaceAlt, border: `1px solid ${d.border}`, borderRadius: t.radius.md, boxShadow: t.shadow.lg, padding: t.space.xs, display: 'flex', flexDirection: 'column', gap: '2px' }}>
                <button
                  onClick={() => { onToggleSettings(); setShowMenu(false); }}
                  style={{ padding: '6px 12px', border: 'none', borderRadius: t.radius.sm, background: showSettings ? d.accent + '18' : 'none', color: showSettings ? d.accent : d.text, cursor: 'pointer', fontSize: t.fontSize.xs, textAlign: 'left', display: 'flex', alignItems: 'center', gap: '4px' }}
                ><IconGear size={12} />Settings</button>
                <button
                  onClick={() => { onToggleSliders(); setShowMenu(false); }}
                  style={{ padding: '6px 12px', border: 'none', borderRadius: t.radius.sm, background: showSliders ? d.accent + '18' : 'none', color: showSliders ? d.accent : d.text, cursor: 'pointer', fontSize: t.fontSize.xs, textAlign: 'left', display: 'flex', alignItems: 'center', gap: '4px' }}
                  title='Adjust parameters to preview — click "Save this preview" to keep a result.'
                ><IconSliders size={12} />Parameters</button>
                <button
                  onClick={() => { onToggleRealityChecks(); setShowMenu(false); }}
                  style={{ padding: '6px 12px', border: 'none', borderRadius: t.radius.sm, background: showRealityChecks ? d.accent + '18' : 'none', color: showRealityChecks ? d.accent : d.text, cursor: 'pointer', fontSize: t.fontSize.xs, textAlign: 'left' }}
                ><IconRealityChecks size={12} style={{ marginRight: 4 }} />Reality Checks</button>
                {/* Seed and Compare saved runs live in this menu on a phone, so
                    the main row stays on one line. */}
                {resolvedSeed !== null && <span style={{ padding: '6px 12px', fontSize: t.fontSize.xs, color: d.textMuted }}>{`Seed: ${resolvedSeed}`}</span>}
                {compareNode && <div style={{ padding: '4px 8px' }}>{compareNode}</div>}
              </div>
            )}
          </div>
        </Fragment>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: t.space.sm }}>
      {status === 'running' && progressText(progress) && (
        <span role="status" style={{ display: 'flex', alignItems: 'center', gap: t.space.sm, fontSize: t.fontSize.xs, color: d.textMuted }}>
          <span aria-hidden="true" style={{ width: 80, height: 4, borderRadius: 2, background: d.border, overflow: 'hidden', flexShrink: 0 }}>
            <span style={{ display: 'block', height: '100%', width: `${Math.round(100 * progress.done / progress.total)}%`, background: d.accent }} />
          </span>
          {progressText(progress)}
        </span>
      )}
      {status !== 'running' && heavyRunHint(costNote) && (
        <span title={costNote.text} style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: t.fontSize.xs, color: d.warning }}>
          <IconAlertTriangle size={12} />{heavyRunHint(costNote)}
        </span>
      )}
      {/* Save prompt for slider runs — distinct from "Run & Save" above:
          dragging a Live Parameter Slider triggers a debounced preview run
          that is deliberately NOT auto-saved (so idle slider-dragging
          doesn't flood Run History), so this button only appears after one,
          as the opt-in way to keep that specific result. */}
      {canSaveRun && (
        <button
          onClick={onSaveRun}
          title="Slider previews aren't saved automatically — click to keep this result in Run History."
          style={{ padding: '7px 12px', minHeight: '32px', border: `1px solid ${d.accent}44`, borderRadius: t.radius.md, background: d.accent + '14', color: d.accent, cursor: 'pointer', fontSize: t.fontSize.xs, fontWeight: t.fontWeight.semibold }}
        ><IconSave size={12} style={{ marginRight: 4 }} />Save this preview</button>
      )}
      {/* ADR-046: someone who cannot change the model can suggest these slider
          values to its owner, with a reason, instead. */}
      {canProposeValues && (
        <button
          onClick={onProposeValues}
          title="Suggest these parameter values to the model's owner, with your reason."
          style={{ padding: '7px 12px', minHeight: '32px', border: `1px solid ${d.accent}44`, borderRadius: t.radius.md, background: 'none', color: d.accent, cursor: 'pointer', fontSize: t.fontSize.xs, fontWeight: t.fontWeight.semibold }}
        >Propose these values</button>
      )}
      {runSaved === 'saved' && <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: t.fontSize.xs, color: d.success, fontWeight: t.fontWeight.medium }}><IconCheck size={12} />Run saved</span>}
      {runSaved === 'error' && <span title="The run finished but couldn't be written to Run History — check your connection and try again." style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: t.fontSize.xs, color: d.danger, fontWeight: t.fontWeight.medium }}><IconAlertTriangle size={12} />Couldn't save run</span>}
      {showViewToggle && (
        // One sideways-scrolling row: view modes, then Run report and the
        // time-axis toggle, so a phone spends one row on them, not three.
        <div data-testid="run-view-row" style={{ display: 'flex', flexWrap: 'nowrap', alignItems: 'center', gap: '4px', overflowX: 'auto', scrollbarWidth: 'none', WebkitOverflowScrolling: 'touch' }}>
          {viewOptions.map(v => (
            <button
              key={v} onClick={() => onViewChange(v)}
              style={{
                padding: '7px 12px', minHeight: '32px', border: `1px solid ${d.border}`, borderRadius: t.radius.md, flexShrink: 0, whiteSpace: 'nowrap',
                background: view === v ? d.accent : 'none', color: view === v ? d.accentText : d.textMuted,
                cursor: 'pointer', fontSize: t.fontSize.xs,
              }}
            >{VIEW_LABELS[v] || v}</button>
          ))}
          {/* Own non-shrinking box: the report menu and the time toggle are
              flex children that would otherwise squeeze and overlap. */}
          {phoneExtras && <div data-testid="run-view-extras" style={{ display: 'flex', flexShrink: 0, alignItems: 'center', gap: '4px', whiteSpace: 'nowrap' }}>{phoneExtras}</div>}
        </div>
      )}
        </div>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: t.space.lg, marginBottom: t.space.md }}>
      <button
        onClick={status === 'running' ? onCancel : onRun}
        disabled={validationErrors.length > 0 && status !== 'running'}
        title={
          validationErrors.length > 0 ? 'Fix validation errors before running.'
          : status === 'running' ? undefined
          : chosenScenario ? `Runs the scenario "${chosenScenario.name}" (the model with its values) and automatically saves the result to Run History.`
          : 'Runs the model with its saved settings and automatically saves the result to Run History.'
        }
        style={{
          padding: '9px 20px', background: status === 'running' ? d.danger : d.accent,
          color: status === 'running' ? '#fff' : d.accentText, border: 'none', borderRadius: t.radius.md, cursor: 'pointer',
          fontWeight: t.fontWeight.semibold, fontSize: t.fontSize.base,
          opacity: validationErrors.length > 0 && status !== 'running' ? 0.5 : 1,
        }}
      >{status === 'running' ? '⏹ Running…' : '▶ Run & Save'}</button>
      {scenarios.length > 0 && onScenarioChange && (
        <label style={{ display: 'flex', alignItems: 'center', gap: t.space.xs, fontSize: t.fontSize.xs, color: d.textMuted }}>
          Run
          <select
            aria-label="Scenario to run"
            value={chosenScenario ? String(chosenScenario.id) : ''}
            disabled={status === 'running'}
            onChange={e => {
              const picked = scenarios.find(s => String(s.id) === e.target.value);
              onScenarioChange(picked ? picked.id : null);
            }}
            title={chosenScenario?.description || 'Run the base model, or one of its saved scenarios.'}
            style={{ padding: '6px 8px', minHeight: '32px', maxWidth: '16rem', border: `1px solid ${chosenScenario ? d.accent : d.border}`, borderRadius: t.radius.md, background: d.inputBg, color: d.text, fontSize: t.fontSize.xs }}
          >
            <option value="">Base model</option>
            {scenarios.map(s => <option key={s.id} value={String(s.id)}>{s.name}</option>)}
          </select>
        </label>
      )}
      {status === 'running' && progressText(progress) && (
        <span role="status" style={{ display: 'flex', alignItems: 'center', gap: t.space.sm, fontSize: t.fontSize.xs, color: d.textMuted }}>
          <span aria-hidden="true" style={{ width: 80, height: 4, borderRadius: 2, background: d.border, overflow: 'hidden', flexShrink: 0 }}>
            <span style={{ display: 'block', height: '100%', width: `${Math.round(100 * progress.done / progress.total)}%`, background: d.accent }} />
          </span>
          {progressText(progress)}
        </span>
      )}
      {status !== 'running' && heavyRunHint(costNote) && (
        <span title={costNote.text} style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: t.fontSize.xs, color: d.warning }}>
          <IconAlertTriangle size={12} />{heavyRunHint(costNote)}
        </span>
      )}
      <ValidationPanel errors={validationErrors} warnings={[]} compact />
        <Fragment>
          <button
            onClick={onToggleSettings}
            style={{ padding: '7px 12px', minHeight: '32px', border: `1px solid ${d.border}`, borderRadius: t.radius.md, background: showSettings ? d.accent : 'none', color: showSettings ? d.accentText : d.textMuted, cursor: 'pointer', fontSize: t.fontSize.xs, display: 'flex', alignItems: 'center', gap: '4px' }}
          ><IconGear size={12} />Settings</button>
          <button
            onClick={onToggleSliders}
            aria-expanded={!!showSliders}
            title='Adjust parameters to preview — click "Save this preview" to keep a result.'
            style={{ padding: '7px 12px', minHeight: '32px', border: `1px solid ${d.border}`, borderRadius: t.radius.md, background: showSliders ? d.accent : 'none', color: showSliders ? d.accentText : d.textMuted, cursor: 'pointer', fontSize: t.fontSize.xs, display: 'flex', alignItems: 'center', gap: '4px' }}
          ><IconSliders size={12} />Parameters</button>
          <button
            onClick={onToggleRealityChecks}
            style={{ padding: '7px 12px', minHeight: '32px', border: `1px solid ${d.border}`, borderRadius: t.radius.md, background: showRealityChecks ? d.accent : 'none', color: showRealityChecks ? d.accentText : d.textMuted, cursor: 'pointer', fontSize: t.fontSize.xs }}
          ><IconRealityChecks size={12} style={{ marginRight: 4 }} />Reality Checks</button>
        </Fragment>
      {/* Save prompt for slider runs — distinct from "Run & Save" above:
          dragging a Live Parameter Slider triggers a debounced preview run
          that is deliberately NOT auto-saved (so idle slider-dragging
          doesn't flood Run History), so this button only appears after one,
          as the opt-in way to keep that specific result. */}
      {canSaveRun && (
        <button
          onClick={onSaveRun}
          title="Slider previews aren't saved automatically — click to keep this result in Run History."
          style={{ padding: '7px 12px', minHeight: '32px', border: `1px solid ${d.accent}44`, borderRadius: t.radius.md, background: d.accent + '14', color: d.accent, cursor: 'pointer', fontSize: t.fontSize.xs, fontWeight: t.fontWeight.semibold }}
        ><IconSave size={12} style={{ marginRight: 4 }} />Save this preview</button>
      )}
      {/* ADR-046: someone who cannot change the model can suggest these slider
          values to its owner, with a reason, instead. */}
      {canProposeValues && (
        <button
          onClick={onProposeValues}
          title="Suggest these parameter values to the model's owner, with your reason."
          style={{ padding: '7px 12px', minHeight: '32px', border: `1px solid ${d.accent}44`, borderRadius: t.radius.md, background: 'none', color: d.accent, cursor: 'pointer', fontSize: t.fontSize.xs, fontWeight: t.fontWeight.semibold }}
        >Propose these values</button>
      )}
      {runSaved === 'saved' && <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: t.fontSize.xs, color: d.success, fontWeight: t.fontWeight.medium }}><IconCheck size={12} />Run saved</span>}
      {runSaved === 'error' && <span title="The run finished but couldn't be written to Run History — check your connection and try again." style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: t.fontSize.xs, color: d.danger, fontWeight: t.fontWeight.medium }}><IconAlertTriangle size={12} />Couldn't save run</span>}
      {resolvedSeed !== null && <span style={{ fontSize: t.fontSize.xs, color: d.textMuted }}>{`Seed: ${resolvedSeed}`}</span>}
      {/* Every way of comparing now lives behind the one picker: the
          in-memory "Previous run" baseline (which used to be a standalone
          "Compare vs. previous run" checkbox here) rides along as the
          picker's pinned preset row, above the saved-run list. Rendered
          whenever EITHER half's props are supplied, so the previous-run
          affordance stays discoverable-but-disabled before a second run
          exists — the same "disabled, not hidden" rule the old standalone
          checkbox followed, one level down. */}
      {((modelId && comparisonIds) || onShowBaselineChange) && (
        <RunComparisonPicker
          modelId={modelId} selectedIds={comparisonIds ?? new Set()} onToggle={onToggleComparison}
          preset={onShowBaselineChange ? {
            label: 'Previous run',
            checked: !!showBaseline,
            disabled: !hasBaseline,
            title: hasBaseline ? "Overlay the previous run's result on the chart for comparison." : 'Run the model again to compare this result against the one before it.',
            onToggle: onShowBaselineChange,
          } : undefined}
        />
      )}
      {showViewToggle && (
        // flexWrap lets this group drop its own buttons to a second line
        // on a narrow screen instead of overflowing -- the parent row
        // (above) already wraps, but as a single non-wrapping flex item
        // this group could still get squeezed past the viewport edge.
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '2px', marginLeft: 'auto' }}>
          {viewOptions.map(v => (
            <button
              key={v} onClick={() => onViewChange(v)}
              style={{
                padding: '7px 12px', minHeight: '32px', border: `1px solid ${d.border}`, borderRadius: t.radius.md,
                background: view === v ? d.accent : 'none', color: view === v ? d.accentText : d.textMuted,
                cursor: 'pointer', fontSize: t.fontSize.xs,
              }}
            >{VIEW_LABELS[v] || v}</button>
          ))}
        </div>
      )}
    </div>
  );
}
