import { useState } from 'react';
import t from './tokens.js';
import { useTheme } from './ThemeContext.jsx';
import { useComments } from './CommentsContext.jsx';
import { threadsFor, isDetached, writtenAgainstOlderVersion } from './commentThreads.js';
import { MAX_BODY_LENGTH } from '../../db/comments.js';

// What a thread about one thing looks like, everywhere it appears. Bodies are
// plain text: React escapes them, and nothing here sets innerHTML.

const CHALLENGEABLE = new Set(['assumption', 'evidence', 'variable', 'causal_link', 'draft_element']);

function who(row, userId) {
  if (row.author_id === userId) return 'You';
  return (row.author_email || 'Someone').split('@')[0];
}

function when(iso) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

function useStyles() {
  const { C: d } = useTheme();
  return {
    d,
    small: { fontSize: t.fontSize.xs, color: d.textMuted, lineHeight: t.lineHeight.loose },
    button: { padding: '2px 8px', minHeight: 24, cursor: 'pointer', fontSize: t.fontSize.xs, borderRadius: t.radius.sm, border: `1px solid ${d.border}`, background: 'none', color: d.accent },
    input: { width: '100%', boxSizing: 'border-box', padding: t.space.sm, fontSize: t.fontSize.sm, fontFamily: 'inherit', lineHeight: t.lineHeight.loose, background: d.surface, color: d.text, border: `1px solid ${d.border}`, borderRadius: t.radius.sm, resize: 'vertical' },
  };
}

function Composer({ placeholder, submitLabel, onSubmit, challengeable = false, autoFocus = false, onCancel }) {
  const { d, small, button, input } = useStyles();
  const [body, setBody] = useState('');
  const [challenge, setChallenge] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  async function submit(e) {
    e.preventDefault();
    if (!body.trim() || busy) return;
    setBusy(true);
    setError(null);
    const err = await onSubmit(body, challenge);
    setBusy(false);
    if (err) { setError(err); return; }
    setBody('');
    setChallenge(false);
    if (onCancel) onCancel();
  }

  return (
    <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: t.space.xs }}>
      <textarea
        value={body} rows={2} maxLength={MAX_BODY_LENGTH} autoFocus={autoFocus}
        placeholder={placeholder} aria-label={placeholder}
        onChange={e => setBody(e.target.value)} style={input}
      />
      {challengeable && (
        <label style={{ ...small, display: 'flex', alignItems: 'center', gap: t.space.xs, cursor: 'pointer' }}>
          <input type="checkbox" checked={challenge} onChange={e => setChallenge(e.target.checked)} />
          This is a challenge: I think this is wrong or unsupported
        </label>
      )}
      {error && <div role="alert" style={{ ...small, color: d.danger }}>{error}</div>}
      <div style={{ display: 'flex', gap: t.space.xs }}>
        <button type="submit" disabled={!body.trim() || busy} style={{ ...button, opacity: !body.trim() || busy ? 0.5 : 1 }}>{busy ? 'Posting…' : submitLabel}</button>
        {onCancel && <button type="button" onClick={onCancel} style={{ ...button, color: d.textMuted }}>Cancel</button>}
      </div>
    </form>
  );
}

function CommentBody({ row, c }) {
  const { d, small, button, input } = useStyles();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(row.body);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState(null);

  async function save() {
    const err = await c.edit(row.id, text);
    if (err) { setError(err); return; }
    setEditing(false);
    setError(null);
  }
  async function del() {
    const err = await c.remove(row.id);
    if (err) setError(err);
  }

  return (
    <div style={{ padding: `${t.space.xs} 0` }}>
      <div style={small}>
        <strong style={{ color: d.text }}>{who(row, c.userId)}</strong> · {when(row.created_at)}{row.edited_at ? ' · edited' : ''}
      </div>
      {editing ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: t.space.xs }}>
          <textarea value={text} rows={3} maxLength={MAX_BODY_LENGTH} aria-label="Edit comment" onChange={e => setText(e.target.value)} style={input} />
          <div style={{ display: 'flex', gap: t.space.xs }}>
            <button type="button" onClick={save} disabled={!text.trim()} style={button}>Save</button>
            <button type="button" onClick={() => { setEditing(false); setText(row.body); setError(null); }} style={{ ...button, color: d.textMuted }}>Cancel</button>
          </div>
        </div>
      ) : (
        <div style={{ fontSize: t.fontSize.sm, color: d.text, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', lineHeight: t.lineHeight.loose }}>{row.body}</div>
      )}
      {error && <div role="alert" style={{ ...small, color: d.danger }}>{error}</div>}
      {!editing && (c.canEdit(row) || c.canDelete(row)) && (
        <div style={{ display: 'flex', gap: t.space.xs, marginTop: 2 }}>
          {c.canEdit(row) && <button type="button" onClick={() => setEditing(true)} style={{ ...button, color: d.textMuted }}>Edit</button>}
          {c.canDelete(row) && !confirmDelete && <button type="button" onClick={() => setConfirmDelete(true)} style={{ ...button, color: d.textMuted }}>Delete</button>}
          {confirmDelete && (
            <>
              <button type="button" onClick={del} style={{ ...button, color: d.danger }}>{row.parent_id ? 'Delete this reply?' : 'Delete thread and replies?'}</button>
              <button type="button" onClick={() => setConfirmDelete(false)} style={{ ...button, color: d.textMuted }}>Keep</button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** One thread: its comments, replies, resolve or reopen, and a reply box. */
export function ThreadView({ thread, showAnchor = false }) {
  const c = useComments();
  const { d, small, button } = useStyles();
  const [replying, setReplying] = useState(false);
  const [error, setError] = useState(null);
  if (!c) return null;
  const { root, replies } = thread;
  const open = root.status === 'open';
  const challenge = root.kind === 'challenge';
  const detached = isDetached(thread, c.model);
  const older = writtenAgainstOlderVersion(thread, c.rowVersion);

  async function toggle() {
    const err = await c.setStatus(root.id, open ? 'resolved' : 'open');
    setError(err);
  }

  return (
    <div data-testid="comment-thread" style={{ borderLeft: `3px solid ${challenge && open ? d.warning : d.border}`, paddingLeft: t.space.sm, opacity: open ? 1 : 0.75 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: t.space.xs, alignItems: 'center' }}>
        {challenge && <span style={{ ...small, fontWeight: t.fontWeight.bold, color: d.warning }}>Challenge</span>}
        {!open && <span style={{ ...small, fontWeight: t.fontWeight.bold, color: d.success }}>Resolved</span>}
        {showAnchor && <span style={small}>{root.anchor_type === 'model' ? 'About the model' : `About ${root.anchor_label || root.anchor_id}`}</span>}
        {detached && <span style={small} title="The thing this was about has been deleted">· detached</span>}
        {older && <span style={small} title="The model has changed since this was written">· written against an earlier version</span>}
      </div>
      <CommentBody row={root} c={c} />
      {replies.map(r => <CommentBody key={r.id} row={r} c={c} />)}
      {error && <div role="alert" style={{ ...small, color: d.danger }}>{error}</div>}
      <div style={{ display: 'flex', gap: t.space.xs, margin: `${t.space.xs} 0` }}>
        {!replying && <button type="button" onClick={() => setReplying(true)} style={button}>Reply</button>}
        {c.canResolve(root) && <button type="button" onClick={toggle} style={button}>{open ? 'Resolve' : 'Reopen'}</button>}
      </div>
      {replying && (
        <Composer
          placeholder="Write a reply" submitLabel="Reply" autoFocus
          onSubmit={body => c.add({ parentId: root.id, anchorType: root.anchor_type, anchorId: root.anchor_id, body })}
          onCancel={() => setReplying(false)}
        />
      )}
    </div>
  );
}

/**
 * The discussion about one thing: a collapsible section with an open count,
 * its threads, and a box to start one. Renders nothing where comments are not
 * available (no provider, or the table cannot be read).
 *
 * `contestedAction` ({ label, onClick }) adds a one-click prompt beside open
 * challenges for whoever can change the model; a challenge never changes the
 * model by itself.
 */
export default function CommentsSection({ anchorType, anchorId = null, anchorLabel = null, defaultOpen = false, contestedAction = null }) {
  const c = useComments();
  const { d, small, button } = useStyles();
  const [expanded, setExpanded] = useState(defaultOpen);
  if (!c) return null;

  const mine = threadsFor(c.threads, anchorType, anchorId);
  const openThreads = mine.filter(x => x.root.status === 'open');
  const resolved = mine.filter(x => x.root.status !== 'open');
  const challenges = openThreads.filter(x => x.root.kind === 'challenge').length;
  const label = `Discussion${openThreads.length ? ` (${openThreads.length} open)` : ''}`;

  return (
    <section aria-label={`Discussion about ${anchorLabel || 'the model'}`} style={{ borderTop: `1px solid ${d.border}`, paddingTop: t.space.xs }}>
      <button
        type="button" onClick={() => setExpanded(v => !v)} aria-expanded={expanded}
        style={{ display: 'flex', alignItems: 'center', gap: t.space.xs, background: 'none', border: 'none', cursor: 'pointer', padding: '2px 0', color: challenges ? d.warning : d.textMuted, fontSize: t.fontSize.xs, fontWeight: t.fontWeight.semibold }}
      >
        <span aria-hidden="true">{expanded ? '▾' : '▸'}</span>
        {label}
        {challenges > 0 && <span style={{ fontWeight: t.fontWeight.bold }}>· {challenges} challenge{challenges === 1 ? '' : 's'}</span>}
      </button>
      {expanded && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: t.space.sm, marginTop: t.space.xs }}>
          {challenges > 0 && contestedAction && c.canChangeModel && (
            <div style={small}>
              Someone has challenged this. <button type="button" onClick={contestedAction.onClick} style={button}>{contestedAction.label}</button>
            </div>
          )}
          {openThreads.map(x => <ThreadView key={x.root.id} thread={x} />)}
          {resolved.length > 0 && (
            <details>
              <summary style={{ ...small, cursor: 'pointer' }}>Resolved ({resolved.length})</summary>
              <div style={{ display: 'flex', flexDirection: 'column', gap: t.space.sm, marginTop: t.space.xs }}>
                {resolved.map(x => <ThreadView key={x.root.id} thread={x} />)}
              </div>
            </details>
          )}
          <Composer
            placeholder={mine.length ? 'Start another thread' : 'Add a comment'} submitLabel="Comment"
            challengeable={CHALLENGEABLE.has(anchorType)}
            onSubmit={(body, challenge) => c.add({ anchorType, anchorId, anchorLabel, kind: challenge ? 'challenge' : 'comment', body })}
          />
        </div>
      )}
    </section>
  );
}

/** A small open-count chip for a collapsed card; nothing when none are open. */
export function CommentBadge({ anchorType, anchorId }) {
  const c = useComments();
  const { C: d } = useTheme();
  if (!c) return null;
  const mine = threadsFor(c.threads, anchorType, anchorId).filter(x => x.root.status === 'open');
  if (!mine.length) return null;
  const challenge = mine.some(x => x.root.kind === 'challenge');
  return (
    <span
      data-testid="comment-badge"
      title={`${mine.length} open discussion${mine.length === 1 ? '' : 's'}${challenge ? ', including a challenge' : ''}`}
      style={{ flexShrink: 0, fontSize: '10px', borderRadius: 3, padding: '2px 6px', background: t.alpha(challenge ? d.warning : d.accent, 0.15), color: challenge ? d.warning : d.accent }}
    >
      {mine.length} open
    </span>
  );
}
