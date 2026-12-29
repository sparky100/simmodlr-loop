// Model comments (src/db/comments.js, src/ui/shared/commentThreads.js).
// Row security and the guard trigger live in migration 020 and cannot be run
// here — the Supabase client is mocked — so these tests pin what this side of
// the line does: the rows it sends and how it reads them back.
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  groupThreads, threadsFor, openCounts, openChallengesFor,
  writtenAgainstOlderVersion, isDetached,
} from '../../src/ui/shared/commentThreads.js';

const row = (o) => ({
  id: 'c', model_id: 'm1', parent_id: null, author_id: 'u1', author_email: 'a@x.test',
  anchor_type: 'assumption', anchor_id: 'as_1', anchor_label: 'Collateral', kind: 'comment',
  body: 'hi', model_row_version: 3, status: 'open', created_at: '2026-10-30T10:00:00Z', ...o,
});

describe('groupThreads', () => {
  test('attaches replies to their thread, oldest reply first', () => {
    const threads = groupThreads([
      row({ id: 'r2', parent_id: 'a', created_at: '2026-10-30T12:00:00Z' }),
      row({ id: 'a' }),
      row({ id: 'r1', parent_id: 'a', created_at: '2026-10-30T11:00:00Z' }),
    ]);
    expect(threads).toHaveLength(1);
    expect(threads[0].replies.map(r => r.id)).toEqual(['r1', 'r2']);
  });

  test('orders threads by latest activity, newest first', () => {
    const threads = groupThreads([
      row({ id: 'a', created_at: '2026-10-30T09:00:00Z' }),
      row({ id: 'b', created_at: '2026-10-30T10:00:00Z' }),
      row({ id: 'r', parent_id: 'a', created_at: '2026-10-30T11:00:00Z' }),
    ]);
    expect(threads.map(t => t.root.id)).toEqual(['a', 'b']);
  });

  test('drops a reply whose thread is not there', () => {
    expect(groupThreads([row({ id: 'r', parent_id: 'gone' })])).toEqual([]);
  });

  test('copes with nothing', () => {
    expect(groupThreads(null)).toEqual([]);
  });
});

describe('threadsFor and counts', () => {
  const threads = groupThreads([
    row({ id: 'a', kind: 'challenge' }),
    row({ id: 'b', anchor_id: 'as_2' }),
    row({ id: 'c', anchor_type: 'variable', anchor_id: 'v1' }),
    row({ id: 'd', anchor_type: 'model', anchor_id: null }),
    row({ id: 'e', kind: 'challenge', status: 'resolved' }),
  ]);

  test('finds the threads about one target', () => {
    expect(threadsFor(threads, 'assumption', 'as_1').map(t => t.root.id).sort()).toEqual(['a', 'e']);
    expect(threadsFor(threads, 'model').map(t => t.root.id)).toEqual(['d']);
  });

  test('counts only open threads, per target', () => {
    const c = openCounts(threads);
    expect(c.open).toBe(4);
    expect(c.challenges).toBe(1);
    expect(c.byAnchor['assumption:as_1']).toBe(1);
    expect(c.byAnchor['model:']).toBe(1);
  });

  test('open challenges against one assumption ignore resolved ones', () => {
    expect(openChallengesFor(threads, 'assumption', 'as_1')).toBe(1);
    expect(openChallengesFor(threads, 'assumption', 'as_2')).toBe(0);
  });
});

describe('writtenAgainstOlderVersion', () => {
  const t = groupThreads([row({ id: 'a', model_row_version: 3 })])[0];
  test('is true only when the model has moved on', () => {
    expect(writtenAgainstOlderVersion(t, 5)).toBe(true);
    expect(writtenAgainstOlderVersion(t, 3)).toBe(false);
  });
  test('is false when either version is unknown', () => {
    expect(writtenAgainstOlderVersion(groupThreads([row({ id: 'a', model_row_version: null })])[0], 5)).toBe(false);
    expect(writtenAgainstOlderVersion(t, undefined)).toBe(false);
  });
});

describe('isDetached', () => {
  const model = {
    stocks: [{ id: 's1' }], flows: [{ id: 'f1' }], auxiliaries: [{ id: 'a1' }], constants: [{ id: 'k1' }],
    assumptions: [{ id: 'as_1' }], evidence: [{ id: 'ev_1' }], causalLinks: [{ id: 'l1' }],
  };
  const thread = (anchor_type, anchor_id) => groupThreads([row({ id: 'a', anchor_type, anchor_id })])[0];

  test('finds a target of each kind by id, so a rename never detaches a thread', () => {
    for (const [type, id] of [['variable', 's1'], ['variable', 'f1'], ['variable', 'a1'], ['variable', 'k1'],
      ['assumption', 'as_1'], ['evidence', 'ev_1'], ['causal_link', 'l1']]) {
      expect(isDetached(thread(type, id), model)).toBe(false);
    }
  });

  test('a deleted target detaches its thread', () => {
    expect(isDetached(thread('assumption', 'gone'), model)).toBe(true);
    expect(isDetached(thread('variable', 'gone'), model)).toBe(true);
  });

  test('the model and rows in their own tables are never detached', () => {
    expect(isDetached(thread('model', null), model)).toBe(false);
    expect(isDetached(thread('scenario', 'sc1'), model)).toBe(false);
  });
});

describe('the database calls', () => {
  let insert;
  let comments;

  beforeEach(async () => {
    vi.resetModules();
    insert = vi.fn(() => ({ select: () => ({ single: async () => ({ data: { id: 'new' }, error: null }) }) }));
    vi.doMock('../../src/db/supabase.js', () => ({
      supabase: {
        auth: { getUser: async () => ({ data: { user: { id: 'u1', email: 'a@x.test' } } }) },
        from: () => ({ insert }),
      },
    }));
    comments = await import('../../src/db/comments.js');
  });

  test('starts a thread on an element with its label and the model version', async () => {
    await comments.addComment('m1', { anchorType: 'assumption', anchorId: 'as_1', anchorLabel: 'Collateral', kind: 'challenge', body: '  too low  ', modelRowVersion: 4 });
    expect(insert.mock.calls[0][0]).toMatchObject({
      model_id: 'm1', anchor_type: 'assumption', anchor_id: 'as_1', anchor_label: 'Collateral',
      kind: 'challenge', body: 'too low', model_row_version: 4, author_id: 'u1',
    });
  });

  test('a reply is always a plain comment', async () => {
    await comments.addComment('m1', { anchorType: 'assumption', anchorId: 'as_1', kind: 'challenge', body: 'agreed', parentId: 'root' });
    expect(insert.mock.calls[0][0]).toMatchObject({ parent_id: 'root', kind: 'comment' });
  });

  test('a model-level comment carries no anchor id', async () => {
    await comments.addComment('m1', { anchorType: 'model', anchorId: 'ignored', body: 'overall' });
    expect(insert.mock.calls[0][0].anchor_id).toBeNull();
  });

  test('refuses an empty, oversized, or unanchored comment before calling the database', async () => {
    expect((await comments.addComment('m1', { body: '   ' })).error).toBeTruthy();
    expect((await comments.addComment('m1', { body: 'x'.repeat(comments.MAX_BODY_LENGTH + 1) })).error).toBeTruthy();
    expect((await comments.addComment('m1', { anchorType: 'variable', body: 'what' })).error).toBeTruthy();
    expect((await comments.addComment('m1', { anchorType: 'nonsense', body: 'what' })).error).toBeTruthy();
    expect(insert).not.toHaveBeenCalled();
  });

  test('refuses an unknown thread status', async () => {
    expect((await comments.setThreadStatus('c', 'closed')).error).toBeTruthy();
  });
});

describe('migration 020', () => {
  const sql = readFileSync(resolve(__dirname, '../../supabase/migrations/020_model_comments.sql'), 'utf8');

  // The anchor list in the table must stay the list this module accepts.
  test('allows exactly the anchor types the client sends', async () => {
    const { ANCHOR_TYPES } = await import('../../src/db/comments.js');
    const m = sql.match(/anchor_type in\s*\(([^)]*)\)/);
    const inSql = [...m[1].matchAll(/'([a-z_]+)'/g)].map(x => x[1]);
    // Migration 029 adds the draft-map anchors to the same check.
    const m29 = readFileSync(resolve('supabase/migrations/029_comments_on_draft_map.sql'), 'utf8').match(/anchor_type in\s*\(([^)]*)\)/);
    inSql.push(...[...m29[1].matchAll(/'([a-z_]+)'/g)].map(x => x[1]).filter(x => !inSql.includes(x)));
    expect(inSql.sort()).toEqual([...ANCHOR_TYPES].sort());
  });

  test('keeps comments out of the model and gates every policy on model access', () => {
    expect(sql).toContain('enable row level security');
    for (const name of ['read', 'insert', 'update', 'delete']) expect(sql).toContain(`"sd_model_comments: ${name}"`);
    expect(sql).not.toMatch(/to anon/i);
    expect(sql).toContain('revoke execute on function sd_comment_role(uuid) from public, anon');
  });
});

describe('draftMapBadges', () => {
  test('counts open threads per element and per section, flags challenges, skips resolved and other anchors', async () => {
    const { draftMapBadges } = await import('../../src/ui/shared/commentThreads.js');
    const threads = groupThreads([
      row({ id: 'a', anchor_type: 'draft_element', anchor_id: 'v1' }),
      row({ id: 'b', anchor_type: 'draft_element', anchor_id: 'v1', kind: 'challenge' }),
      row({ id: 'c', anchor_type: 'draft_element', anchor_id: 'v2', status: 'resolved' }),
      row({ id: 'd', anchor_type: 'draft_group', anchor_id: 'Sales' }),
      row({ id: 'e', anchor_type: 'variable', anchor_id: 'v1' }),
    ]);
    const b = draftMapBadges(threads);
    expect(b.elements).toEqual({ v1: { count: 2, challenge: true } });
    expect(b.groups).toEqual({ Sales: { count: 1, challenge: false } });
    expect(draftMapBadges(null)).toEqual({ elements: {}, groups: {} });
  });
});
