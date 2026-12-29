import { supabase } from './supabase.js';

// Model comments: threads anchored to a variable, assumption, evidence
// record, causal link, scenario or proposal, or (migration 029) to an element
// or section of the Interview's draft map. See
// docs/decisions/ADR-045-model-comments.md and migration 020.
//
// Stored in their own table, not in model_json: viewers cannot write the
// model, every model save is a compare-and-swap (ADR-023), and model_json is
// public once a model is published (ADR-039).
//
// Row security and a guard trigger decide who may do what; this module only
// shapes the calls. The author's identity and email, the open/resolved
// bookkeeping and a reply's anchor are all set by the database, so none of
// them is sent from here.

const TABLE = 'sd_model_comments';
const COLUMNS = 'id, model_id, parent_id, author_id, author_email, anchor_type, anchor_id, anchor_label, kind, body, model_row_version, status, resolved_by, resolved_at, created_at, edited_at';

export const ANCHOR_TYPES = ['model', 'variable', 'assumption', 'evidence', 'causal_link', 'scenario', 'proposal', 'draft_element', 'draft_group'];
export const COMMENT_KINDS = ['comment', 'challenge'];
export const MAX_BODY_LENGTH = 4000;

/** Every comment on a model, oldest first. Group them with groupThreads(). */
export async function getComments(modelId) {
  return supabase
    .from(TABLE)
    .select(COLUMNS)
    .eq('model_id', modelId)
    .order('created_at', { ascending: true });
}

/**
 * Starts a thread, or replies to one when `parentId` is given.
 *
 * `anchorLabel` is the target's name now, so the thread still reads after a
 * rename or delete. `modelRowVersion` is the version the author was looking
 * at. A challenge must open a thread, so a reply is always a plain comment;
 * a reply also takes its anchor from the thread it joins.
 */
export async function addComment(modelId, { anchorType = 'model', anchorId = null, anchorLabel = null, kind = 'comment', body, parentId = null, modelRowVersion = null }) {
  const text = typeof body === 'string' ? body.trim() : '';
  if (!text) return { data: null, error: new Error('A comment cannot be empty.') };
  if (text.length > MAX_BODY_LENGTH) return { data: null, error: new Error(`A comment can be at most ${MAX_BODY_LENGTH} characters.`) };
  if (!ANCHOR_TYPES.includes(anchorType)) return { data: null, error: new Error(`Unknown comment target: ${anchorType}`) };
  if (!COMMENT_KINDS.includes(kind)) return { data: null, error: new Error(`Unknown comment kind: ${kind}`) };
  if (anchorType !== 'model' && !parentId && !anchorId) return { data: null, error: new Error('A comment on an element needs the element it is about.') };

  const { data: auth } = await supabase.auth.getUser();
  const userId = auth?.user?.id;
  if (!userId) return { data: null, error: new Error('Sign in to comment.') };

  return supabase
    .from(TABLE)
    .insert({
      model_id: modelId,
      parent_id: parentId,
      author_id: userId,
      author_email: auth.user.email || '',
      anchor_type: anchorType,
      anchor_id: anchorType === 'model' ? null : anchorId,
      anchor_label: anchorLabel ? String(anchorLabel).slice(0, 200) : null,
      kind: parentId ? 'comment' : kind,
      body: text,
      model_row_version: Number.isInteger(modelRowVersion) ? modelRowVersion : null,
    })
    .select(COLUMNS)
    .single();
}

/** Changes the text of the caller's own comment. */
export async function editComment(id, body) {
  const text = typeof body === 'string' ? body.trim() : '';
  if (!text) return { data: null, error: new Error('A comment cannot be empty.') };
  if (text.length > MAX_BODY_LENGTH) return { data: null, error: new Error(`A comment can be at most ${MAX_BODY_LENGTH} characters.`) };
  return supabase.from(TABLE).update({ body: text }).eq('id', id).select(COLUMNS).single();
}

/** Resolves or reopens a thread (its first comment). */
export async function setThreadStatus(id, status) {
  if (status !== 'open' && status !== 'resolved') return { data: null, error: new Error(`Unknown status: ${status}`) };
  return supabase.from(TABLE).update({ status }).eq('id', id).select(COLUMNS).single();
}

/** Deletes a comment; deleting a thread's first comment deletes its replies. */
export async function deleteComment(id) {
  return supabase.from(TABLE).delete().eq('id', id);
}
