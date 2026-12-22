import t from '../shared/tokens.js';
import { useTheme } from '../shared/ThemeContext.jsx';
import { KIND_FILTERS } from './resultsFilter.js';

// The compact filter row above the results charts, and (without the kind
// select) above the read-only Parameters list. Name search + sub-model + kind,
// a count, and Clear only while something is narrowing the list.
//
// It is a view filter, not the Output Variables curation: a variable filtered
// out is still recorded, still in the export, and comes back when Clear is
// pressed. `matches` and `total` are shown so a nearly-empty screen never
// looks like a broken run.
export default function ResultsFilterBar({
  noun = 'variables',
  query = '', onQuery,
  subModelId = 'all', onSubModel, subModelChoices = [],
  kind = 'all', onKind, showKind = true,
  matches = 0, total = 0, onClear,
  inline = false,
}) {
  const { C: d } = useTheme();
  const active = !!query || subModelId !== 'all' || (showKind && kind !== 'all');
  const control = {
    background: 'transparent', border: `1px solid ${d.border}`, borderRadius: 4,
    color: d.text, fontSize: '11px', padding: '5px 8px', fontFamily: 'inherit',
  };
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: t.space.xs, marginBottom: inline ? 0 : t.space.sm }}>
      <input
        type="search"
        value={query}
        onChange={e => onQuery?.(e.target.value)}
        placeholder={`Filter ${noun} by name…`}
        aria-label={`Filter ${noun} by name`}
        style={{ ...control, flex: '1 1 160px', minWidth: 130 }}
      />
      {onSubModel && subModelChoices.length > 0 && (
        <select
          value={subModelId}
          onChange={e => onSubModel(e.target.value)}
          aria-label={`Filter ${noun} by sub-model`}
          style={{ ...control, flex: '0 0 auto', maxWidth: 180 }}
        >
          <option value="all">All sub-models</option>
          {subModelChoices.map(sm => <option key={sm.id} value={sm.id}>{sm.label}</option>)}
        </select>
      )}
      {showKind && onKind && (
        <select
          value={kind}
          onChange={e => onKind(e.target.value)}
          aria-label={`Filter ${noun} by kind`}
          style={{ ...control, flex: '0 0 auto' }}
        >
          {KIND_FILTERS.map(k => <option key={k.id} value={k.id}>{k.label}</option>)}
        </select>
      )}
      <span style={{ fontSize: '11px', color: d.textMuted, whiteSpace: 'nowrap' }} aria-live="polite">
        {matches} of {total} {noun}
      </span>
      {active && (
        <button
          type="button"
          onClick={onClear}
          style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', fontSize: '10px', color: d.accent }}
        >
          Clear
        </button>
      )}
    </div>
  );
}
