import EquationEditor from '../shared/EquationEditor.jsx';
import CausalLinkBasis from '../shared/CausalLinkBasis.jsx';
import { getVariableNames } from '../editors/variableNames.js';
import { updateVariableField } from '../editors/variableFieldUpdate.js';
import { detectLoops } from '../../engine/loops.js';
import { parseEquation } from '../../engine/equations.js';
import { inferPolarity, modelPolarityContext } from '../../engine/polarityInference.js';
import SectorSelector from '../editors/SectorSelector.jsx';
import DataPointsEditor from '../shared/DataPointsEditor.jsx';
import DataSeriesFields from '../shared/DataSeriesFields.jsx';
import ReferenceModeCurveEditor from '../shared/ReferenceModeCurveEditor.jsx';
import EvidenceSource from '../shared/EvidenceSource.jsx';
import { hasEvidenceSourceLink } from '../../shared/evidenceSource.js';
import t from '../shared/tokens.js';
import { Caption } from '../shared/Heading.jsx';
import { useTheme } from '../shared/ThemeContext.jsx';
import { NODE_LABELS } from '../../shared/nodeLabels.js';
import { IconTrash, IconSearch, IconPencil, IconMoreHorizontal, IconDuplicate, IconX, IconAlertTriangle, IconLink, IconTarget, IconListLocate } from '../shared/Icon.jsx';
import { useState, useRef, useEffect } from 'react';
import { PatternChips, PatternSlotForm } from '../shared/EquationPatternPicker.jsx';
import { getSubscripts, hasSubscripts, elementsOfSubscripts } from '../../engine/subscriptUtils.js';
import CollapsibleSection from './panels/CollapsibleSection.jsx';
import { ExplainSection, ExplainSubModelSection } from './panels/ExplainPanel.jsx';
import SubModelInterfacePanel from './panels/SubModelInterfacePanel.jsx';
import SubModelTestsPanel from './panels/SubModelTestsPanel.jsx';
import { describeGhostsOf } from './ghosts.js';
import { LoopShareLine } from './panels/LoopRankingNotice.jsx';
import CommentsSection from '../shared/CommentsSection.jsx';
import { provenanceFor, markProvenanceReviewed, removeProvenance } from '../../engine/provenance.js';
import { ProvenanceOrigin } from '../shared/ProvenanceChip.jsx';

// Generic evidence/assumption editing UI, reused for every backable target
// type (stock/flow/variable/causal_link/reference_mode/feedback_loop) — see
// docs/decisions/ADR-017-interview-elicitation.md. "backingLinks" is the
// single connector: {id, recordType, recordId, targetType, targetId};
// evidence/assumption content lives once in model.evidence/model.assumptions
// and can be shared by multiple targets via multiple backing-link rows
// (editing the record here updates it everywhere it's attached — "also
// backs N other elements" surfaces that). Named "BackingSection" (not
// "AnnotationsSection") because model.annotations is already the unrelated
// sticky-note canvas feature.
//
// Declared at MODULE scope (not inside InspectorPanel, despite being used
// only by it) and takes model/onChange/d/inStyle/Field as explicit props —
// deliberately, not an oversight. InspectorPanel re-renders on every
// keystroke into ANY of its fields (Name/Units/Equation/Description, and
// this section's own inputs all round-trip through onChange). A component
// declared inside another component's render body gets a brand-new function
// identity every render; used as JSX (<BackingSection .../>, below),
// that makes React treat it as a different component type on each render
// and fully unmount+remount the subtree instead of updating it in place —
// which was tearing down and recreating "What's the evidence?"/"What's
// being assumed?" on every keystroke, kicking focus out after each
// character typed (regression report: "won't let me enter evidence").
// Hoisting it here gives it a stable identity so React updates it in place.
export function BackingSection({ model, onChange, d, inStyle, Field, targetType, targetId, elements = [], onSwitchToForms }) {
  const [attachElement, setAttachElement] = useState('');
  const targetLinks = (model.backingLinks || []).filter(a => a.targetType === targetType && a.targetId === targetId);
  const evidenceById = Object.fromEntries((model.evidence || []).map(e => [e.id, e]));
  const assumptionById = Object.fromEntries((model.assumptions || []).map(a => [a.id, a]));
  const countBacking = recordId => (model.backingLinks || []).filter(a => a.recordId === recordId).length;
  const aggregateNew = attachElement === '@sum' || attachElement === '@mean' ? attachElement.slice(1) : null;
  const elementForNewLink = aggregateNew ? null : (attachElement || null);
  const elementPatch = aggregateNew ? { aggregate: aggregateNew } : (elementForNewLink ? { element: elementForNewLink } : {});
  const linkTargetKey = bl => bl.element || bl.aggregate || '';
  const linkLabel = bl => bl.element
    ? `For ${String(bl.element).split('|').join(', ')}`
    : bl.aggregate ? `For the ${bl.aggregate} of elements` : null;

  function addEvidence() {
    const evId = `ev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const blId = `bl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const record = { id: evId, name: '', type: 'data', description: '', source: '', strength: 0.5, dateCaptured: new Date().toISOString().slice(0, 10) };
    onChange({
      ...model,
      evidence: [...(model.evidence || []), record],
      backingLinks: [...(model.backingLinks || []), { id: blId, recordType: 'evidence', recordId: evId, targetType, targetId, ...elementPatch }],
    });
  }
  function addAssumption() {
    const asId = `as_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const blId = `bl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const record = { id: asId, name: '', text: '', contested: false, confidence: 0.5 };
    onChange({
      ...model,
      assumptions: [...(model.assumptions || []), record],
      backingLinks: [...(model.backingLinks || []), { id: blId, recordType: 'assumption', recordId: asId, targetType, targetId, ...elementPatch }],
    });
  }
  function updateEvidence(id, patch) {
    onChange({ ...model, evidence: (model.evidence || []).map(e => e.id === id ? { ...e, ...patch } : e) });
  }
  function updateAssumption(id, patch) {
    onChange({ ...model, assumptions: (model.assumptions || []).map(a => a.id === id ? { ...a, ...patch } : a) });
  }
  // Removes only the backing-link row — the record persists as an orphan,
  // re-attachable later (see ADR-017; W14 flags orphaned records).
  function detach(backingLinkId) {
    onChange({ ...model, backingLinks: (model.backingLinks || []).filter(a => a.id !== backingLinkId) });
  }
  // Attach a record that already exists (e.g. one source backing several
  // elements), rather than only being able to create a new one here.
  function attachExisting(recordType, recordId) {
    const blId = `bl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    onChange({ ...model, backingLinks: [...(model.backingLinks || []), { id: blId, recordType, recordId, targetType, targetId, ...elementPatch }] });
  }

  const evidenceLinks = targetLinks.filter(a => a.recordType === 'evidence');
  const assumptionLinks = targetLinks.filter(a => a.recordType === 'assumption');
  // A record attached to one element is still offerable for another; only a
  // link for the SAME element (or the whole variable) counts as already
  // attached here.
  const linkedIds = new Set(
    targetLinks.filter(a => linkTargetKey(a) === (elementForNewLink || aggregateNew || '')).map(a => a.recordId),
  );
  const unlinkedEvidence = (model.evidence || []).filter(e => !linkedIds.has(e.id));
  const unlinkedAssumptions = (model.assumptions || []).filter(a => !linkedIds.has(a.id));
  // A record's name is preferred for selection; fall back to its content
  // (description for evidence, text for assumptions) before ever showing the
  // raw id — ids are internal and must not leak into the UI (see
  // DefineCausalLinks "never fall back to IDs").
  const recordName = r => r.name || r.description || r.text || r.id;
  const snippet = text => { const s = (text || '').trim() || '(empty)'; return s.length > 90 ? `${s.slice(0, 89)}…` : s; };
  const attachSelect = (recordType, records, textOf, label) => records.length > 0 && (
    <select value="" aria-label={label} onChange={e => { if (e.target.value) attachExisting(recordType, e.target.value); }}
      style={{ ...inStyle, padding: '5px 8px', marginTop: t.space.xs }}>
      <option value="">{label}…</option>
      {records.map(r => <option key={r.id} value={r.id}>{snippet(textOf(r))}</option>)}
    </select>
  );

  return (
    <div>
      {elements.length > 0 && (
        <div style={{ display: 'flex', alignItems: 'center', gap: t.space.xs, marginBottom: t.space.xs }}>
          <span style={{ fontSize: t.fontSize.xs, fontWeight: t.fontWeight.semibold, color: d.textMuted, textTransform: 'uppercase', letterSpacing: t.letterSpacing.label, whiteSpace: 'nowrap', flexShrink: 0 }}>Backing for</span>
          <select
            value={attachElement}
            onChange={e => setAttachElement(e.target.value)}
            aria-label="Backing element"
            title="Which element this evidence or assumption is about"
            style={{ ...inStyle, padding: '4px 6px' }}
          >
            <option value="">Whole variable</option>
            {elements.map(e => <option key={e} value={e}>{String(e).split('|').join(', ')}</option>)}
            <option value="@sum">Sum of elements</option>
            <option value="@mean">Mean of elements</option>
          </select>
        </div>
      )}
      {Field({ label: `Evidence (${evidenceLinks.length})` },
        <div>
          {evidenceLinks.map(bl => {
            const ev = evidenceById[bl.recordId];
            if (!ev) return null;
            const backCount = countBacking(ev.id);
            return (
              <div key={bl.id} style={{ border: `1px solid ${d.border}`, borderRadius: t.radius.sm, padding: t.space.sm, marginBottom: t.space.xs }}>
                {linkLabel(bl) && <div style={{ fontSize: '10px', color: d.accent, marginBottom: '2px' }}>{linkLabel(bl)}</div>}
                <input type="text" value={ev.name || ''} placeholder="Name" aria-label="Evidence name" onChange={e => updateEvidence(ev.id, { name: e.target.value })} style={{ ...inStyle, marginBottom: t.space.xs }} />
                <textarea value={ev.description || ''} rows={4} placeholder="What's the evidence?" aria-label="Evidence" onChange={e => updateEvidence(ev.id, { description: e.target.value })} style={{ ...inStyle, resize: 'vertical', marginBottom: t.space.xs }} />
                <input type="text" value={ev.source || ''} placeholder="Source or link (e.g. https://…)" aria-label="Evidence source" onChange={e => updateEvidence(ev.id, { source: e.target.value })} style={{ ...inStyle, marginBottom: t.space.xs }} />
                {hasEvidenceSourceLink(ev.source) && (
                  <div style={{ fontSize: t.fontSize.xs, marginBottom: t.space.xs, minWidth: 0 }}>
                    <EvidenceSource source={ev.source} linksOnly />
                  </div>
                )}
                <div style={{ display: 'flex', gap: t.space.xs, alignItems: 'center', marginBottom: t.space.xs }}>
                  <select value={ev.type || 'data'} onChange={e => updateEvidence(ev.id, { type: e.target.value })} style={{ ...inStyle, flex: 1 }}>
                    <option value="data">Data</option>
                    <option value="literature">Literature</option>
                    <option value="expert_judgment">Expert judgment</option>
                    <option value="anecdote">Anecdote</option>
                  </select>
                  {/* Opens this record's own card on the Details tab's Evidence
                      list — reuses the same onSwitchToForms path the
                      tableFunction "Edit in Details" button already takes;
                      FormsEditor's focusVariableId now resolves evidence/
                      assumption ids too (see FormsEditor.jsx's tabForVariable). */}
                  {onSwitchToForms && <button onClick={() => onSwitchToForms(ev.id)} title="Open in Details" aria-label="Open evidence in Details" style={{ background: 'none', border: `1px solid ${d.border}`, borderRadius: t.radius.sm, color: d.textMuted, cursor: 'pointer', padding: '6px 8px', display: 'flex' }}><IconLink size={14} /></button>}
                  <button onClick={() => detach(bl.id)} title="Detach" aria-label="Detach evidence" style={{ background: 'none', border: `1px solid ${d.border}`, borderRadius: t.radius.sm, color: d.danger, cursor: 'pointer', padding: '6px 10px' }}><IconX size={14} /></button>
                </div>
                {ev.type === 'data' && (
                  <DataPointsEditor
                    points={ev.dataPoints || []}
                    onChange={(pts, meta) => updateEvidence(ev.id, { dataPoints: pts, ...(meta || {}) })}
                    label="Empirical data"
                    stopTime={model.experimentDefaults?.stopTime}
                    experimentDefaults={model.experimentDefaults}
                    provenance={ev.import || null}
                  />
                )}
                {ev.type === 'data' && <DataSeriesFields record={ev} onChange={patch => updateEvidence(ev.id, patch)} />}
                {backCount > 1 && <div style={{ fontSize: '10px', color: d.textMuted, marginTop: '2px' }}>Also backs {backCount - 1} other element{backCount - 1 === 1 ? '' : 's'}</div>}
              </div>
            );
          })}
          <button onClick={addEvidence} style={{ width: '100%', padding: '6px 10px', background: 'none', border: `1px dashed ${d.border}`, borderRadius: t.radius.sm, color: d.accent, fontSize: t.fontSize.xs, cursor: 'pointer' }}>+ Add evidence</button>
          {attachSelect('evidence', unlinkedEvidence, recordName, 'Attach existing evidence')}
        </div>,
      )}

      {Field({ label: `Assumptions (${assumptionLinks.length})` },
        <div>
          {assumptionLinks.map(bl => {
            const as = assumptionById[bl.recordId];
            if (!as) return null;
            const backCount = countBacking(as.id);
            return (
              <div key={bl.id} style={{ border: `1px solid ${as.contested ? d.warning : d.border}`, borderRadius: t.radius.sm, padding: t.space.sm, marginBottom: t.space.xs }}>
                {linkLabel(bl) && <div style={{ fontSize: '10px', color: d.accent, marginBottom: '2px' }}>{linkLabel(bl)}</div>}
                <input type="text" value={as.name || ''} placeholder="Name" aria-label="Assumption name" onChange={e => updateAssumption(as.id, { name: e.target.value })} style={{ ...inStyle, marginBottom: t.space.xs }} />
                <textarea value={as.text || ''} rows={4} placeholder="What's being assumed?" aria-label="Assumption" onChange={e => updateAssumption(as.id, { text: e.target.value })} style={{ ...inStyle, resize: 'vertical', marginBottom: t.space.xs }} />
                <label style={{ display: 'flex', alignItems: 'center', gap: t.space.xs, cursor: 'pointer', color: as.contested ? d.warning : d.text, fontSize: t.fontSize.xs }}>
                  <input type="checkbox" checked={!!as.contested} onChange={e => updateAssumption(as.id, { contested: e.target.checked })} />
                  {as.contested ? <><IconAlertTriangle size={12} /> Contested</> : 'Contested?'}
                </label>
                <div style={{ display: 'flex', gap: t.space.xs, marginTop: t.space.xs }}>
                  <button onClick={() => detach(bl.id)} title="Detach" style={{ background: 'none', border: `1px solid ${d.border}`, borderRadius: t.radius.sm, color: d.danger, cursor: 'pointer', padding: '4px 10px', fontSize: t.fontSize.xs }}>Detach</button>
                  {/* Same onSwitchToForms reuse as the evidence chip's IconLink above. */}
                  {onSwitchToForms && <button onClick={() => onSwitchToForms(as.id)} title="Open in Details" aria-label="Open assumption in Details" style={{ background: 'none', border: `1px solid ${d.border}`, borderRadius: t.radius.sm, color: d.textMuted, cursor: 'pointer', padding: '4px 8px', display: 'flex', alignItems: 'center' }}><IconLink size={12} /></button>}
                </div>
                {backCount > 1 && <div style={{ fontSize: '10px', color: d.textMuted, marginTop: '2px' }}>Also backs {backCount - 1} other element{backCount - 1 === 1 ? '' : 's'}</div>}
              </div>
            );
          })}
          <button onClick={addAssumption} style={{ width: '100%', padding: '6px 10px', background: 'none', border: `1px dashed ${d.border}`, borderRadius: t.radius.sm, color: d.accent, fontSize: t.fontSize.xs, cursor: 'pointer' }}>+ Add assumption</button>
          {attachSelect('assumption', unlinkedAssumptions, recordName, 'Attach existing assumption')}
        </div>,
      )}
    </div>
  );
}

// 2G2 (ADR-031/UX-02): focusField names which of the flow-only fields
// below (see FIELD_REFS) a cloud click wants focused, on the NEXT render
// after selecting the flow — see the useEffect below and
// VisualDesigner.jsx's onNodeClick/select for how it's set/cleared.
export default function InspectorPanel({ selectedId, selectedType, selectedLoop = null, model, onChange, onClose, onDuplicate, onDelete, onSwitchToForms, onExplore, onSelect, onSelectNode, onReveal, onShowInExplorer = null, onRequestRename, onOpenMenu, focusField, onClearFocusField, onAskAboutModel, validation = null, isMobile = false, onRequestDeleteLink, inDefine = false, embedded = false, onFocusLoop = null }) {
  const { C: d } = useTheme();
  const [selectedPattern, setSelectedPattern] = useState(null);
  const sourceStockRef = useRef(null);
  const destStockRef = useRef(null);

  useEffect(() => {
    if (!focusField) return;
    const ref = focusField === 'sourceStockId' ? sourceStockRef : focusField === 'destStockId' ? destStockRef : null;
    ref?.current?.focus();
    onClearFocusField?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fires once
    // per focusField request, not on every onClearFocusField identity
    // change (that prop is an inline arrow at the call site, a stable
    // dep would need useCallback there for no real benefit).
  }, [focusField, selectedId]);

  function Field({ label }, children) {
    return (
      <div style={{ marginBottom: t.space.md }}>
        <Caption>{label}</Caption>
        {children}
      </div>
    );
  }

  const inStyle = { width: '100%', boxSizing: 'border-box', padding: '9px 10px', background: d.inputBg, border: `1px solid ${d.inputBorder}`, borderRadius: t.radius.sm, fontSize: t.fontSize.base, color: d.text };

  // Touch-friendly (>=36px tall) action button used in the header row below.
  // `iconOnly` (phone header only) drops the visible text; the name stays as
  // the tooltip and accessible name.
  function ActionBtn({ label, icon, danger, onClick, iconOnly = false }) {
    return (
      <button
        onClick={onClick} title={label} aria-label={label}
        style={{
          padding: iconOnly ? '0' : '7px 10px', minHeight: '44px', ...(iconOnly ? { minWidth: '44px', justifyContent: 'center' } : {}), display: 'flex', alignItems: 'center', gap: '6px', background: 'none',
          border: `1px solid ${danger ? d.danger + '55' : d.border}`, borderRadius: t.radius.sm,
          color: danger ? d.danger : d.textMuted, fontSize: t.fontSize.xs, fontWeight: t.fontWeight.medium,
          cursor: 'pointer', whiteSpace: 'nowrap',
        }}
      >{icon}{iconOnly ? null : label}</button>
    );
  }

  if (!selectedId || !selectedType) {
    return (
      <div style={{ padding: t.space.lg }}>
        <div style={{ ...t.typo.heading, color: d.text, marginBottom: t.space.sm }}>Inspector</div>
        <div style={{ color: d.textMuted, fontSize: t.fontSize.sm }}>Select a node to edit its properties.</div>
      </div>
    );
  }

  // Causal links, feedback loops, and reference modes don't fit the
  // listKey/item lookup pattern the node types below share — handled as
  // their own early-return branches.
  if (selectedType === 'causalLink') {
    const link = (model.causalLinks || []).find(l => l.id === selectedId);
    if (!link) return null;

    const allVars = [...(model.stocks || []), ...(model.flows || []), ...(model.auxiliaries || []), ...(model.constants || []), ...(model.tableFunctions || [])];
    const nameOf = id => allVars.find(v => v.id === id)?.name || 'Missing variable';

    function updateLink(patch) {
      onChange({ ...model, causalLinks: (model.causalLinks || []).map(l => l.id === selectedId ? { ...l, ...patch } : l) });
    }
    function deleteLink() {
      if (onRequestDeleteLink) { onRequestDeleteLink(link.id); return; }
      onChange(removeProvenance({ ...model, causalLinks: (model.causalLinks || []).filter(l => l.id !== selectedId) }, 'causalLinks', selectedId));
      if (onClose) onClose();
    }
    const linkProvenance = provenanceFor(model, 'causalLinks', selectedId);

    // 4B (FN-16/ADR-034): show the equation's own inferred polarity next to
    // the stored one — same conservative inference the sync step and the
    // model-health scorecard's W23 warning use, so all three surfaces agree.
    // Only meaningful for a link into a flow/auxiliary whose equation
    // actually parses; 'unknown' (nonlinear, or the equation doesn't even
    // reference the source — a stale arrow, W22's territory) shows nothing
    // here rather than a guess.
    let inferredPolarity = null;
    // A drawn sign the equation can't prove and nobody confirmed leaves every
    // loop through this arrow marked R?/B? (loops.js): offer to confirm it.
    let unprovenSign = false;
    const toVar = allVars.find(v => v.id === link.toId);
    const isEquationOwner = (model.flows || []).some(f => f.id === toVar?.id) || (model.auxiliaries || []).some(a => a.id === toVar?.id);
    if (isEquationOwner && toVar?.equation?.trim()) {
      const allNames = new Set([...allVars.map(v => v.name), 'TIME', 'DATE']);
      const result = parseEquation(toVar.equation, allNames);
      if (result.ok) {
        const inferred = inferPolarity(result.ast, nameOf(link.fromId), modelPolarityContext(model));
        if (inferred !== 'unknown' && inferred !== (link.polarity || '+')) inferredPolarity = inferred;
        if (inferred === 'unknown' && (link.polarity === '+' || link.polarity === '-') && link.polaritySource !== 'manual') unprovenSign = true;
      }
    }

    return (
      <div style={{ padding: embedded ? 0 : t.space.md }}>
        {!embedded && <>
        <div style={{ ...t.typo.heading, color: d.text, marginBottom: t.space.sm }}>Link Inspector</div>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: t.space.sm, marginBottom: t.space.md }}>
          <span style={{ fontSize: t.fontSize.xs, fontWeight: t.fontWeight.bold, letterSpacing: t.letterSpacing.label, color: d.accent, padding: '4px 8px', background: d.accent + '18', borderRadius: t.radius.sm }}>CAUSAL LINK</span>
          <div style={{ display: 'flex', gap: t.space.xs, alignItems: 'center' }}>
            <ActionBtn icon={<IconTrash size={14} />} label="Delete" danger onClick={deleteLink} />
            {isMobile && onClose && (
              <button onClick={onClose} title="Close inspector" aria-label="Close inspector" style={{ minWidth: '36px', minHeight: '36px', background: 'none', border: `1px solid ${d.border}`, borderRadius: t.radius.sm, color: d.textMuted, fontSize: t.fontSize.md, cursor: 'pointer', lineHeight: 1 }}><IconX size={14} /></button>
            )}
          </div>
        </div>
        </>}

        {!inDefine && <>
          {Field({ label: '' }, <div style={{ fontSize: t.fontSize.sm, color: d.text, marginBottom: t.space.sm }}>{nameOf(link.fromId)} → {nameOf(link.toId)}</div>)}
          {Field({ label: 'Basis' }, <CausalLinkBasis model={model} link={link} onOpenFormula={onSwitchToForms} />)}
        </>}

        {linkProvenance && Field({ label: 'Origin' },
          <ProvenanceOrigin
            entry={linkProvenance}
            isMobile={isMobile}
            onMarkReviewed={onChange ? () => onChange(markProvenanceReviewed(model, 'causalLinks', selectedId)) : undefined}
          />,
        )}

        {link.description && Field({ label: 'Description' }, <p>{link.description}</p>)}

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: t.space.sm }}>
          {/* UX-28: polarity used to be shown here read-only (baked into the
              summary line above, next to the fromId → toId names) — the
              polarity BADGE on the canvas edge itself is the only place
              that could ever change it, and that badge is mouse-only. This
              is the keyboard-reachable equivalent: same '+'/'-' values
              CausalLinkEdge.jsx's own toggle writes, so either control
              stays in sync with the other. */}
          {Field({ label: 'Polarity' },
            <select value={link.polarity || (inDefine ? '' : '+')} onChange={e => updateLink({ polarity: e.target.value, polaritySource: 'manual' })} style={inStyle}>
              {inDefine && <option value="" disabled>Unspecified</option>}
              <option value="unknown">Unknown</option><option value="+">+ (increases)</option>
              <option value="-">− (decreases)</option>
            </select>,
          )}
          {Field({ label: 'Delay' },
            <select value={link.delay || 'none'} onChange={e => updateLink({ delay: e.target.value })} style={inStyle}>
              <option value="none">None</option>
              <option value="short">Short</option>
              <option value="long">Long</option>
            </select>,
          )}
          {Field({ label: 'Confidence' },
            <input type="number" min="0" max="1" step="0.1" value={link.confidence ?? ''} onChange={e => updateLink({ confidence: e.target.value === '' ? undefined : Number(e.target.value) })} style={inStyle} />,
          )}
        </div>

        {inferredPolarity && (
          <div style={{ display: 'flex', alignItems: 'center', gap: t.space.xs, marginTop: `-${t.space.xs}`, marginBottom: t.space.md, fontSize: t.fontSize.xs, color: d.textMuted }}>
            <IconAlertTriangle size={12} />
            <span>{`Equation suggests '${inferredPolarity}' here`}</span>
            <button
              onClick={() => updateLink({ polarity: inferredPolarity, polaritySource: 'equation' })}
              style={{ padding: '2px 8px', border: `1px solid ${d.border}`, borderRadius: t.radius.sm, background: 'none', color: d.accent, cursor: 'pointer', fontSize: t.fontSize.xs }}
            >Accept</button>
          </div>
        )}

        {unprovenSign && (
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: t.space.xs, marginTop: `-${t.space.xs}`, marginBottom: t.space.md, fontSize: t.fontSize.xs, color: d.textMuted }}>
            <IconAlertTriangle size={12} />
            <span style={{ flex: '1 1 12em' }}>Loop can&apos;t check this sign from the equation, so loops through this arrow are marked R?/B?.</span>
            <button
              onClick={() => updateLink({ polaritySource: 'manual' })}
              style={{ padding: '2px 8px', border: `1px solid ${d.border}`, borderRadius: t.radius.sm, background: 'none', color: d.accent, cursor: 'pointer', fontSize: t.fontSize.xs }}
            >{`Confirm '${link.polarity === '-' ? '−' : '+'}'`}</button>
          </div>
        )}

        <BackingSection model={model} onChange={onChange} d={d} inStyle={inStyle} Field={Field} targetType="causal_link" targetId={selectedId} onSwitchToForms={onSwitchToForms} />
        <CommentsSection anchorType="causal_link" anchorId={selectedId} anchorLabel={`${nameOf(link.fromId)} → ${nameOf(link.toId)}`} />
      </div>
    );
  }

  // One way to "go to" an element, whichever prop the host supplied.
  //
  // `onReveal` (the canvas's focusOnCanvas) selects, unhides the variable's
  // kind, leaves Stocks & flows if needed and centres the viewport — the only
  // one that actually takes the reader to the element. `onSelect` selects
  // only. `onSelectNode` is what RightPanel forwards on desktop (the tab
  // shell renamed the prop), and reading ONLY `onSelect` here left the
  // variable view without its Explain section on desktop and made a name in
  // the formula outline a span that promised a click and did nothing.
  const selectNode = onReveal || onSelect || onSelectNode || null;

  // A sub-model container (ADR-024) — its interface (ADR-042) and how it
  // works. The canvas selects it as `subModel:<id>`.
  if (selectedType === 'subModel') {
    const subModelId = selectedId.startsWith('subModel:') ? selectedId.slice('subModel:'.length) : selectedId;
    const subModel = (model.subModels || []).find(sm => sm && sm.id === subModelId);
    if (!subModel) return null;
    return (
      <div style={{ padding: t.space.md, display: 'flex', flexDirection: 'column', gap: t.space.md }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: t.space.sm }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: t.space.sm, minWidth: 0 }}>
            <span style={{ width: '10px', height: '10px', borderRadius: '50%', background: subModel.color || d.accent, flexShrink: 0 }} />
            <span style={{ fontSize: t.fontSize.sm, fontWeight: t.fontWeight.bold, color: d.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{subModel.name || 'Sub-model'}</span>
            <span style={{ fontSize: t.fontSize.xs, fontWeight: t.fontWeight.bold, letterSpacing: t.letterSpacing.label, color: d.textMuted }}>SUB-MODEL</span>
          </div>
          {isMobile && onClose && (
            <button onClick={onClose} title="Close inspector" aria-label="Close inspector" style={{ minWidth: '36px', minHeight: '36px', background: 'none', border: `1px solid ${d.border}`, borderRadius: t.radius.sm, color: d.textMuted, fontSize: t.fontSize.md, cursor: 'pointer', lineHeight: 1 }}><IconX size={14} /></button>
          )}
        </div>
        <SubModelInterfacePanel model={model} subModelId={subModelId} onChange={onChange} onSelect={selectNode} />
        <SubModelTestsPanel model={model} subModelId={subModelId} onChange={onChange} />
        <ExplainSubModelSection model={model} subModelId={subModelId} onSelect={selectNode} onAskAbout={onAskAboutModel} validation={validation} />
      </div>
    );
  }

  if (selectedType === 'feedbackLoop') {
    const { reinforcing, balancing } = detectLoops(model);
    const loop = selectedLoop?.stableId === selectedId ? selectedLoop : [...reinforcing, ...balancing].find(l => l.stableId === selectedId);
    if (!loop) return null;

    const allVars = [...(model.stocks || []), ...(model.flows || []), ...(model.auxiliaries || []), ...(model.constants || [])];
    const nameOf = id => allVars.find(v => v.id === id)?.name || id;
    // UX-24: loop type (R/B) is model semantics, not status — same
    // blue/orange pair LoopsPanel.jsx's own chips use; the R/B letter
    // already carries the meaning.
    const loopColor = loop.type === 'R' ? d.polarityPositive : d.polarityNegative;

    return (
      <div style={{ padding: t.space.md }}>
        <div style={{ ...t.typo.heading, color: d.text, marginBottom: t.space.sm }}>Loop Inspector</div>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: t.space.sm, marginBottom: t.space.md }}>
          <span style={{ fontSize: t.fontSize.xs, fontWeight: t.fontWeight.bold, letterSpacing: t.letterSpacing.label, color: loopColor, padding: '4px 8px', background: loopColor + '18', borderRadius: t.radius.sm }}>
            {loop.label} · {loop.type === 'R' ? 'REINFORCING' : 'BALANCING'}
          </span>
          {isMobile && onClose && (
            <button onClick={onClose} title="Close inspector" aria-label="Close inspector" style={{ minWidth: '36px', minHeight: '36px', background: 'none', border: `1px solid ${d.border}`, borderRadius: t.radius.sm, color: d.textMuted, fontSize: t.fontSize.md, cursor: 'pointer', lineHeight: 1 }}><IconX size={14} /></button>
          )}
        </div>

        {onFocusLoop && (
          <button type="button" onClick={() => onFocusLoop(loop.stableId)}
            style={{ marginBottom: t.space.md, padding: '6px 10px', minHeight: '32px', border: `1px solid ${d.border}`, borderRadius: t.radius.sm,
              background: 'none', color: d.accent, cursor: 'pointer', fontSize: t.fontSize.xs }}>Explore loop</button>
        )}
        {Field({ label: 'Mechanism name' }, <input aria-label="Mechanism name" type="text" value={model.loopNames?.[selectedId] || ''}
          placeholder="Name this feedback mechanism" readOnly={!onChange} style={inStyle}
          onChange={event => {
            const loopNames = { ...(model.loopNames || {}) };
            if (event.target.value.trim()) loopNames[selectedId] = event.target.value; else delete loopNames[selectedId];
            onChange?.({ ...model, loopNames });
          }} />)}
        {Field({ label: 'Members' }, <div style={{ fontSize: t.fontSize.sm, color: d.text }}>{loop.nodeIds.map(nameOf).join(' → ')}</div>)}
        {Field({ label: 'How much it matters' }, <LoopShareLine stableId={loop.stableId} withNotice />)}

        <BackingSection model={model} onChange={onChange} d={d} inStyle={inStyle} Field={Field} targetType="feedback_loop" targetId={selectedId} onSwitchToForms={onSwitchToForms} />
      </div>
    );
  }

  if (selectedType === 'referenceMode') {
    const rm = (model.referenceModes || []).find(r => r.id === selectedId);
    if (!rm) return null;

    function updateRM(patch) {
      onChange({ ...model, referenceModes: (model.referenceModes || []).map(r => r.id === selectedId ? { ...r, ...patch } : r) });
    }
    function deleteRM() {
      onChange({ ...model, referenceModes: (model.referenceModes || []).filter(r => r.id !== selectedId) });
      if (onClose) onClose();
    }

    return (
      <div style={{ padding: t.space.md }}>
        <div style={{ ...t.typo.heading, color: d.text, marginBottom: t.space.sm }}>Reference Mode Inspector</div>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: t.space.sm, marginBottom: t.space.md }}>
          <span style={{ fontSize: t.fontSize.xs, fontWeight: t.fontWeight.bold, letterSpacing: t.letterSpacing.label, color: d.accent, padding: '4px 8px', background: d.accent + '18', borderRadius: t.radius.sm }}>REFERENCE MODE</span>
          <div style={{ display: 'flex', gap: t.space.xs, alignItems: 'center' }}>
            <ActionBtn icon={<IconTrash size={14} />} label="Delete" danger onClick={deleteRM} />
            {isMobile && onClose && (
              <button onClick={onClose} title="Close inspector" aria-label="Close inspector" style={{ minWidth: '36px', minHeight: '36px', background: 'none', border: `1px solid ${d.border}`, borderRadius: t.radius.sm, color: d.textMuted, fontSize: t.fontSize.md, cursor: 'pointer', lineHeight: 1 }}><IconX size={14} /></button>
            )}
          </div>
        </div>

        {Field({ label: 'Description' },
          <textarea value={rm.description || ''} rows={4} placeholder="What behavior over time does this describe?" onChange={e => updateRM({ description: e.target.value })} style={{ ...inStyle, resize: 'vertical' }} />,
        )}
        {Field({ label: 'Trend sketch' },
          <input type="text" value={rm.trendSketch || ''} placeholder="e.g. rises steadily then plateaus" onChange={e => updateRM({ trendSketch: e.target.value })} style={inStyle} />,
        )}

        {Field({ label: 'Sketch curve' },
          <ReferenceModeCurveEditor sketchData={rm.sketchData || []} onChange={pts => updateRM({ sketchData: pts })} />,
        )}

        {Field({ label: 'Sketch data' },
          <DataPointsEditor
            points={rm.sketchData || []}
            onChange={pts => updateRM({ sketchData: pts })}
            label="Sketch points"
            stopTime={model.experimentDefaults?.stopTime}
            experimentDefaults={model.experimentDefaults}
          />,
        )}

        {Field({ label: 'Linked empirical evidence' },
          <select value={rm.evidenceId || ''} onChange={e => updateRM({ evidenceId: e.target.value || null })} style={inStyle}>
            <option value="">None</option>
            {(model.evidence || []).filter(ev => ev.type === 'data' && (ev.dataPoints || []).length > 0).map(ev =>
              <option key={ev.id} value={ev.id}>{ev.description || ev.id}</option>,
            )}
          </select>,
        )}

        <BackingSection model={model} onChange={onChange} d={d} inStyle={inStyle} Field={Field} targetType="reference_mode" targetId={selectedId} onSwitchToForms={onSwitchToForms} />
      </div>
    );
  }

  const listKey = { stock: 'stocks', flow: 'flows', auxiliary: 'auxiliaries', constant: 'constants', tableFunction: 'tableFunctions' }[selectedType];
  const item = (model[listKey] || []).find(v => v.id === selectedId);
  const backingElements = (() => {
    if (!item) return [];
    const subs = getSubscripts(item);
    if (subs.length === 0) return [];
    const rangeById = Object.fromEntries((model.subscriptRanges || []).map(r => [r.id, r]));
    return elementsOfSubscripts(subs, rangeById);
  })();
  if (!item) return null;

  // Routes through the same updateVariableField every other editor uses
  // (Details, Table) — critically, a `name` patch goes through
  // renameVariableEverywhere instead of a bare merge, so retyping a
  // variable's name here propagates to every equation that references it
  // instead of silently orphaning them. Equation edits still get their
  // causal-link resync the same way.
  function updateItem(patch) {
    onChange(updateVariableField(model, listKey, selectedId, patch));
  }

  const typeLabel = NODE_LABELS[selectedType]?.badge || selectedType.toUpperCase();
  const typeColor = { stock: d.sdStock.border, flow: d.sdFlow.border, auxiliary: d.sdAux.border, constant: d.sdConstant.border, tableFunction: d.sdTable.border }[selectedType] || d.accent;
  const elementProvenance = provenanceFor(model, 'elements', selectedId);

  return (
    <div style={{ padding: t.space.md }}>
      {/* On a phone the Variable tab already says what this is, so the heading
          is kept for screen readers only and the badge joins the button row. */}
      {isMobile
        ? <span style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap' }}>Variable Inspector</span>
        : <div style={{ ...t.typo.heading, color: d.text, marginBottom: t.space.sm }}>Variable Inspector</div>}
      {/* Header: type badge + touch-accessible node actions (mirrors the
          desktop right-click context menu, since long-press/right-click isn't
          reliable across all touch browsers) + optional mobile close button. */}
      <div data-testid="inspector-actions" style={{ display: 'flex', flexWrap: isMobile ? 'nowrap' : 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: t.space.sm, marginBottom: t.space.md }}>
        <span style={{ flexShrink: 0, fontSize: t.fontSize.xs, fontWeight: t.fontWeight.bold, letterSpacing: t.letterSpacing.label, color: typeColor, padding: '4px 8px', background: typeColor + '18', borderRadius: t.radius.sm }}>{typeLabel}</span>
        <div style={{ display: 'flex', flexWrap: isMobile ? 'nowrap' : 'wrap', gap: t.space.xs, alignItems: 'center' }}>
          {/* Icons match SelectionToolbar.jsx's multi-select toolbar (Icon.jsx's
              IconTrash/IconDuplicate), which established this icon set first — keep them in sync. */}
          {onReveal && <ActionBtn icon={<IconTarget size={14} />} label="Locate" iconOnly={isMobile} onClick={() => onReveal(selectedId, selectedType)} />}
          {onShowInExplorer && <ActionBtn icon={isMobile ? <IconListLocate size={14} /> : <IconSearch size={14} />} label="Show in Explorer" iconOnly={isMobile} onClick={() => onShowInExplorer(selectedId, selectedType)} />}
          {onExplore && <ActionBtn icon={<IconSearch size={14} />} label="Explore connections" iconOnly={isMobile} onClick={() => onExplore(selectedId)} />}
          {/* Rename (R3): triggers the same on-canvas EditableLabel edit mode
              double-click already opens — see EditableLabel.jsx's
              startEditing prop — rather than duplicating a second name
              editor here next to the Name field below. */}
          {onRequestRename && !isMobile && <ActionBtn icon={<IconPencil size={14} />} label="Rename" onClick={onRequestRename} />}
          {/* More (R2): the node right-click menu ("Add ghost"/"Add ghost
              here" has no other path at all) opened from a real button
              instead of relying on long-press-to-contextmenu, which React
              Flow's own pan/select handling often intercepts on touch before
              it fires. Anchored under this button rather than at a
              click/tap point, since a tap has no "cursor position" the way
              a right-click does. */}
          {onOpenMenu && (
            <ActionBtn
              icon={<IconMoreHorizontal size={14} />} label="More" iconOnly={isMobile}
              onClick={e => { const r = e.currentTarget.getBoundingClientRect(); onOpenMenu(r.left, r.bottom + 4); }}
            />
          )}
          {!onOpenMenu && onDuplicate && <ActionBtn icon={<IconDuplicate size={14} />} label="Duplicate" onClick={() => onDuplicate(selectedId, selectedType)} />}
          {!onOpenMenu && onDelete && <ActionBtn icon={<IconTrash size={14} />} label="Delete" danger onClick={() => onDelete(selectedId, selectedType)} />}
          {isMobile && onClose && (
            <button
              onClick={onClose} title="Close inspector" aria-label="Close inspector"
              style={{ minWidth: '36px', minHeight: '36px', background: 'none', border: `1px solid ${d.border}`, borderRadius: t.radius.sm, color: d.textMuted, fontSize: t.fontSize.md, cursor: 'pointer', lineHeight: 1 }}
            ><IconX size={14} /></button>
          )}
        </div>
      </div>

      {elementProvenance && (
        <div style={{ marginBottom: t.space.md }} data-testid="element-provenance">
          <div style={{ fontSize: t.fontSize.xs, fontWeight: t.fontWeight.semibold, color: d.textMuted, marginBottom: 4 }}>Origin</div>
          <ProvenanceOrigin
            entry={elementProvenance}
            isMobile={isMobile}
            onMarkReviewed={onChange ? () => onChange(markProvenanceReviewed(model, 'elements', selectedId)) : undefined}
          />
        </div>
      )}

      {Field({ label: 'Name' },
        <input type="text" value={item.name || ''} onChange={e => updateItem({ name: e.target.value })} style={inStyle} />,
      )}

      {(selectedType === 'stock' || selectedType === 'flow' || selectedType === 'auxiliary' || selectedType === 'constant') &&
        Field({ label: 'Description' },
          // Taller by default everywhere so notes don't need a manual resize
          // on every visit; mobile still keeps a little headroom for the
          // bottom-sheet inspector, but four lines fit comfortably.
          <textarea
            value={item.description || ''} rows={isMobile ? 4 : 6} placeholder="Optional notes about this variable"
            onChange={e => updateItem({ description: e.target.value })}
            style={{ ...inStyle, resize: 'vertical' }}
          />,
        )}

      {(selectedType === 'stock' || selectedType === 'flow' || selectedType === 'auxiliary') &&
        Field({ label: 'Units' },
          <input type="text" value={item.units || ''} onChange={e => updateItem({ units: e.target.value })} style={inStyle} />,
        )}

      {selectedType === 'stock' && (
        <>
          <EquationEditor
            label="Initial Value" value={item.initialEquation}
            onChange={v => updateItem({ initialEquation: v })}
            variableNames={getVariableNames(model, 'stock-initial')}
            placeholder="e.g. 100"
            model={model} ownerId={selectedId} ownerKind="stock-initial"
          />
          <PatternChips
            model={model} ownerId={selectedId} ownerKind="stock-initial"
            onPick={pattern => setSelectedPattern(pattern)}
          />
        </>
      )}

      {(selectedType === 'flow' || selectedType === 'auxiliary') && (
        <>
          <EquationEditor
            label="Equation" value={item.equation}
            onChange={v => updateItem({ equation: v })}
            variableNames={getVariableNames(model, selectedType === 'flow' ? 'flow' : 'auxiliary', selectedId)}
            model={model} ownerId={selectedId} ownerKind={selectedType === 'flow' ? 'flow' : 'auxiliary'}
          />
          <PatternChips
            model={model} ownerId={selectedId} ownerKind={selectedType === 'flow' ? 'flow' : 'auxiliary'}
            onPick={pattern => setSelectedPattern(pattern)}
          />
        </>
      )}

      {(selectedType === 'stock' || selectedType === 'flow' || selectedType === 'auxiliary') && (
        <div style={{ marginTop: t.space.sm }}>
          {/* Plan A: the formula read as a structure. A reading layer only —
              nothing is written, and the equation above is untouched. It
              sits directly under the field the reader is looking at, rather
              than in a separate panel, so "what is this name?" is answered
              where the name is. */}
          <ExplainSection model={model} variableId={selectedId} onSelect={selectNode} onAskAbout={onAskAboutModel} validation={validation} />
        </div>
      )}

      {['stock', 'flow', 'auxiliary', 'constant', 'tableFunction'].includes(selectedType) && selectNode && (() => {
        const ghostRows = describeGhostsOf(model, selectedId);
        if (!ghostRows.length) return null;
        return (
          <div style={{ marginTop: t.space.sm }} data-testid="ghost-list">
            <div style={{ ...t.typo.heading, color: d.text, marginBottom: t.space.xs }}>
              {ghostRows.length === 1 ? '1 ghost' : `${ghostRows.length} ghosts`}
            </div>
            {ghostRows.map(r => (
              <button
                key={r.entryId} type="button" data-testid="ghost-row"
                onClick={() => selectNode(r.nodeId)}
                style={{ display: 'block', width: '100%', textAlign: 'left', background: 'none', border: `1px solid ${d.border}`, borderRadius: t.radius.sm, color: d.text, fontSize: t.fontSize.sm, padding: '6px 8px', marginBottom: t.space.xs, cursor: 'pointer' }}
              >
                Ghost {r.index}{r.near ? ` – next to ${r.near}` : ''}
              </button>
            ))}
          </div>
        );
      })()}

      {selectedPattern && (
        <div style={{ marginTop: t.space.sm }}>
          <PatternSlotForm
            pattern={selectedPattern}
            model={model}
            ownerId={selectedId}
            ownerKind={selectedType === 'stock' ? 'stock-initial' : selectedType === 'flow' ? 'flow' : 'auxiliary'}
            placement="inline"
            existingEquation={selectedType === 'stock' ? item.initialEquation : item.equation}
            onConfirm={eq => {
              setSelectedPattern(null);
              if (selectedType === 'stock') updateItem({ initialEquation: eq });
              else updateItem({ equation: eq });
            }}
            onCancel={() => setSelectedPattern(null)}
          />
        </div>
      )}

      {selectedType === 'stock' && Field({ label: '' },
        <label style={{ display: 'flex', alignItems: 'center', gap: t.space.xs, cursor: 'pointer', color: d.text, fontSize: t.fontSize.sm }}>
          <input type="checkbox" checked={!!item.nonNegative} onChange={e => updateItem({ nonNegative: e.target.checked })} />
          Non-negative
        </label>,
      )}

      {selectedType === 'flow' && (
        <div>
          {Field({ label: `Source ${NODE_LABELS.stock.singular}` },
            <select ref={sourceStockRef} value={item.sourceStockId || ''} onChange={e => updateItem({ sourceStockId: e.target.value || null })} style={inStyle}>
              <option value="">Cloud (exogenous)</option>
              {(model.stocks || []).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>,
          )}
          {Field({ label: `Dest ${NODE_LABELS.stock.singular}` },
            <select ref={destStockRef} value={item.destStockId || ''} onChange={e => updateItem({ destStockId: e.target.value || null })} style={inStyle}>
              <option value="">Cloud (exogenous)</option>
              {(model.stocks || []).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>,
          )}
        </div>
      )}

      {selectedType === 'constant' && (() => {
        // Bug fix: this used to be a single unconditional number input
        // bound straight to item.value, regardless of shape. For a
        // subscripted constant, item.value is a per-element object (e.g.
        // {Boston: 10, NYC: 20}, see FormsEditor.jsx's own constant editor)
        // -- touching that input replaced the whole object with a single
        // Number() (NaN if the field was ever empty), silently destroying
        // every element's value. It also ignored isBoolean entirely. Now
        // mirrors FormsEditor.jsx's exact three-way branch (subscripted /
        // boolean / plain scalar), using the same getSubscripts/
        // hasSubscripts helpers it does.
        const itemHasSubs = hasSubscripts(item);
        const rangeById = Object.fromEntries((model.subscriptRanges || []).map(r => [r.id, r]));
        const compositeElements = itemHasSubs ? elementsOfSubscripts(getSubscripts(item), rangeById) : [];
        return (
          <div>
            {Field({ label: 'Units' }, <input type="text" value={item.units || ''} onChange={e => updateItem({ units: e.target.value })} style={inStyle} />)}
            {itemHasSubs ? (
              <>
                {/* Read-only, same "preview here, edit for real elsewhere"
                    treatment as the Table Function block below -- there is
                    no per-element editing UI in the Inspector at all, so
                    there's nothing here that could clobber an element's
                    value. */}
                {Field({ label: 'Value per element' },
                  <div style={{ maxHeight: '140px', overflowY: 'auto', border: `1px solid ${d.border}`, borderRadius: t.radius.sm }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: t.fontSize.xs }}>
                      <tbody>
                        {compositeElements.map(key =>
                          <tr key={key}>
                            <td style={{ padding: '2px 6px', color: d.textMuted }}>{key.split('|').join(', ')}</td>
                            <td style={{ padding: '2px 6px', textAlign: 'right' }}>{item.value?.[key] ?? ''}</td>
                          </tr>,
                        )}
                      </tbody>
                    </table>
                  </div>,
                )}
                <p style={{ fontSize: t.fontSize.xs, color: d.textMuted, marginTop: `-${t.space.sm}` }}>Per-element values are edited on the Design tab's Details → Constants form.</p>
              </>
            ) : item.isBoolean ? (
              Field({ label: 'Value' },
                <label style={{ display: 'flex', alignItems: 'center', gap: t.space.sm, cursor: 'pointer', fontSize: t.fontSize.base, color: d.text }}>
                  <input type="checkbox" checked={!!item.value} onChange={e => updateItem({ value: e.target.checked ? 1 : 0 })} />
                  {item.value ? 'ON' : 'OFF'}
                </label>,
              )
            ) : (
              Field({ label: 'Value' }, <input type="number" step="any" value={item.value ?? ''} onChange={e => updateItem({ value: Number(e.target.value) })} style={inStyle} />)
            )}
          </div>
        );
      })()}

      {/* Every stock/flow/auxiliary/constant/table-function row carries
          description/subModelId fields, editable here as well as from Details →
          FormsEditor.jsx, so a quick canvas edit doesn't need a tab switch.
          Annotations don't have these fields in the data model, so this is
          intentionally gated to the five variable kinds. Subscript
          assignment is Details-only — a subscripted constant's value editor
          (one input per element) doesn't have a compact form that fits this
          panel. */}
      {(selectedType === 'stock' || selectedType === 'flow' || selectedType === 'auxiliary' || selectedType === 'constant' || selectedType === 'tableFunction') &&
        <SectorSelector model={model} value={item.subModelId} onChange={v => updateItem({ subModelId: v })} />
      }

      {(selectedType === 'stock' || selectedType === 'flow' || selectedType === 'auxiliary' || selectedType === 'constant') &&
        <BackingSection
          model={model} onChange={onChange} d={d} inStyle={inStyle} Field={Field}
          targetType={selectedType === 'stock' ? 'stock' : selectedType === 'flow' ? 'flow' : 'variable'}
          targetId={selectedId}
          elements={backingElements}
          onSwitchToForms={onSwitchToForms}
        />
      }

      {selectedType === 'tableFunction' && (
        <div>
          {Field({ label: 'Input variable' },
            <select
              value={item.inputVariableId || ''}
              onChange={e => updateItem({ inputVariableId: e.target.value || null })}
              style={inStyle}
            >
              <option value="">Select…</option>
              {[...(model.stocks || []), ...(model.flows || []), ...(model.auxiliaries || []), ...(model.constants || [])].map(v =>
                <option key={v.id} value={v.id}>{v.name}</option>,
              )}
            </select>,
          )}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: t.space.sm, marginBottom: t.space.md }}>
            {Field({ label: 'Output units' }, <input type="text" value={item.outputUnits || ''} onChange={e => updateItem({ outputUnits: e.target.value })} style={inStyle} />)}
            {Field({ label: 'Interpolation' },
              <select
                value={item.interpolation || 'linear'}
                onChange={e => updateItem({ interpolation: e.target.value })}
                style={inStyle}
              >
                <option value="linear">Linear</option>
                <option value="discrete">Discrete</option>
              </select>,
            )}
          </div>
          {Field({ label: 'Data points' },
            <div style={{ maxHeight: '140px', overflowY: 'auto', border: `1px solid ${d.border}`, borderRadius: t.radius.sm }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: t.fontSize.xs }}>
                <thead>
                  <tr>
                    <th style={{ padding: '4px 6px', borderBottom: `1px solid ${d.border}`, textAlign: 'right', color: d.textMuted }}>X</th>
                    <th style={{ padding: '4px 6px', borderBottom: `1px solid ${d.border}`, textAlign: 'right', color: d.textMuted }}>Y</th>
                  </tr>
                </thead>
                <tbody>
                  {(item.xyData || []).map((row, i) =>
                    <tr key={i}>
                      <td style={{ padding: '2px 6px' }}>{row.x}</td>
                      <td style={{ padding: '2px 6px' }}>{row.y}</td>
                    </tr>,
                  )}
                </tbody>
              </table>
            </div>,
          )}
          {onSwitchToForms && (
            <button
              onClick={() => onSwitchToForms(selectedId)}
              style={{ marginTop: t.space.sm, width: '100%', padding: '7px 10px', background: 'none', border: `1px solid ${d.border}`, borderRadius: t.radius.sm, color: d.accent, fontSize: t.fontSize.xs, cursor: 'pointer', fontWeight: t.fontWeight.medium }}
            >Edit in Details → Table Functions</button>
          )}
        </div>
      )}
      {['stock', 'flow', 'auxiliary', 'constant'].includes(selectedType) && (
        <CommentsSection anchorType="variable" anchorId={selectedId} anchorLabel={item.name} />
      )}
    </div>
  );
}
