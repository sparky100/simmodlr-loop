import { describe, test, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { describeDb, connectDb, createDb, expectError } from './harness.js';
import { randomUUID } from 'node:crypto';

describeDb('RLS and guard trigger for sd_model_comments', () => {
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

  async function addComment(user, { parentId = null, kind = 'comment', body = 'hi', anchorType = 'assumption', anchorId = 'as_1', forgedAuthor = null, forgedEmail = 'forged@x.test', modelId = world.modelId } = {}) {
    return db.as(user,
      `insert into sd_model_comments(model_id, parent_id, author_id, author_email, anchor_type, anchor_id, anchor_label, kind, body)
       values ($1, $2, $3, $4, $5, $6, 'Label', $7, $8) returning *`,
      [modelId, parentId, forgedAuthor || user.id, forgedEmail, anchorType, anchorId, kind, body]);
  }

  test('owner, editor and viewer can comment and read; a stranger cannot', async () => {
    for (const user of [world.owner, world.editor, world.viewer]) {
      expect((await addComment(user)).rowCount).toBe(1);
    }
    await expectError(addComment(world.stranger), /row-level security/i);
    expect((await db.as(world.viewer, 'select id from sd_model_comments')).rowCount).toBe(3);
    expect((await db.as(world.stranger, 'select id from sd_model_comments')).rowCount).toBe(0);
  });

  test('author identity and email are forced from the session', async () => {
    const { rows } = await addComment(world.viewer, { forgedAuthor: world.owner.id, forgedEmail: 'forged@x.test' });
    expect(rows[0].author_id).toBe(world.viewer.id);
    expect(rows[0].author_email).toBe(world.viewer.email);
    expect(rows[0].status).toBe('open');
  });

  test('replies inherit the thread anchor and cannot reply to a reply or open a challenge', async () => {
    const root = (await addComment(world.owner, { kind: 'challenge', anchorType: 'assumption', anchorId: 'as_1' })).rows[0];
    const reply = (await addComment(world.viewer, { parentId: root.id, anchorType: 'variable', anchorId: 'zzz' })).rows[0];
    expect(reply.anchor_type).toBe('assumption');
    expect(reply.anchor_id).toBe('as_1');
    await expectError(addComment(world.viewer, { parentId: reply.id }), /first comment of a thread/);
    await expectError(addComment(world.viewer, { parentId: root.id, kind: 'challenge' }), /check constraint|kind/i);
  });

  test('only the author can edit text; only owner, editor or author can resolve', async () => {
    const root = (await addComment(world.viewer)).rows[0];
    await db.as(world.viewer, "update sd_model_comments set body = 'edited' where id = $1", [root.id]);
    await expectError(db.as(world.owner, "update sd_model_comments set body = 'hijack' where id = $1", [root.id]), /Only the author can edit/);
    await expectError(db.as(world.editor, "update sd_model_comments set body = 'x' where id = $1", [root.id]), /Only the author can edit/);
    await expectError(db.as(world.viewer, "update sd_model_comments set anchor_id = 'x' where id = $1", [root.id]), /Only the text/);
    await db.as(world.editor, "update sd_model_comments set status = 'resolved' where id = $1", [root.id]);
    const { rows } = await client.query('select status, resolved_by, resolved_at from sd_model_comments where id = $1', [root.id]);
    expect(rows[0].status).toBe('resolved');
    expect(rows[0].resolved_by).toBe(world.editor.id);
    expect(rows[0].resolved_at).not.toBeNull();
  });

  test('a reply cannot be resolved; deletion is allowed for an author and the owner only', async () => {
    const root = (await addComment(world.owner)).rows[0];
    const reply = (await addComment(world.viewer, { parentId: root.id })).rows[0];
    await expectError(db.as(world.owner, "update sd_model_comments set status = 'resolved' where id = $1", [reply.id]), /first comment of a thread/i);
    const viewerRoot = (await addComment(world.viewer)).rows[0];
    expect((await db.as(world.editor, 'delete from sd_model_comments where id = $1', [viewerRoot.id])).rowCount).toBe(0);
    expect((await db.as(world.viewer, 'delete from sd_model_comments where id = $1', [viewerRoot.id])).rowCount).toBe(1);
    expect((await db.as(world.owner, 'delete from sd_model_comments where id = $1', [root.id])).rowCount).toBe(1);
    expect((await client.query('select id from sd_model_comments where parent_id = $1', [root.id])).rowCount).toBe(0);
  });

  test('a removed collaborator keeps their old comments but can no longer read, write or edit them', async () => {
    const root = (await addComment(world.removed)).rows[0];
    await client.query('delete from sd_model_collaborators where invited_email = $1', [world.removed.email]);
    expect((await db.as(world.removed, 'select id from sd_model_comments')).rowCount).toBe(0);
    expect((await db.as(world.removed, "update sd_model_comments set body = 'z' where id = $1", [root.id])).rowCount).toBe(0);
    expect((await db.as(world.removed, 'delete from sd_model_comments where id = $1', [root.id])).rowCount).toBe(0);
    await expectError(addComment(world.removed), /row-level security/i);
  });

  test('comments are scoped to the model and cannot be attached to another owner model by an editor', async () => {
    await expectError(addComment(world.editor, { modelId: world.otherModelId }), /row-level security/i);
  });
});
