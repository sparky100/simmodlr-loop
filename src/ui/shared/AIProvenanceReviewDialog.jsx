import { useEffect, useMemo, useRef, useState } from 'react';
import t from './tokens.js';
import { useTheme } from './ThemeContext.jsx';
import { ProvenanceChip, provenanceExplanation } from './ProvenanceChip.jsx';
import { aiProvenanceItems, aiProvenanceSummary, markProvenanceReviewed } from '../../engine/provenance.js';

const KIND_LABELS = {
  stock: 'stock',
  flow: 'flow',
  auxiliary: 'auxiliary',
  constant: 'constant',
  tableFunction: 'table function',
  causalLink: 'causal link',
};

function itemContext(model, item) {
  if (item.kind === 'causalLink') {
    const link = (model.causalLinks || []).find(l => l.id === item.id);
    if (!link) return '';
    const polarity = link.polarity === '+' ? 'positive' : link.polarity === '-' ? 'negative' : 'direction unspecified';
    return `Relationship: ${polarity}`;
  }
  const groups = [
    ['stocks', 'Initial value'],
    ['flows', 'Equation'],
    ['auxiliaries', 'Equation'],
    ['constants', 'Value'],
    ['tableFunctions', 'Table function'],
  ];
  for (const [key, label] of groups) {
    const el = (model[key] || []).find(x => x.id === item.id);
    if (!el) continue;
    const value = key === 'stocks' ? el.initialEquation
      : key === 'constants' ? (el.value ?? '')
        : key === 'tableFunctions' ? (el.outputUnits || '')
          : el.equation;
    const parts = [];
    if (value !== undefined && value !== null && value !== '') parts.push(`${label}: ${value}`);
    if (el.units) parts.push(el.units);
    if (el.description) parts.push(el.description);
    return parts.join(' · ');
  }
  return '';
}

// A review surface available from any page. It overlays the current view and
// marks items reviewed in place, so reviewing causal links never navigates
// away from Define -> Causal Links. Closing returns to exactly where the
// person was. Accepting an AI proposal is still not verification: only the
// explicit Mark reviewed action sets review to verified.
export default function AIProvenanceReviewDialog({ model, onChange, onClose, readOnly = false }) {
  const { C: d } = useTheme();
  const dialogRef = useRef(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const [confirmAll, setConfirmAll] = useState(false);
  const items = useMemo(() => aiProvenanceItems(model).filter(item => item.needsReview), [model]);
  const summary = useMemo(() => aiProvenanceSummary(model), [model]);

  useEffect(() => {
    function onKey(e) { if (e.key === 'Escape') onCloseRef.current(); }
    window.addEventListener('keydown', onKey);
    const raf = requestAnimationFrame(() => dialogRef.current?.querySelector('button')?.focus());
    return () => { window.removeEventListener('keydown', onKey); cancelAnimationFrame(raf); };
  }, []);

  function markOne(item) {
    onChange(markProvenanceReviewed(model, item.collection, item.id));
  }

  function markAllShown() {
    let next = model;
    for (const item of items) next = markProvenanceReviewed(next, item.collection, item.id);
    onChange(next);
    setConfirmAll(false);
  }

  const buttonStyle = {
    padding: '6px 10px', minHeight: 32, border: `1px solid ${d.border}`, borderRadius: t.radius.sm,
    background: 'none', color: d.accent, cursor: 'pointer', fontSize: t.fontSize.xs, fontWeight: t.fontWeight.semibold,
  };

  return (
    <div
      role="presentation"
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}
      style={{ position: 'fixed', inset: 0, background: d.overlay, display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: t.zIndex.modal, padding: t.space.lg, boxSizing: 'border-box' }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="ai-review-dialog-heading"
        data-testid="ai-review-dialog"
        style={{ background: d.surface, border: `1px solid ${d.border}`, borderRadius: t.radius.lg, width: 'min(600px, 100%)', maxHeight: '85vh', display: 'flex', flexDirection: 'column', boxShadow: t.shadow.xl }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: t.space.sm, padding: `${t.space.md} ${t.space.lg}`, borderBottom: `1px solid ${d.border}`, flexShrink: 0 }}>
          <div id="ai-review-dialog-heading" style={{ fontSize: t.fontSize.lg, fontWeight: t.fontWeight.bold, color: d.text }}>Review AI-generated items</div>
          <button
            type="button"
            aria-label="Close review"
            onClick={onClose}
            style={{ background: 'none', border: `1px solid ${d.border}`, borderRadius: t.radius.sm, cursor: 'pointer', color: d.textMuted, fontSize: t.fontSize.xs, padding: '4px 8px' }}
          >Close</button>
        </div>

        <div style={{ padding: t.space.lg, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: t.space.md, fontSize: t.fontSize.sm, color: d.text, lineHeight: 1.5 }}>
          <div style={{ color: d.textMuted, fontSize: t.fontSize.xs }}>
            {`${summary.total} AI-generated item${summary.total === 1 ? '' : 's'} in this model. `}
            {items.length > 0
              ? `${items.length} still need${items.length === 1 ? 's' : ''} review. Marking an item reviewed records that you checked it; accepting an AI proposal alone does not verify it.`
              : 'Every AI-tagged item has been reviewed.'}
          </div>

          {readOnly && items.length > 0 && (
            <div style={{ color: d.textMuted, fontSize: t.fontSize.xs }}>This model is read-only here, so items cannot be marked reviewed.</div>
          )}

          {items.length > 0 && (
            <>
              <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: t.space.xs }}>
                {items.map(item => {
                  const context = itemContext(model, item);
                  return (
                    <li
                      key={`${item.collection}:${item.id}`}
                      data-testid="ai-review-item"
                      style={{ border: `1px solid ${d.border}`, borderRadius: t.radius.md, padding: t.space.sm, display: 'flex', flexDirection: 'column', gap: 4 }}
                    >
                      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: t.space.xs }}>
                        <strong style={{ fontSize: t.fontSize.sm, color: d.text }}>{item.name}</strong>
                        <span style={{ fontSize: '10px', textTransform: 'uppercase', letterSpacing: '0.04em', color: d.textMuted }}>
                          {KIND_LABELS[item.elementKind] || item.kind}
                        </span>
                        <ProvenanceChip entry={item.entry} feature review />
                      </div>
                      {context && <div style={{ fontSize: t.fontSize.xs, color: d.textMuted, overflowWrap: 'anywhere' }}>{context}</div>}
                      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: t.space.xs }}>
                        <span style={{ fontSize: t.fontSize.xs, color: d.textMuted }}>{provenanceExplanation(item.entry)}</span>
                        {!readOnly && (
                          <button
                            type="button"
                            aria-label={`Mark ${item.name} reviewed`}
                            onClick={() => markOne(item)}
                            style={buttonStyle}
                          >Mark reviewed</button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>

              {!readOnly && (
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: t.space.sm }}>
                  {confirmAll ? (
                    <div role="group" aria-label="Confirm mark all reviewed" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: t.space.sm }}>
                      <span style={{ fontSize: t.fontSize.xs, color: d.textMuted }}>
                        {`Mark all ${items.length} remaining item${items.length === 1 ? '' : 's'} as reviewed? This records them as verified.`}
                      </span>
                      <button type="button" onClick={markAllShown} style={{ ...buttonStyle, color: d.accentText, background: d.accent, borderColor: d.accent }}>
                        {`Yes, mark all ${items.length} reviewed`}
                      </button>
                      <button type="button" onClick={() => setConfirmAll(false)} style={buttonStyle}>Cancel</button>
                    </div>
                  ) : (
                    <button type="button" onClick={() => setConfirmAll(true)} style={buttonStyle}>
                      {`Mark all ${items.length} reviewed`}
                    </button>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
