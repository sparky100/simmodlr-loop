import { useState } from 'react';
import t from '../shared/tokens.js';
import { draftNameTaken, draftLinkExists } from '../../llm/interview/draftEdits.js';

// Draw the causal diagram by hand: add variables, then join two with a signed
// link. Native pickers rather than dragging, so it works with a finger on a
// phone. Everything added here counts as stated by the person.
export default function DrawControls({ d, isMobile, state, elements, onAddVariable, onAddLink, disabled = false }) {
  const [name, setName] = useState('');
  const [outside, setOutside] = useState(false);
  const [fromId, setFromId] = useState('');
  const [toId, setToId] = useState('');
  const [polarity, setPolarity] = useState('unknown');
  const [note, setNote] = useState('');

  const touch = isMobile ? '44px' : undefined;
  const field = {
    width: '100%', boxSizing: 'border-box', padding: '6px 8px', minHeight: touch, background: d.inputBg, color: d.text,
    border: `1px solid ${d.border}`, borderRadius: t.radius.sm, fontSize: isMobile ? '16px' : t.fontSize.sm,
  };
  const button = (primary) => ({
    padding: '6px 14px', minHeight: touch, borderRadius: t.radius.md, cursor: 'pointer', fontWeight: t.fontWeight.semibold,
    border: primary ? 'none' : `1px solid ${d.border}`, background: primary ? d.accent : 'transparent', color: primary ? d.accentText : d.text,
  });
  const label = { fontSize: t.fontSize.xs, color: d.textMuted, display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 };

  function addVariable(e) {
    e.preventDefault();
    const clean = name.trim();
    if (!clean) return;
    if (draftNameTaken(state, clean)) { setNote(`"${clean}" is already in the picture.`); return; }
    onAddVariable(clean, outside);
    setName('');
    setOutside(false);
    setNote('');
  }

  const sameEnds = fromId && toId && fromId === toId;
  const exists = fromId && toId && draftLinkExists(state, fromId, toId);
  const canLink = !disabled && fromId && toId && !sameEnds && !exists;

  function addLink(e) {
    e.preventDefault();
    if (!canLink) return;
    onAddLink(fromId, toId, polarity);
    setFromId('');
    setToId('');
    setPolarity('unknown');
    setNote('');
  }

  return (
    <div data-testid="draw-controls" style={{ marginBottom: t.space.md, padding: 8, border: `1px solid ${d.border}`, borderRadius: t.radius.sm, background: d.surfaceAlt, fontSize: t.fontSize.sm, color: d.text }}>
      <strong>Draw it yourself</strong>
      <div style={{ color: d.textMuted, fontSize: t.fontSize.xs, margin: '2px 0 6px', lineHeight: 1.4 }}>
        Add the things that matter, then join two with an arrow: “more of this leads to more (+) or less (−) of that”. Loops show up as you close them.
      </div>

      <form onSubmit={addVariable} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <label style={label}>New variable
          <input aria-label="New variable name" value={name} disabled={disabled} placeholder="e.g. Waiting list"
            onChange={e => { setName(e.target.value); setNote(''); }} style={field} />
        </label>
        <label style={{ ...label, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <input type="checkbox" checked={outside} disabled={disabled} onChange={e => setOutside(e.target.checked)} />
          Comes from outside, I can&apos;t change it here
        </label>
        <div><button type="submit" disabled={disabled || !name.trim()} style={{ ...button(true), opacity: !name.trim() ? 0.6 : 1 }}>Add variable</button></div>
      </form>

      <form onSubmit={addLink} style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 10, paddingTop: 8, borderTop: `1px solid ${d.border}` }}>
        {elements.length < 2 ? (
          <div style={{ color: d.textMuted, fontSize: t.fontSize.xs }}>Add two variables to draw a link between them.</div>
        ) : (
          <>
            <label style={label}>From (the cause)
              <select aria-label="Link from" value={fromId} onChange={e => { setFromId(e.target.value); setNote(''); }} style={field}>
                <option value="">Pick a variable</option>
                {elements.map(el => <option key={el.id} value={el.id}>{el.name}</option>)}
              </select>
            </label>
            <label style={label}>To (the effect)
              <select aria-label="Link to" value={toId} onChange={e => { setToId(e.target.value); setNote(''); }} style={field}>
                <option value="">Pick a variable</option>
                {elements.filter(el => el.id !== fromId).map(el => <option key={el.id} value={el.id}>{el.name}</option>)}
              </select>
            </label>
            <label style={label}>Sign
              <select aria-label="Link sign" value={polarity} onChange={e => setPolarity(e.target.value)} style={field}>
                <option value="+">+ more cause, more effect</option>
                <option value="-">− more cause, less effect</option>
                <option value="unknown">? not sure yet</option>
              </select>
            </label>
            {exists && <div role="status" style={{ color: d.warning, fontSize: t.fontSize.xs }}>That link is already drawn. Change its sign from the list below.</div>}
            <div><button type="submit" disabled={!canLink} style={{ ...button(true), opacity: canLink ? 1 : 0.6 }}>Add link</button></div>
          </>
        )}
      </form>
      {note && <div role="status" style={{ color: d.warning, fontSize: t.fontSize.xs, marginTop: 6 }}>{note}</div>}
    </div>
  );
}
