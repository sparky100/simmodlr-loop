import { causalLinkBasis } from '../../engine/causalLinkBasis.js';
import { useTheme } from './ThemeContext.jsx';
import t from './tokens.js';

export default function CausalLinkBasis({ model, link, onOpenFormula }) {
  const { C: d } = useTheme();
  const basis = causalLinkBasis(model, link);
  return <div style={{ fontSize: t.fontSize.xs, color: d.text, minWidth: 0 }}>
    <strong>{basis.label}</strong>
    <p style={{ color: d.textMuted }}>{basis.explanation}</p>
    {basis.locations.map(location => {
      const parts = [];
      let end = 0;
      for (const span of location.spans) {
        parts.push(location.formula.slice(end, span.start));
        parts.push(<mark key={span.start} style={{ background: d.accent + '33', color: d.text, fontWeight: t.fontWeight.bold }}>{location.formula.slice(span.start, span.end)}</mark>);
        end = span.end;
      }
      parts.push(location.formula.slice(end));
      return <div key={`${location.field}:${location.element || ''}`} style={{ marginTop: t.space.sm }}>
        <div>{location.destinationName} · {location.label}</div>
        <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontFamily: t.fontMono, margin: '6px 0' }}>{parts}</pre>
        {onOpenFormula && <button type="button" onClick={() => onOpenFormula(location.destinationId, location)}
          aria-label={`Open ${location.destinationName}: ${location.label} in Details`}
          style={{ background: 'none', color: d.accent, border: `1px solid ${d.border}`, borderRadius: t.radius.sm, minHeight: 44, padding: '6px 8px', cursor: 'pointer' }}>Open formula in Details</button>}
      </div>;
    })}
  </div>;
}
