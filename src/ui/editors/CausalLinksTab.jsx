import { useEffect, useMemo, useRef, useState } from 'react';
import { causalLinkBasis } from '../../engine/causalLinkBasis.js';
import { provenanceFor, removeProvenance, markProvenanceReviewed, entryNeedsReview } from '../../engine/provenance.js';
import InspectorPanel from '../visual-designer/InspectorPanel.jsx';
import ProvenanceChip from '../shared/ProvenanceChip.jsx';
import { backingStatus } from '../visual-designer/panels/EvidenceCoveragePanel.jsx';
import ConfirmDialog from '../shared/ConfirmDialog.jsx';
import { useTheme } from '../shared/ThemeContext.jsx';
import t from '../shared/tokens.js';
import { IconTrash } from '../shared/Icon.jsx';
import RelationshipFocus from '../visual-designer/RelationshipFocus.jsx';

export function causalLinkRows(model) {
  const variables = new Map(['stocks', 'flows', 'auxiliaries', 'constants', 'tableFunctions']
    .flatMap(key => model[key] || []).map(v => [v.id, v]));
  // Dangling backing references are not evidence coverage.
  const backing = (model.backingLinks || []).filter(bl =>
    (bl.recordType === 'evidence' ? model.evidence : bl.recordType === 'assumption' ? model.assumptions : [])
      ?.some(record => record.id === bl.recordId));
  return (model.causalLinks || []).map(link => {
    const source = variables.get(link.fromId), destination = variables.get(link.toId);
    const basis = causalLinkBasis(model, link);
    const coverage = backingStatus(backing, 'causal_link', link.id);
    return { link, from: source?.name || 'Missing source', to: destination?.name || 'Missing destination',
      relationship: link.polarity === '+' ? 'Positive' : link.polarity === '-' ? 'Negative' : 'Unspecified',
      basis, canShow: !!source && !!destination,
      provenance: provenanceFor(model, 'causalLinks', link.id),
      status: basis.consistency === 'check' ? 'Check relationship' : coverage === 'unbacked' ? 'Needs evidence' : 'Supported',
      statusDetail: basis.consistency === 'check' ? basis.explanation
        : coverage === 'unbacked' ? 'No evidence or assumptions are attached. This is separate from equation consistency.'
          : coverage === 'assumed' ? 'Backed by an assumption. This does not establish equation consistency.'
            : 'Backed by evidence. This does not establish equation consistency.',
    };
  });
}

export default function CausalLinksTab({ model, onChange, selectedId, onOpenDefine, renderFormulaEditor, isMobile }) {
  const { C: d } = useTheme();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [polarity, setPolarity] = useState('');
  const [status, setStatus] = useState('');
  const [origin, setOrigin] = useState('');
  const [pendingDeleteId, setPendingDeleteId] = useState(null);
  const [focus, setFocus] = useState(null);
  const [expandedIds, setExpandedIds] = useState(() => new Set(selectedId ? [selectedId] : []));
  const entryRefs = useRef(new Map());
  // Existing direct navigation (e.g. from an evidence record) opens that
  // relationship; ordinary browsing starts with every entry collapsed.
  useEffect(() => {
    if (!selectedId) return;
    setExpandedIds(prev => prev.has(selectedId) ? prev : new Set([...prev, selectedId]));
    const frame = requestAnimationFrame(() => {
      const entry = entryRefs.current.get(selectedId);
      entry?.focus({ preventScroll: true });
      entry?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    return () => cancelAnimationFrame(frame);
  }, [selectedId]);
  const rows = useMemo(() => causalLinkRows(model), [model]);
  const hasAIProvenance = rows.some(row => row.provenance);
  const originMatches = row => {
    if (!origin) return true;
    if (origin === 'needs-review') return entryNeedsReview(row.provenance);
    if (origin === 'ai-inferred') return row.provenance?.basis === 'inferred';
    if (origin === 'ai-stated') return row.provenance?.basis === 'stated';
    if (origin === 'ai-unreviewed') return row.provenance?.review === 'unreviewed';
    return true;
  };
  const shown = rows.filter(row => row.from.toLowerCase().includes(from.toLowerCase())
    && row.to.toLowerCase().includes(to.toLowerCase())
    && (!polarity || row.relationship === polarity) && (!status || row.status === status)
    && originMatches(row));
  const pending = rows.find(row => row.link.id === pendingDeleteId);
  const fieldStyle = { width: '100%', boxSizing: 'border-box', minHeight: 44, padding: '6px 8px', color: d.text, background: d.inputBg, border: `1px solid ${d.border}`, borderRadius: t.radius.sm };
  const buttonStyle = { minHeight: 44, padding: '6px 10px', color: d.accent, background: 'none', border: `1px solid ${d.border}`, borderRadius: t.radius.sm, cursor: 'pointer' };
  const badgeStyle = { fontSize: '10px', fontWeight: 600, color: d.textMuted, background: `${d.textMuted}18`, border: `1px solid ${d.textMuted}44`, borderRadius: 3, padding: '2px 7px', letterSpacing: '0.05em' };
  function toggle(id) {
    setExpandedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }
  return <section aria-label="Causal Links" style={{ minWidth: 0, padding: t.space.sm, color: d.text }}>
    <p style={{ color: d.textMuted, fontSize: t.fontSize.sm }}>Expand a relationship to view its details. Equation consistency and evidence coverage are checked separately.</p>
    <div style={{ display: 'grid', gridTemplateColumns: isMobile ? 'repeat(2, minmax(0, 1fr))' : `repeat(${hasAIProvenance ? 5 : 4}, minmax(0, 1fr))`, gap: t.space.sm, marginBottom: t.space.sm }}>
      <label>From<input aria-label="Filter From" placeholder="Source name…" value={from} onChange={e => setFrom(e.target.value)} style={fieldStyle} /></label>
      <label>To<input aria-label="Filter To" placeholder="Destination name…" value={to} onChange={e => setTo(e.target.value)} style={fieldStyle} /></label>
      <label>Relationship<select aria-label="Filter relationship" value={polarity} onChange={e => setPolarity(e.target.value)} style={fieldStyle}>
        <option value="">All relationships</option>{['Positive', 'Negative', 'Unspecified'].map(value => <option key={value}>{value}</option>)}
      </select></label>
      <label>Status<select aria-label="Filter status" value={status} onChange={e => setStatus(e.target.value)} style={fieldStyle}>
        <option value="">All statuses</option>{['Supported', 'Needs evidence', 'Check relationship'].map(value => <option key={value}>{value}</option>)}
      </select></label>
      {hasAIProvenance && <label>Origin<select aria-label="Filter origin" value={origin} onChange={e => setOrigin(e.target.value)} style={fieldStyle}>
        <option value="">All origins</option>
        <option value="needs-review">Needs review</option>
        <option value="ai-inferred">AI inferred</option>
        <option value="ai-stated">AI stated</option>
        <option value="ai-unreviewed">AI unreviewed</option>
      </select></label>}
    </div>
    <button style={buttonStyle} onClick={() => { setFrom(''); setTo(''); setPolarity(''); setStatus(''); setOrigin(''); }}>Clear filters</button>
    <p role="status">{shown.length} of {rows.length} relationships</p>
    {shown.length === 0 ? <p>{rows.length ? 'No relationships match these filters.' : 'No causal links yet.'}</p>
      : <div style={{ display: 'flex', flexDirection: 'column', gap: t.space.sm }}>
        {shown.map(row => {
          const expanded = expandedIds.has(row.link.id);
          return <article key={row.link.id} aria-label={`${row.from} to ${row.to}`} tabIndex={-1}
            ref={entry => { if (entry) entryRefs.current.set(row.link.id, entry); else entryRefs.current.delete(row.link.id); }}
            style={{ background: d.bg, border: `1px solid ${d.textMuted}33`, borderLeft: `3px solid ${d.textMuted}`, borderRadius: 6, padding: t.space.md, display: 'flex', flexDirection: 'column', gap: t.space.sm, minWidth: 0 }}>
            <div style={{ display: 'flex', gap: t.space.sm, alignItems: 'center', minWidth: 0 }}>
              <button type="button" aria-expanded={expanded} aria-label={`${expanded ? 'Collapse' : 'Expand'} ${row.from} to ${row.to}`} onClick={() => toggle(row.link.id)}
                style={{ background: 'none', border: 'none', cursor: 'pointer', padding: '2px 3px', color: d.text, display: 'flex', alignItems: 'center', gap: t.space.sm, flex: 1, minWidth: 0, textAlign: 'left', minHeight: isMobile ? 44 : undefined }}>
                <span aria-hidden="true" style={{ color: d.textMuted, fontSize: '11px', flexShrink: 0 }}>{expanded ? '▾' : '▸'}</span>
                <span style={{ display: 'flex', flexWrap: 'wrap', gap: t.space.sm, alignItems: 'center', minWidth: 0, flex: 1 }}>
                  <span style={{ fontSize: t.fontSize.sm, fontWeight: t.fontWeight.medium, flex: '1 1 220px', minWidth: 0, overflowWrap: 'anywhere' }}>{row.from} → {row.to}</span>
                  <span style={badgeStyle}>{row.relationship}</span>
                  <span style={badgeStyle} title={row.statusDetail}>{row.status}</span>
                  {row.provenance && <ProvenanceChip entry={row.provenance} />}
                </span>
              </button>
              {row.provenance && row.provenance.review !== 'verified' && onChange && (
                <button
                  type="button"
                  aria-label={`Mark ${row.from} to ${row.to} reviewed`}
                  onClick={() => onChange(markProvenanceReviewed(model, 'causalLinks', row.link.id))}
                  style={{
                    padding: '4px 8px', minHeight: isMobile ? 44 : undefined, border: `1px solid ${d.border}`,
                    borderRadius: t.radius.sm, background: 'none', color: d.accent, cursor: 'pointer',
                    fontSize: t.fontSize.xs, flexShrink: 0,
                  }}
                >Mark reviewed</button>
              )}
              <button type="button" title={`Delete ${row.from} to ${row.to}`} aria-label={`Delete ${row.from} to ${row.to}`} onClick={() => setPendingDeleteId(row.link.id)}
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: d.textMuted, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '2px 4px', lineHeight: 1, flexShrink: 0, minWidth: isMobile ? 44 : undefined, minHeight: isMobile ? 44 : undefined }}><IconTrash size={14} /></button>
            </div>
            {expanded && <div role="region" aria-label={`Details ${row.from} to ${row.to}`}>
              <p style={{ fontSize: t.fontSize.xs, color: d.textMuted }}>{row.statusDetail}</p>
              <button style={{ ...buttonStyle, marginBottom: t.space.sm }} disabled={!row.canShow} title={!row.canShow ? 'An endpoint is missing' : undefined}
                onClick={event => setFocus({ id: row.link.id, trigger: event.currentTarget })}
                aria-label={`Explore ${row.from} to ${row.to} relationships`}>Explore link</button>
              <InspectorPanel selectedId={row.link.id} selectedType="causalLink" model={model} onChange={onChange}
                onSwitchToForms={onOpenDefine} onRequestDeleteLink={setPendingDeleteId} inDefine embedded isMobile={isMobile} />
            </div>}
          </article>;
        })}
      </div>}
    {focus && <RelationshipFocus model={model} onChange={onChange} linkId={focus.id}
      returnFocus={focus.trigger} onClose={() => setFocus(null)} renderFormulaEditor={renderFormulaEditor} />}
    {pending && <ConfirmDialog title="Delete causal link?" confirmLabel="Delete" danger onClose={() => setPendingDeleteId(null)}
      onConfirm={() => {
        onChange(removeProvenance({ ...model, causalLinks: (model.causalLinks || []).filter(link => link.id !== pending.link.id),
          backingLinks: (model.backingLinks || []).filter(bl => !(bl.targetType === 'causal_link' && bl.targetId === pending.link.id)) }, 'causalLinks', pending.link.id));
        if (selectedId === pending.link.id) onInspect(null);
      }}>
      <p>Delete the relationship from {pending.from} to {pending.to}?</p>
      <p>The source and destination formulas will stay unchanged. Associated evidence and assumption records will be kept; their attachments to this link will be removed.</p>
      {pending.basis.locations.length > 0 && <p>This equation dependency may be recreated if its formula is edited or causal links are rebuilt.</p>}
    </ConfirmDialog>}
  </section>;
}
