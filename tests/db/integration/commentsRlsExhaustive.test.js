// Exhaustive port of the manual supabase/tests/model_comments_rls/run.py
// checks into the real-Postgres Vitest project. Keeps the original sequence:
// identity, anchors, editing, resolving, deleting, removed collaborators and
// cross-model / anon scoping.
import { describe, test, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { describeDb, connectDb, createDb, tryQuery, affected } from './harness.js';

describeDb('exhaustive RLS and guard trigger checks for sd_model_comments', () => {
  let client;
  let db;
  let world;

  beforeAll(async () => {
    client = await connectDb();
    db = createDb(client);
  });
  afterAll(async () => { await client.end(); });
  beforeEach(async () => {
    await db.reset();
    world = await db.seedModelWorld();
  });

  const runAs = who => (sql, params = []) => tryQuery(() => db.as(world[who], sql, params));
  const admin = async (sql, params = []) => { await client.query('reset role'); return client.query(sql, params); };

  function add(who, {
    modelId = world.modelId, parentId = null, kind = 'comment',
    anchorType = 'assumption', anchorId = 'as_1', label = 'Label',
    body = 'hi', authorId = null, email = 'forged@x',
  } = {}) {
    return runAs(who)(
      `insert into sd_model_comments
         (model_id, parent_id, author_id, author_email, anchor_type, anchor_id, anchor_label, kind, body)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning id`,
      [modelId, parentId, authorId || world[who].id, email, anchorType, anchorId, label, kind, body],
    );
  }

  test('creating comments forces identity from the session and scopes reads', async () => {
    const roots = {};
    for (const who of ['owner', 'editor', 'viewer']) {
      const r = await add(who, { kind: 'challenge' });
      expect(r.ok, `${who} can start a challenge`).toBe(true);
      roots[who] = r.rows[0].id;
    }
    expect((await add('stranger')).ok, 'stranger cannot comment').toBe(false);

    const forged = await add('viewer', { authorId: world.owner.id });
    expect(forged.ok).toBe(true);
    const author = await runAs('owner')('select author_id from sd_model_comments where id=$1', [forged.rows[0].id]);
    expect(author.rows[0].author_id).toBe(world.viewer.id);

    const viewerRow = await runAs('viewer')(
      'select author_id, author_email, status from sd_model_comments where id=$1', [roots.viewer],
    );
    expect(viewerRow.rows[0]).toEqual({
      author_id: world.viewer.id, author_email: world.viewer.email, status: 'open',
    });
    expect((await runAs('stranger')('select id from sd_model_comments')).rows).toEqual([]);
    expect((await runAs('viewer')('select id from sd_model_comments')).rows).toHaveLength(4);
  });

  test('replies inherit the thread anchor and reject invalid nesting', async () => {
    const root = (await add('owner', { kind: 'challenge' })).rows[0];
    const reply = await add('viewer', { parentId: root.id, anchorType: 'variable', anchorId: 'zzz' });
    expect(reply.ok, 'viewer can reply').toBe(true);
    const anchor = await runAs('owner')(
      'select anchor_type, anchor_id from sd_model_comments where id=$1', [reply.rows[0].id],
    );
    expect(anchor.rows[0]).toEqual({ anchor_type: 'assumption', anchor_id: 'as_1' });
    expect((await add('viewer', { parentId: reply.rows[0].id })).ok, 'reply to a reply refused').toBe(false);
    expect((await add('viewer', { parentId: root.id, kind: 'challenge' })).ok, 'challenge as reply refused').toBe(false);
  });

  test('text and structural fields respect authorship', async () => {
    const viewerRoot = (await add('viewer', { kind: 'challenge' })).rows[0].id;
    const ownEdit = await runAs('viewer')(
      "update sd_model_comments set body='edited' where id=$1 returning edited_at", [viewerRoot],
    );
    expect(ownEdit.ok, 'author edits own text').toBe(true);
    expect((await runAs('owner')("update sd_model_comments set body='hijack' where id=$1", [viewerRoot])).ok,
      'owner cannot edit others text').toBe(false);
    expect((await runAs('editor')("update sd_model_comments set body='x' where id=$1", [viewerRoot])).ok,
      'editor cannot edit others text').toBe(false);
    expect((await runAs('viewer')("update sd_model_comments set anchor_id='x' where id=$1", [viewerRoot])).ok,
      'cannot change anchor').toBe(false);
    expect((await runAs('viewer')('update sd_model_comments set author_id=$1 where id=$2', [world.owner.id, viewerRoot])).ok,
      'cannot change author').toBe(false);
  });

  test('resolving is owner/editor/author only, records who, and cannot be forged', async () => {
    const ownerRoot = (await add('owner', { kind: 'challenge' })).rows[0].id;
    const viewerRoot = (await add('viewer', { kind: 'challenge' })).rows[0].id;
    const editorRoot = (await add('editor', { kind: 'challenge' })).rows[0].id;
    const reply = (await add('viewer', { parentId: ownerRoot })).rows[0].id;

    expect(await affected(runAs('viewer')("update sd_model_comments set status='resolved' where id=$1", [ownerRoot]).then(r => r.res)),
      'viewer cannot resolve others thread').toBe(0);
    expect((await runAs('viewer')("update sd_model_comments set status='resolved' where id=$1", [viewerRoot])).ok,
      'author resolves own thread').toBe(true);
    const resolved = await runAs('viewer')(
      'select resolved_by, resolved_at is not null as has_at from sd_model_comments where id=$1', [viewerRoot],
    );
    expect(resolved.rows[0]).toEqual({ resolved_by: world.viewer.id, has_at: true });
    expect((await runAs('editor')("update sd_model_comments set status='resolved' where id=$1", [ownerRoot])).ok,
      'editor resolves any thread').toBe(true);
    expect((await runAs('owner')("update sd_model_comments set status='open' where id=$1", [ownerRoot])).ok,
      'owner reopens').toBe(true);

    // resolved_by/resolved_at are set by the guard, never accepted from the client.
    expect((await runAs('editor')('update sd_model_comments set resolved_by=$1 where id=$2', [world.owner.id, editorRoot])).ok).toBe(true);
    const forged = await runAs('owner')('select resolved_by from sd_model_comments where id=$1', [editorRoot]);
    expect(forged.rows[0].resolved_by).toBeNull();
    expect((await runAs('owner')("update sd_model_comments set status='resolved' where id=$1", [reply])).ok,
      'reply cannot be resolved').toBe(false);
  });

  test('deletion rules and reply cascade', async () => {
    const ownerRoot = (await add('owner', { kind: 'challenge' })).rows[0].id;
    const viewerRoot = (await add('viewer', { kind: 'challenge' })).rows[0].id;
    const editorRoot = (await add('editor', { kind: 'challenge' })).rows[0].id;
    await add('viewer', { parentId: ownerRoot });
    expect(await affected(runAs('viewer')('delete from sd_model_comments where id=$1', [ownerRoot]).then(r => r.res)),
      'viewer cannot delete others').toBe(0);
    expect(await affected(runAs('editor')('delete from sd_model_comments where id=$1', [viewerRoot]).then(r => r.res)),
      'editor cannot delete others').toBe(0);
    expect(await affected(runAs('editor')('delete from sd_model_comments where id=$1', [editorRoot]).then(r => r.res)),
      'author deletes own').toBe(1);
    expect(await affected(runAs('owner')('delete from sd_model_comments where id=$1', [ownerRoot]).then(r => r.res)),
      'owner deletes thread').toBe(1);
    const replies = await runAs('owner')('select count(*)::int as n from sd_model_comments where parent_id=$1', [ownerRoot]);
    expect(replies.rows[0].n).toBe(0);
  });

  test('removed collaborator loses access but keeps old rows, and anon is blocked', async () => {
    const viewerRoot = (await add('viewer', { kind: 'challenge' })).rows[0].id;
    await admin('delete from sd_model_collaborators where invited_email=$1', [world.viewer.email]);
    expect((await add('viewer')).ok, 'removed viewer cannot comment').toBe(false);

    // The removed viewer's old comment stays visible to the owner, but the
    // removed user can no longer read, edit or delete even their own.
    expect((await runAs('owner')('select id from sd_model_comments where id=$1', [viewerRoot])).rows).toHaveLength(1);
    expect((await runAs('viewer')('select id from sd_model_comments')).rows).toEqual([]);
    expect(await affected(runAs('viewer')("update sd_model_comments set body='z' where id=$1", [viewerRoot]).then(r => r.res))).toBe(0);
    expect(await affected(runAs('viewer')('delete from sd_model_comments where id=$1', [viewerRoot]).then(r => r.res))).toBe(0);

    expect((await add('editor', { modelId: world.otherModelId })).ok,
      'comment on other model by editor refused').toBe(false);
    const anon = await tryQuery(() => db.asAnon('select * from sd_model_comments'));
    expect(anon.ok).toBe(false);
  });
});
