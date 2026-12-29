// Pure helpers over the flat comment rows from src/db/comments.js: group them
// into threads, find a target's threads, and count what is still open. No
// Supabase, no React, so the UI entry points all read comments the same way.

/**
 * Groups flat rows into threads: [{ root, replies }], ordered by the time of
 * the latest activity (newest first). A reply whose root is missing (deleted,
 * or not visible) is dropped rather than shown without its context.
 */
export function groupThreads(rows) {
  const roots = new Map();
  for (const r of rows || []) if (!r.parent_id) roots.set(r.id, { root: r, replies: [] });
  for (const r of rows || []) {
    if (r.parent_id && roots.has(r.parent_id)) roots.get(r.parent_id).replies.push(r);
  }
  const threads = [...roots.values()];
  for (const t of threads) t.replies.sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  const latest = t => (t.replies.length ? t.replies[t.replies.length - 1] : t.root).created_at;
  return threads.sort((a, b) => String(latest(b)).localeCompare(String(latest(a))));
}

/** The threads about one target. `anchorId` is ignored for the model itself. */
export function threadsFor(threads, anchorType, anchorId = null) {
  return threads.filter(t => t.root.anchor_type === anchorType
    && (anchorType === 'model' || t.root.anchor_id === anchorId));
}

/**
 * What is still open: total open threads, open challenges, and the open
 * count per target (key `${type}:${id}`; the model itself is `model:`), for
 * badges.
 */
export function openCounts(threads) {
  const byAnchor = {};
  let open = 0;
  let challenges = 0;
  for (const { root } of threads) {
    if (root.status !== 'open') continue;
    open += 1;
    if (root.kind === 'challenge') challenges += 1;
    const key = `${root.anchor_type}:${root.anchor_id || ''}`;
    byAnchor[key] = (byAnchor[key] || 0) + 1;
  }
  return { open, challenges, byAnchor };
}

/** Open challenges against one target, for the badge beside "Contested". */
export function openChallengesFor(threads, anchorType, anchorId) {
  return threadsFor(threads, anchorType, anchorId)
    .filter(t => t.root.kind === 'challenge' && t.root.status === 'open').length;
}

/**
 * True when the thread was written against an older version of the model
 * than the one on screen. Informational: comments are never tied to a version.
 */
export function writtenAgainstOlderVersion(thread, currentRowVersion) {
  const v = thread.root.model_row_version;
  return Number.isInteger(v) && Number.isInteger(currentRowVersion) && v < currentRowVersion;
}

/**
 * Whether a thread's target still exists in the model. Anchors are ids, so a
 * rename never detaches a thread; only a delete does. `model` has no target
 * to lose.
 */
export function isDetached(thread, model) {
  const { anchor_type: type, anchor_id: id } = thread.root;
  if (type === 'model') return false;
  const has = list => (list || []).some(x => x.id === id);
  switch (type) {
    case 'variable': return !(has(model?.stocks) || has(model?.flows) || has(model?.auxiliaries) || has(model?.constants));
    case 'assumption': return !has(model?.assumptions);
    case 'evidence': return !has(model?.evidence);
    case 'causal_link': return !has(model?.causalLinks);
    default: return false; // scenarios and proposals live in their own tables
  }
}

/**
 * Open-discussion counts for the Interview's draft map: one entry per element
 * id and per section name that has an open thread, `{ count, challenge }`.
 * Resolved threads are not counted, like every other badge.
 */
export function draftMapBadges(threads) {
  const elements = {};
  const groups = {};
  for (const th of threads || []) {
    const { anchor_type: type, anchor_id: id, status, kind } = th.root;
    if (status !== 'open' || !id) continue;
    const bucket = type === 'draft_element' ? elements : type === 'draft_group' ? groups : null;
    if (!bucket) continue;
    const b = bucket[id] || (bucket[id] = { count: 0, challenge: false });
    b.count += 1;
    if (kind === 'challenge') b.challenge = true;
  }
  return { elements, groups };
}
