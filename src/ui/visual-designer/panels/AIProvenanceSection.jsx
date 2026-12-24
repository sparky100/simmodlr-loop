import { useMemo } from 'react';
import t from '../../shared/tokens.js';
import { useTheme } from '../../shared/ThemeContext.jsx';
import { aiProvenanceItems, aiProvenanceSummary } from '../../../engine/provenance.js';
import { ProvenanceChip } from '../../shared/ProvenanceChip.jsx';

const SHOW_LIMIT = 5;

// Model panel section: a compact, conditional view of AI-generated structure.
// It is review information, not a health warning and not a second readability
// list; it appears only when the model actually carries provenance and links
// out to the Inspector / Causal Links where an item can be confirmed.
export default function AIProvenanceSection({ model, onExplore, onOpenCausalLinks, onMarkReviewed }) {
  const { C: d } = useTheme();
  const summary = useMemo(() => aiProvenanceSummary(model), [model]);
  const items = useMemo(() => aiProvenanceItems(model), [model]);
  const reviewItems = items.filter(item => item.needsReview);
  const firstLink = reviewItems.find(i => i.kind === 'causalLink')
    || items.find(i => i.kind === 'causalLink');

  const muted = { fontSize: t.fontSize.xs, color: d.textMuted };
  const rowName = {
    alignSelf: 'flex-start', background: 'none', border: 'none', padding: 0,
    cursor: onExplore ? 'pointer' : 'default', font: 'inherit', textAlign: 'left',
    fontSize: t.fontSize.sm, fontWeight: t.fontWeight.semibold, color: d.accent,
    textDecoration: onExplore ? 'underline' : 'none', textDecorationColor: d.accent + '55',
  };

  return (
    <div data-testid="ai-provenance-section">
      <div style={{ fontSize: t.fontSize.sm, color: d.text, lineHeight: 1.5 }}>
        {`${summary.total} AI-generated item${summary.total === 1 ? '' : 's'}: ${summary.elements} element${summary.elements === 1 ? '' : 's'}, ${summary.causalLinks} causal link${summary.causalLinks === 1 ? '' : 's'}.`}
      </div>
      <div style={{ ...muted, marginTop: 2 }}>
        {`Basis: ${summary.inferred} inferred · ${summary.stated} stated · ${summary.unknown} unknown. Review: ${summary.accepted} accepted · ${summary.unreviewed} unreviewed · ${summary.verified} verified.`}
      </div>
      <div style={{ ...muted, marginTop: 4 }}>
        Accepting an AI proposal is not verification. Inferred items stay flagged until you mark them reviewed.
      </div>

      {reviewItems.length === 0 ? (
        <div style={{ fontSize: t.fontSize.xs, color: d.success, fontWeight: t.fontWeight.semibold, marginTop: t.space.sm }}>
          ✓ Every AI-tagged item has been reviewed.
        </div>
      ) : (
        <div style={{ marginTop: t.space.sm }}>
          <div style={{ fontSize: t.fontSize.xs, fontWeight: t.fontWeight.semibold, color: d.text, marginBottom: 2 }}>
            {`${reviewItems.length} to review`}
          </div>
          {reviewItems.slice(0, SHOW_LIMIT).map(item => (
            <div key={`${item.collection}:${item.id}`} style={{ display: 'flex', alignItems: 'flex-start', gap: 6, padding: '4px 0', borderTop: `1px solid ${d.border}` }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, flex: 1, minWidth: 0 }}>
                <button type="button" style={rowName} onClick={() => onExplore?.(item.id, item.elementKind)}>
                  {item.name}
                </button>
                <span style={{ ...muted, fontSize: '10px', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                  {item.kind === 'causalLink' ? 'causal link' : item.elementKind}
                </span>
                <ProvenanceChip entry={item.entry} review />
              </div>
              {onMarkReviewed && (
                <button
                  type="button"
                  aria-label={`Mark ${item.name} reviewed`}
                  onClick={() => onMarkReviewed(item)}
                  style={{
                    flexShrink: 0, padding: '3px 8px', border: `1px solid ${d.border}`,
                    borderRadius: t.radius.sm, background: 'none', color: d.accent,
                    cursor: 'pointer', fontSize: t.fontSize.xs, whiteSpace: 'nowrap',
                  }}
                >Mark reviewed</button>
              )}
            </div>
          ))}
          {reviewItems.length > SHOW_LIMIT && (
            <div style={{ ...muted, marginTop: 4 }}>
              {`and ${reviewItems.length - SHOW_LIMIT} more — review them in the Inspector or Details.`}
            </div>
          )}
          {(onOpenCausalLinks || onExplore) && (
            <div style={{ marginTop: t.space.sm, display: 'flex', flexWrap: 'wrap', gap: t.space.sm }}>
              {onOpenCausalLinks && firstLink && (
                <button
                  type="button"
                  onClick={() => onOpenCausalLinks(firstLink.id)}
                  style={{ padding: '5px 10px', border: `1px solid ${d.border}`, borderRadius: t.radius.sm, background: 'none', color: d.accent, cursor: 'pointer', fontSize: t.fontSize.xs }}
                >Open Causal Links</button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
