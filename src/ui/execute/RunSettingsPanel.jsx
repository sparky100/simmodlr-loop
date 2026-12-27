import { useEffect, useState } from 'react';
import DtAssessment from './DtAssessment.jsx';
import t from '../shared/tokens.js';
import { useTheme } from '../shared/ThemeContext.jsx';
import { listOverridableVariables } from '../../engine/applyOverrides.js';
import {
  materialiseSections, withTickedOutputs, tickedOutputIds, hasAuthoredSections,
} from '../../engine/outputGroups.js';
import { IconAlertTriangle } from '../shared/Icon.jsx';
import { groupBySubModel, groupSliderParams } from './sliderUtils.js';
import { filterVariables } from './variableFilter.js';
import VariableFilterBar from './VariableFilterBar.jsx';
import { runSettingsSummary, outputsSummary, sectionsSummary, slidersSummary, headlinesSummary } from './runSettingsSummary.js';
import { headlineChoices, selectedHeadlineIds, withHeadlineOutputs } from './headlineOutputs.js';
import { runCostNote } from './runTime.js';

// Which panels are open is a per-browser convenience, not part of the model:
// the run settings start open (they are what most visits are for), the output
// list, the report layout and the slider list start closed.
const OPEN_PANELS_KEY = 'sd.runSettings.open';
const DEFAULT_OPEN_PANELS = { run: true, outputs: false, headline: false, sections: false, sliders: false };

function readOpenPanels() {
  try {
    const stored = JSON.parse(localStorage.getItem(OPEN_PANELS_KEY) || 'null');
    return { ...DEFAULT_OPEN_PANELS, ...(stored && typeof stored === 'object' ? stored : {}) };
  } catch { return DEFAULT_OPEN_PANELS; }
}

// A collapsible panel whose header carries a one-line summary, so a closed
// panel still says what is in it.
function SettingsGroup({ id, title, summary, open, onToggle, first, children }) {
  const { C: d } = useTheme();
  return (
    <div style={first ? undefined : { marginTop: t.space.sm, borderTop: `1px solid ${d.border}22`, paddingTop: t.space.sm }}>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={`run-settings-${id}`}
        aria-label={`${open ? 'Collapse' : 'Expand'} ${title}`}
        style={{ width: '100%', display: 'flex', alignItems: 'baseline', gap: t.space.xs, background: 'none', border: 'none', padding: 0, cursor: 'pointer', textAlign: 'left', font: 'inherit' }}
      >
        <span style={{ fontSize: '10px', color: d.textMuted, width: 10, flexShrink: 0 }}>{open ? '▾' : '▸'}</span>
        <span style={{ fontSize: t.fontSize.xs, fontWeight: t.fontWeight.semibold, color: d.text, flexShrink: 0 }}>{title}</span>
        <span style={{ flex: 1, minWidth: 0, fontSize: t.fontSize.xs, color: d.textMuted, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{summary}</span>
      </button>
      {open && <div id={`run-settings-${id}`} style={{ marginTop: t.space.sm }}>{children}</div>}
    </div>
  );
}

// Inline stop-time/dt/integration-method/warmup/seed/stochastic-terms/output-
// sections settings block, shown/hidden by ExecutePanel's "Settings"
// toggle. Edits go straight back to the model via onChange (experimentDefaults,
// plus the model-level output groups). lastRunMeta, the latest run's meta,
// turns the step count into a time estimate for this device.
export default function RunSettingsPanel({ model, isMobile, onChange, lastRunMeta = null, revealSection = null }) {
  const { C: d } = useTheme();
  const [openPanels, setOpenPanels] = useState(readOpenPanels);
  // The long lists (Outputs, Headline figures, Slider parameters) each have
  // their own name/state filter. Session state, not saved: it is a way of
  // finding something now, not a property of the model or of the reader.
  const [outputFilter, setOutputFilter] = useState({ query: '', status: 'all' });
  const [headlineFilter, setHeadlineFilter] = useState({ query: '', status: 'all' });
  const [sliderFilter, setSliderFilter] = useState({ query: '', status: 'all' });
  // "Choose headline figures" in At a glance opens this panel and brings the
  // section into view, so the button does not leave the user hunting for it.
  useEffect(() => {
    if (!revealSection) return;
    setOpenPanels(prev => (prev.headline ? prev : { ...prev, headline: true }));
    const handle = setTimeout(() => {
      document.getElementById('run-settings-headline')?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
    }, 0);
    return () => clearTimeout(handle);
  }, [revealSection]);
  function togglePanel(key) {
    setOpenPanels(prev => {
      const next = { ...prev, [key]: !prev[key] };
      try { localStorage.setItem(OPEN_PANELS_KEY, JSON.stringify(next)); } catch { /* ignore — private browsing etc. */ }
      return next;
    });
  }
  const ed = model.experimentDefaults || {};
  const costNote = runCostNote(model, ed, lastRunMeta);
  function update(patch) { onChange({ ...model, experimentDefaults: { ...ed, ...patch } }); }

  // ── Stop rule (engine/integrator.js) ────────────────────────────────────────
  // End the run when one of the model's own variables crosses a value. Only
  // scalar stocks/flows/auxiliaries are offered — the engine compares one
  // number — and the condition itself, plus any latch so a transient dip
  // cannot end the run, belongs in the model's equations. Constants are left
  // out: a rule on a fixed number either fires at once or never.
  const stopCandidates = [
    ...(model.stocks || []),
    ...(model.flows || []),
    ...(model.auxiliaries || []),
  ].filter(v => !(v.subscripts && v.subscripts.length));
  const stopWhen = ed.stopWhen && typeof ed.stopWhen === 'object' ? ed.stopWhen : null;
  const stopVariable = stopWhen ? stopCandidates.find(v => v.id === stopWhen.variableId) : null;
  const stopMissing = !!stopWhen && !stopVariable;
  const STOP_OPERATORS = [['>=', '≥'], ['>', '>'], ['<=', '≤'], ['<', '<'], ['=', '='], ['!=', '≠']];
  const stopOperatorLabel = stopWhen ? (STOP_OPERATORS.find(o => o[0] === stopWhen.operator) || ['', stopWhen.operator || '>='])[1] : '';
  function setStopWhen(next) {
    const experimentDefaults = { ...ed };
    if (next) experimentDefaults.stopWhen = next;
    else delete experimentDefaults.stopWhen;
    onChange({ ...model, experimentDefaults });
  }
  const nameOf = id => [...(model.stocks || []), ...(model.flows || []), ...(model.auxiliaries || []), ...(model.constants || [])].find(v => v.id === id)?.name;
  const allOutputVars = [...(model.stocks || []), ...(model.flows || []), ...(model.auxiliaries || [])];
  // The modeller's output sections (engine/outputGroups.js). A model that has
  // never been arranged reads as one "Outputs" section, so this is also the
  // migration's landing place — no separate "which shape is this model" branch.
  const sections = materialiseSections(model);
  const authored = hasAuthoredSections(model);
  // The Outputs list: what is ticked, grouped by sub-model like the rest of the app.
  const tickedSet = new Set(tickedOutputIds(model));
  const tickedCount = tickedSet.size;
  // The filter narrows what is listed (and what a group's All/None acts on);
  // the panel summary keeps counting the whole list.
  const visibleOutputs = filterVariables(allOutputVars, outputFilter, v => tickedSet.has(v.id));
  const outputGroups = groupBySubModel(visibleOutputs, model, v => v.subModelId);
  function setOutputsShown(vars, shown) {
    const ids = new Set(vars.map(v => v.id));
    const kept = tickedOutputIds(model).filter(id => !ids.has(id));
    onChange(withTickedOutputs(model, shown ? [...kept, ...vars.map(v => v.id)] : kept));
  }
  // Headline figures are a separate curation from Outputs (see
  // headlineOutputs.js): the final values at the top of the results, chosen in
  // the author's order. Ticking one never changes what is charted.
  const headlineIds = selectedHeadlineIds(model);
  const headlineSet = new Set(headlineIds);
  const allHeadlineChoices = headlineChoices(model);
  const visibleHeadlines = filterVariables(allHeadlineChoices, headlineFilter, v => headlineSet.has(v.id));
  const headlineGroups = groupBySubModel(visibleHeadlines, model, v => v.id);
  function setHeadlinesShown(items, shown) {
    const ids = new Set(items.map(v => v.id));
    const kept = headlineIds.filter(id => !ids.has(id));
    const next = shown ? [...kept, ...items.map(v => v.id)] : kept;
    onChange(withHeadlineOutputs(model, next));
  }
  // Same constant list LiveParameterSliders.jsx shows — kept in sync so this
  // checklist always matches what the sliders panel can possibly display.
  const sliderParams = listOverridableVariables(model).filter(p => p.kind === 'constant');
  const hiddenSliderParams = ed.hiddenSliderParams || [];
  const visibleSliderParams = filterVariables(sliderParams, sliderFilter, p => !hiddenSliderParams.includes(p.id));
  const sliderGroups = groupSliderParams(visibleSliderParams, model);
  function setGroupShown(group, shown) {
    const ids = new Set(group.items.map(p => p.id));
    const rest = hiddenSliderParams.filter(id => !ids.has(id));
    update({ hiddenSliderParams: shown ? rest : [...rest, ...ids] });
  }
  const linkButton = { background: 'none', border: 'none', padding: 0, cursor: 'pointer', fontSize: '10px', color: d.accent };

  const hiddenSliderCount = sliderParams.filter(p => hiddenSliderParams.includes(p.id)).length;
  const fieldLabelStyle = { minWidth: 0, fontSize: t.fontSize.xs, color: d.textMuted };
  const fieldControlStyle = {
    display: 'block', boxSizing: 'border-box', width: '100%', minWidth: 0,
    minHeight: 38, marginTop: 4, padding: '5px 8px',
    border: `1px solid ${d.border}`, borderRadius: t.radius.sm,
    background: d.inputBg, color: d.text, fontFamily: 'inherit',
    fontSize: t.fontSize.sm, lineHeight: 1.5,
  };

  return (
    <div style={{ width: '100%', boxSizing: 'border-box', maxWidth: '100%', margin: '0 auto 16px', padding: t.space.md, background: d.surfaceAlt, border: `1px solid ${d.border}`, borderRadius: t.radius.md }}>
      <SettingsGroup
        id="run" first title="Run settings" summary={runSettingsSummary(ed, nameOf)}
        open={openPanels.run} onToggle={() => togglePanel('run')}
      >
      <div style={{ display: 'grid', gridTemplateColumns: isMobile ? 'minmax(0, 1fr)' : 'repeat(2, minmax(0, 1fr))', gap: t.space.md }}>
        <label style={fieldLabelStyle}>
          Start time
          <input type="number" value={ed.startTime ?? 0} onChange={e => update({ startTime: Number(e.target.value) })} style={fieldControlStyle} />
        </label>
        <label style={fieldLabelStyle}>
          Stop time
          <input type="number" min={1} value={ed.stopTime ?? ''} onChange={e => update({ stopTime: e.target.value === '' ? undefined : Number(e.target.value) })} style={fieldControlStyle} />
        </label>
        <label style={fieldLabelStyle}>
          DT
          <input type="number" step="any" min="0" value={ed.dt ?? ''}
            ref={input => input?.setCustomValidity(input.value !== '' && Number(input.value) <= 0 ? 'DT must be greater than zero.' : '')}
            onChange={e => update({ dt: e.target.value === '' ? undefined : Number(e.target.value) })} style={fieldControlStyle} />
        </label>
        <label style={fieldLabelStyle} title="How often results are recorded — a whole multiple of DT. Blank records every DT step.">
          Save interval (blank = every DT)
          <input type="number" step="any" min="0" value={ed.savePer ?? ''} onChange={e => update({ savePer: e.target.value === '' ? undefined : Number(e.target.value) })} style={fieldControlStyle} />
        </label>
        <DtAssessment model={model} onApply={dt => update({ dt })} />
        <label style={fieldLabelStyle}>
          Method
          <select value={ed.integrationMethod || 'rk4'} onChange={e => update({ integrationMethod: e.target.value })} style={fieldControlStyle}>
            <option value="rk4">RK4</option>
            <option value="euler">Euler</option>
          </select>
        </label>
        <label style={fieldLabelStyle}>
          Time unit
          <select value={ed.timeUnit || 'unitless'} onChange={e => update({ timeUnit: e.target.value })} style={fieldControlStyle}>
            <option value="unitless">Unitless</option>
            <option value="seconds">Seconds</option>
            <option value="days">Days</option>
            <option value="weeks">Weeks</option>
            <option value="months">Months</option>
            <option value="quarters">Quarters</option>
            <option value="years">Years</option>
          </select>
        </label>
        <label style={fieldLabelStyle}>
          Start date <span style={{ opacity: 0.7 }}>(optional)</span>
          <input
            type="date" value={ed.startDate || ''}
            onChange={e => {
              const startDate = e.target.value || null;
              const patch = { startDate };
              // Calendar mode (dates on charts/tables/CSV) needs a real Time
              // unit too, not just a start date -- see calendarTime.js's
              // isCalendarModeEnabled. Nudge Time unit off "Unitless" the
              // moment a date is picked, so the feature doesn't silently do
              // nothing (regression report: "if I set a start date it
              // doesn't appear in any output — what's the point"). The
              // warning below covers the case this nudge can't (Time unit
              // reverted afterward, or an imported model with this mismatch
              // already baked in).
              if (startDate && (!ed.timeUnit || ed.timeUnit === 'unitless')) patch.timeUnit = 'days';
              update(patch);
            }}
            style={fieldControlStyle}
          />
        </label>
        {ed.startDate && (!ed.timeUnit || ed.timeUnit === 'unitless') && (
          <div style={{ gridColumn: isMobile ? undefined : '1 / -1', display: 'flex', alignItems: 'center', gap: t.space.xs, fontSize: t.fontSize.xs, color: d.warning }}>
            <IconAlertTriangle size={12} />
            Calendar dates won't appear in charts, tables, or CSV until Time unit is set to something other than Unitless.
          </div>
        )}
        <div style={{ gridColumn: isMobile ? undefined : '1 / -1', borderTop: `1px solid ${d.border}`, paddingTop: t.space.sm }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: t.space.xs, fontSize: t.fontSize.xs, color: d.text, fontWeight: t.fontWeight.medium, cursor: stopCandidates.length ? 'pointer' : 'default' }}>
            <input
              type="checkbox"
              checked={!!stopWhen}
              disabled={stopCandidates.length === 0}
              onChange={e => {
                if (!e.target.checked) { setStopWhen(null); return; }
                setStopWhen({ variableId: stopCandidates[0].id, operator: '>=', threshold: 1 });
              }}
            />
            Stop the run when a variable crosses a value
          </label>
          {stopWhen && (
            <>
              <div style={{ display: 'grid', gridTemplateColumns: isMobile ? 'minmax(0, 1fr)' : 'minmax(0, 2fr) minmax(0, 1fr) minmax(0, 1fr)', gap: t.space.sm, marginTop: t.space.xs }}>
                <label style={fieldLabelStyle}>
                  Variable
                  <select
                    aria-label="Stop-run variable"
                    value={stopVariable ? stopWhen.variableId : ''}
                    onChange={e => setStopWhen({ ...stopWhen, variableId: e.target.value })}
                    style={fieldControlStyle}
                  >
                    {!stopVariable && <option value="">(not in this model)</option>}
                    {stopCandidates.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
                  </select>
                </label>
                <label style={fieldLabelStyle}>
                  Is
                  <select
                    aria-label="Stop-run comparison"
                    value={stopWhen.operator || '>='}
                    onChange={e => setStopWhen({ ...stopWhen, operator: e.target.value })}
                    style={fieldControlStyle}
                  >
                    {STOP_OPERATORS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>
                </label>
                <label style={fieldLabelStyle}>
                  Threshold
                  <input
                    aria-label="Stop-run threshold"
                    type="number" step="any"
                    value={stopWhen.threshold ?? ''}
                    onChange={e => setStopWhen({ ...stopWhen, threshold: e.target.value === '' ? 0 : Number(e.target.value) })}
                    style={fieldControlStyle}
                  />
                </label>
              </div>
              {stopMissing ? (
                <div style={{ marginTop: 4, fontSize: t.fontSize.xs, color: d.warning }}>
                  The rule names a variable that is not in this model. Pick another, or untick to remove it.
                </div>
              ) : (
                <div style={{ marginTop: 4, fontSize: t.fontSize.xs, color: d.textMuted }}>
                  {`The run ends at the first step ${stopVariable.name} ${stopOperatorLabel} ${stopWhen.threshold} holds. Put the condition — and any latch — in the model's equations; this only ends the run. Subscripted variables are not offered.`}
                  <button type="button" onClick={() => setStopWhen(null)} style={{ ...linkButton, marginLeft: '6px' }}>Remove</button>
                </div>
              )}
            </>
          )}
          {stopCandidates.length === 0 && (
            <div style={{ marginTop: 4, fontSize: t.fontSize.xs, color: d.textMuted }}>
              This model has no single-valued stock, flow or auxiliary to stop on.
            </div>
          )}
        </div>
        {costNote && (
          <div style={{ gridColumn: isMobile ? undefined : '1 / -1', display: 'flex', alignItems: 'center', gap: t.space.xs, fontSize: t.fontSize.xs, color: costNote.heavy ? d.warning : d.textMuted }}>
            {costNote.heavy && <IconAlertTriangle size={12} />}
            {costNote.text}
          </div>
        )}
        <label style={fieldLabelStyle}>
          Warmup
          <input type="number" min={0} value={ed.warmupPeriod ?? ''} onChange={e => update({ warmupPeriod: e.target.value === '' ? undefined : Number(e.target.value) })} style={fieldControlStyle} />
        </label>
        <label style={fieldLabelStyle}>
          Seed
          <input type="number" step="1" value={ed.seed ?? ''} placeholder="Random" onChange={e => update({ seed: e.target.value === '' ? null : Number(e.target.value) })} style={fieldControlStyle} />
        </label>
        <label style={{ display: 'flex', alignItems: 'center', gap: t.space.xs, alignSelf: 'end', minHeight: 38, fontSize: t.fontSize.xs, color: d.textMuted, cursor: 'pointer' }}>
          <input type="checkbox" checked={!!ed.stochasticTerms} onChange={e => update({ stochasticTerms: e.target.checked })} />
          Stochastic terms
        </label>
      </div>
      </SettingsGroup>
      <SettingsGroup
        id="outputs" title="Outputs" summary={outputsSummary(tickedCount, allOutputVars.length)}
        open={openPanels.outputs} onToggle={() => togglePanel('outputs')}
      >
      <div>
        <p style={{ fontSize: '10px', color: d.textMuted, marginBottom: t.space.sm }}>Only ticked variables appear in charts, tables and reports. Ticking one never changes how the others are arranged.</p>
        <VariableFilterBar
          noun="outputs"
          query={outputFilter.query} onQuery={query => setOutputFilter(f => ({ ...f, query }))}
          status={outputFilter.status} onStatus={status => setOutputFilter(f => ({ ...f, status }))}
          matches={visibleOutputs.length} total={allOutputVars.length}
          onClear={() => setOutputFilter({ query: '', status: 'all' })}
        />
        {outputGroups.length === 0 && (
          <p style={{ fontSize: '10px', color: d.textMuted, margin: 0 }}>
            {allOutputVars.length === 0
              ? 'This model has no stocks, flows or calculations to show.'
              : 'No outputs match the filter. Clear it to see them all.'}
          </p>
        )}
        {outputGroups.map(g => (
          <div key={g.id ?? 'none'} style={{ marginBottom: t.space.sm }}>
            {g.name && (
              <div style={{ display: 'flex', alignItems: 'center', gap: t.space.sm, marginBottom: '4px' }}>
                <span style={{ fontSize: '10px', fontWeight: t.fontWeight.semibold, color: d.textMuted, textTransform: 'uppercase', letterSpacing: '0.04em' }}>{g.name}</span>
                <button type="button" style={linkButton} aria-label={`Select all outputs in ${g.name}`} onClick={() => setOutputsShown(g.items, true)}>All</button>
                <button type="button" style={linkButton} aria-label={`Clear outputs in ${g.name}`} onClick={() => setOutputsShown(g.items, false)}>None</button>
              </div>
            )}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: t.space.xs }}>
              {g.items.map(v => (
                <label
                  key={v.id}
                  style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: t.fontSize.xs, color: d.text, cursor: 'pointer', padding: '2px 6px', border: `1px solid ${d.border}`, borderRadius: t.radius.sm, background: tickedSet.has(v.id) ? d.accent + '14' : 'transparent' }}
                >
                  <input type="checkbox" checked={tickedSet.has(v.id)} onChange={e => setOutputsShown([v], e.target.checked)} />
                  {v.units ? `${v.name} (${v.units})` : v.name}
                </label>
              ))}
            </div>
          </div>
        ))}
      </div>
      </SettingsGroup>
      <SettingsGroup
        id="headline" title="Headline figures" summary={headlinesSummary(headlineIds.length, allHeadlineChoices.length)}
        open={openPanels.headline} onToggle={() => togglePanel('headline')}
      >
      <div>
        <p style={{ fontSize: '10px', color: d.textMuted, marginBottom: t.space.sm }}>
          The final values shown at the top of the results. Chosen separately from Outputs: a key result is often not one of the charts.
        </p>
        <VariableFilterBar
          noun="headline figures"
          query={headlineFilter.query} onQuery={query => setHeadlineFilter(f => ({ ...f, query }))}
          status={headlineFilter.status} onStatus={status => setHeadlineFilter(f => ({ ...f, status }))}
          matches={visibleHeadlines.length} total={allHeadlineChoices.length}
          onClear={() => setHeadlineFilter({ query: '', status: 'all' })}
        />
        {headlineIds.length > 0 && (
          <button type="button" style={{ ...linkButton, marginBottom: t.space.sm }} onClick={() => onChange(withHeadlineOutputs(model, []))}>
            Clear all headline figures
          </button>
        )}
        {headlineGroups.length === 0 && (
          <p style={{ fontSize: '10px', color: d.textMuted, margin: 0 }}>
            {allHeadlineChoices.length === 0
              ? 'This model has no stocks, flows or calculations to show.'
              : 'No headline figures match the filter. Clear it to see them all.'}
          </p>
        )}
        {headlineGroups.map(g => (
          <div key={g.id ?? 'none'} style={{ marginBottom: t.space.sm }}>
            {g.name && (
              <div style={{ display: 'flex', alignItems: 'center', gap: t.space.sm, marginBottom: '4px' }}>
                <span style={{ fontSize: '10px', fontWeight: t.fontWeight.semibold, color: d.textMuted, textTransform: 'uppercase', letterSpacing: '0.04em' }}>{g.name}</span>
                <button type="button" style={linkButton} aria-label={`Select all headline figures in ${g.name}`} onClick={() => setHeadlinesShown(g.items, true)}>All</button>
                <button type="button" style={linkButton} aria-label={`Clear headline figures in ${g.name}`} onClick={() => setHeadlinesShown(g.items, false)}>None</button>
              </div>
            )}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: t.space.xs }}>
              {g.items.map(v => (
                <label
                  key={v.id}
                  style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: t.fontSize.xs, color: d.text, cursor: 'pointer', padding: '2px 6px', border: `1px solid ${d.border}`, borderRadius: t.radius.sm, background: headlineSet.has(v.id) ? d.accent + '14' : 'transparent' }}
                >
                  <input type="checkbox" checked={headlineSet.has(v.id)} onChange={e => setHeadlinesShown([v], e.target.checked)} />
                  {v.units ? `${v.name} (${v.units})` : v.name}
                </label>
              ))}
            </div>
          </div>
        ))}
      </div>
      </SettingsGroup>
      <SettingsGroup
        id="sections" title="Report layout" summary={sectionsSummary(sections, authored)}
        open={openPanels.sections} onToggle={() => togglePanel('sections')}
      >
      <div>
        <p style={{ fontSize: '10px', color: d.textMuted }}>
          Sections set the order and headings of the Data table, CSV, report and published page. Arrange them in the Data table view, where you can see the effect.
        </p>
      </div>
      </SettingsGroup>
      {sliderParams.length > 0 && (
      <SettingsGroup
        id="sliders" title="Slider parameters"
        summary={slidersSummary(sliderParams.length, hiddenSliderCount)}
        open={openPanels.sliders} onToggle={() => togglePanel('sliders')}
      >
        <div>
          <span style={{ fontSize: t.fontSize.xs, fontWeight: t.fontWeight.semibold, color: d.textMuted, display: 'block', marginBottom: t.space.xs }}>Slider Parameters</span>
          <p style={{ fontSize: '10px', color: d.textMuted, marginBottom: t.space.sm }}>Only checked parameters appear in Live Parameter Sliders. All are shown by default.</p>
          <VariableFilterBar
            noun="parameters"
            query={sliderFilter.query} onQuery={query => setSliderFilter(f => ({ ...f, query }))}
            status={sliderFilter.status} onStatus={status => setSliderFilter(f => ({ ...f, status }))}
            matches={visibleSliderParams.length} total={sliderParams.length}
            onClear={() => setSliderFilter({ query: '', status: 'all' })}
          />
          {visibleSliderParams.length === 0 && (
            <p style={{ fontSize: '10px', color: d.textMuted, margin: 0 }}>No parameters match the filter. Clear it to see them all.</p>
          )}
          {sliderGroups.map(g => (
            <div key={g.id ?? 'none'} style={{ marginBottom: t.space.sm }}>
              {g.name && (
                <div style={{ display: 'flex', alignItems: 'center', gap: t.space.sm, marginBottom: '4px' }}>
                  <span style={{ fontSize: '10px', fontWeight: t.fontWeight.semibold, color: d.textMuted, textTransform: 'uppercase', letterSpacing: '0.04em' }}>{g.name}</span>
                  <button type="button" style={linkButton} aria-label={`Show all in ${g.name}`} onClick={() => setGroupShown(g, true)}>All</button>
                  <button type="button" style={linkButton} aria-label={`Hide all in ${g.name}`} onClick={() => setGroupShown(g, false)}>None</button>
                </div>
              )}
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: t.space.xs }}>
                {g.items.map(p => (
                  <label
                    key={p.id}
                    style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: t.fontSize.xs, color: d.text, cursor: 'pointer', padding: '2px 6px', border: `1px solid ${d.border}`, borderRadius: t.radius.sm, background: !hiddenSliderParams.includes(p.id) ? d.accent + '14' : 'transparent' }}
                  >
                    <input
                      type="checkbox"
                      checked={!hiddenSliderParams.includes(p.id)}
                      onChange={e => {
                        const next = e.target.checked ? hiddenSliderParams.filter(id => id !== p.id) : [...hiddenSliderParams, p.id];
                        update({ hiddenSliderParams: next });
                      }}
                    />
                    {p.name}
                  </label>
                ))}
              </div>
            </div>
          ))}
        </div>
      </SettingsGroup>
      )}
    </div>
  );
}
