import { useEffect, useMemo, useState } from 'react';
import { getSharedInterviewDraft } from '../../db/models.js';
import { emptyExtractedState } from '../../llm/interview/strategyInterface.js';
import { draftElementList } from '../../llm/interview/formalisation.js';
import { draftGroupNames } from './draftMapLayout.js';
import { useComments } from '../shared/CommentsContext.jsx';
import CommentsSection, { CommentBadge } from '../shared/CommentsSection.jsx';
import { draftMapBadges } from '../shared/commentThreads.js';
import DraftMapPreview from './DraftMapPreview.jsx';
import t from '../shared/tokens.js';
import { useTheme } from '../shared/ThemeContext.jsx';

// What a collaborator sees on the Interview tab: the owner's draft map, read
// only, with a discussion on each element and each section. The interview
// chat stays private to the owner (migration 028 returns the picture only).
// Nothing here writes to the draft; comments go in sd_model_comments.

function when(iso) {
  const dt = iso ? new Date(iso) : null;
  return dt && !Number.isNaN(dt.getTime()) ? dt.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '';
}

export default function SharedInterviewDraft({ modelId }) {
  const { C: d } = useTheme();
  const c = useComments();
  const [draft, setDraft] = useState(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [selected, setSelected] = useState(null); // { type: 'draft_element' | 'draft_group', id, label }

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    (async () => {
      const { data, error } = await getSharedInterviewDraft(modelId);
      if (cancelled) return;
      setFailed(!!error);
      setDraft(error ? null : data);
      setLoading(false);
    })();
    return () => { cancelled = true; };
  }, [modelId]);

  const state = useMemo(() => ({ ...emptyExtractedState(), ...(draft?.extracted_state || {}) }), [draft]);
  const elements = useMemo(() => draftElementList(state), [state]);
  const groups = useMemo(() => draftGroupNames(state), [state]);
  const badges = useMemo(() => draftMapBadges(c?.threads), [c?.threads]);
  const nameById = useMemo(() => new Map(elements.map(e => [e.id, e.name])), [elements]);

  const box = { border: `1px solid ${d.border}`, borderRadius: t.radius.md, background: d.surface, padding: t.space.sm };
  const rowBtn = on => ({
    display: 'flex', alignItems: 'center', gap: t.space.xs, width: '100%', textAlign: 'left', cursor: 'pointer',
    padding: '6px 8px', minHeight: 32, borderRadius: t.radius.sm, fontSize: t.fontSize.sm, color: d.text,
    border: `1px solid ${on ? d.accent : d.border}`, background: on ? t.alpha(d.accent, 0.08) : 'none',
  });

  function pick(type, id, label) {
    setSelected(cur => (cur && cur.type === type && cur.id === id ? null : { type, id, label }));
  }

  if (loading) return <div role="status" style={{ padding: t.space.lg, color: d.textMuted, fontSize: t.fontSize.sm }}>Loading the interview picture.</div>;
  if (failed) return <div role="alert" style={{ padding: t.space.lg, color: d.danger, fontSize: t.fontSize.sm }}>Could not load the interview picture. It may need an update to the database, or the connection failed.</div>;
  if (!draft || elements.length === 0) {
    return (
      <div data-testid="shared-draft-empty" style={{ padding: t.space.lg, color: d.textMuted, fontSize: t.fontSize.sm, maxWidth: 560, lineHeight: 1.5 }}>
        The model owner has not drawn an interview picture for this model yet. When they do, it appears here for you to read and comment on.
      </div>
    );
  }

  const purpose = typeof state.purpose === 'string' ? state.purpose.trim() : '';
  const selectedEl = selected?.type === 'draft_element' ? selected.id : null;

  return (
    <div data-testid="shared-interview-draft" style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: t.space.md, display: 'flex', flexDirection: 'column', gap: t.space.md }}>
      <div role="status" style={{ ...box, background: d.surfaceAlt, fontSize: t.fontSize.sm, color: d.text, lineHeight: 1.5 }}>
        <strong>{draft.formalised_at ? 'The owner\u2019s interview picture' : 'The owner\u2019s draft, not yet built into a model'}</strong>
        <div style={{ color: d.textMuted, fontSize: t.fontSize.xs }}>
          Read only{draft.updated_at ? `, last changed ${when(draft.updated_at)}` : ''}. The interview conversation is private to the owner. Tap an element or a section to read or add comments.
        </div>
      </div>

      {purpose && <div style={{ fontSize: t.fontSize.sm, color: d.text }}><strong>Purpose</strong><div style={{ color: d.textMuted, marginTop: 2 }}>{purpose}</div></div>}

      <div style={{ width: '100%', maxWidth: 760 }}>
      <DraftMapPreview
        state={state} compact height={300} testId="shared-map-preview"
        selectedId={selectedEl} onNodeTap={id => pick('draft_element', id, nameById.get(id) || id)}
        elementBadges={badges.elements} groupBadges={badges.groups}
      />
      </div>

      {groups.length > 0 && (
        <section aria-label="Sections">
          <strong style={{ fontSize: t.fontSize.sm, color: d.text }}>Sections</strong>
          <div style={{ display: 'flex', flexDirection: 'column', gap: t.space.xs, marginTop: t.space.xs }}>
            {groups.map(name => {
              const on = selected?.type === 'draft_group' && selected.id === name;
              return (
                <div key={name}>
                  <button type="button" aria-expanded={on} onClick={() => pick('draft_group', name, name)} style={rowBtn(on)}>
                    <span style={{ flex: 1 }}>{name}</span>
                    <CommentBadge anchorType="draft_group" anchorId={name} />
                  </button>
                  {on && <div style={{ marginTop: t.space.xs }}><CommentsSection anchorType="draft_group" anchorId={name} anchorLabel={`the ${name} section`} defaultOpen /></div>}
                </div>
              );
            })}
          </div>
        </section>
      )}

      <section aria-label="Elements">
        <strong style={{ fontSize: t.fontSize.sm, color: d.text }}>Elements</strong>
        <div style={{ display: 'flex', flexDirection: 'column', gap: t.space.xs, marginTop: t.space.xs }}>
          {elements.map(el => {
            const on = selectedEl === el.id;
            return (
              <div key={el.id}>
                <button type="button" aria-expanded={on} onClick={() => pick('draft_element', el.id, el.name)} style={rowBtn(on)}>
                  <span style={{ flex: 1 }}>{el.name}<span style={{ color: d.textMuted, fontSize: t.fontSize.xs }}>{` · ${el.role === 'outside' ? 'Outside input' : el.roleLabel}${el.group && el.role !== 'outside' ? ` · ${el.group}` : ''}`}</span></span>
                  <CommentBadge anchorType="draft_element" anchorId={el.id} />
                </button>
                {on && (
                  <div style={{ marginTop: t.space.xs }}>
                    {el.description && <div style={{ fontSize: t.fontSize.xs, color: d.textMuted, marginBottom: t.space.xs }}>{el.description}</div>}
                    <CommentsSection anchorType="draft_element" anchorId={el.id} anchorLabel={el.name} defaultOpen />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
