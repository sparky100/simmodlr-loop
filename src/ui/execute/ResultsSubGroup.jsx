import { useState } from 'react';
import t from '../shared/tokens.js';
import { useTheme } from '../shared/ThemeContext.jsx';

// Lightweight collapsible for ONE sub-model's slice of a results section
// (Parameters/Overlay/Per variable) — deliberately NOT
// ResultsSection.jsx reused nested: that's a bordered, uppercase-header box
// tuned for top-level sections, never designed or used nested anywhere in
// the codebase, and stacking that same heavy treatment two deep read wrong
// (confirmed while researching this). Just an arrow + optional colored dot
// (the sub-model's own canvas/chip color) + name + count, no
// border/background, indented children — a step down in visual weight from
// ResultsSection, matching the "section > sub-section" hierarchy.
//
// `subModel`: `{id, name, color}` for a real sub-model group, or `null` for
// the trailing "Ungrouped" bucket groupBySubModel (resultsSeries.js) can
// produce. In-memory open state only, same convention as ResultsSection.
export default function ResultsSubGroup({ subModel, count, total, defaultOpen = true, children }) {
  const { C: d } = useTheme();
  const [isOpen, setIsOpen] = useState(defaultOpen);
  const text = subModel ? subModel.name : 'Ungrouped';

  return (
    <div style={{ marginBottom: t.space.sm }}>
      <button
        type="button"
        aria-expanded={isOpen}
        onClick={() => setIsOpen(v => !v)}
        style={{
          display: 'flex', alignItems: 'center', gap: t.space.xs, padding: '4px 0', width: '100%',
          background: 'none', border: 'none', cursor: 'pointer', textAlign: 'left',
        }}
      >
        <span style={{
          fontSize: '8px', color: d.textMuted, lineHeight: 1,
          transition: 'transform 160ms ease', transform: isOpen ? 'rotate(90deg)' : 'rotate(0deg)',
        }}>▶</span>
        {subModel?.color && (
          <span style={{ width: '8px', height: '8px', borderRadius: '50%', background: subModel.color, flexShrink: 0 }} />
        )}
        <span style={{ fontSize: t.fontSize.xs, fontWeight: t.fontWeight.semibold, color: d.text }}>{text}</span>
        {count != null && (
          <span style={{ fontSize: '10px', color: d.textMuted }}>
            {total != null && total !== count ? `${count} of ${total} shown` : count}
          </span>
        )}
      </button>
      {isOpen && <div style={{ paddingLeft: t.space.md }}>{children}</div>}
    </div>
  );
}
