import { test, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { describeDb, connectDb, createDb, tryQuery } from './harness.js';

// Migration 028: collaborators read the Interview's draft picture, never the
// transcript, and cannot write the session. Migration 029: comments can be
// about a draft element or section.
describeDb('shared Interview draft (migrations 028 and 029)', () => {
  let client;
  let db;
  let world;

  beforeAll(async () => { client = await connectDb(); db = createDb(client); });
  afterAll(async () => { await client.end(); });
  beforeEach(async () => {
    await db.reset();
    world = await db.seedModelWorld();
    await client.query(
      `insert into sd_interview_sessions(model_id, user_id, transcript, extracted_state)
       values ($1, $2, '[{"role":"user","content":"secret chat"}]'::jsonb, '{"variables":[{"id":"v1","name":"Orders"}]}'::jsonb)`,
      [world.modelId, world.owner.id],
    );
  });

  const draftAs = who => tryQuery(() => db.as(world[who], 'select * from sd_shared_interview_draft($1)', [world.modelId]));

  test('owner, editor and viewer get the picture and nothing else', async () => {
    for (const who of ['owner', 'editor', 'viewer']) {
      const r = await draftAs(who);
      expect(r.ok, who).toBe(true);
      expect(r.rows).toHaveLength(1);
      expect(Object.keys(r.rows[0]).sort()).toEqual(['extracted_state', 'formalised_at', 'updated_at']);
      expect(r.rows[0].extracted_state.variables[0].name).toBe('Orders');
    }
  });

  test('a stranger, a removed collaborator and anon get nothing', async () => {
    expect((await draftAs('stranger')).rows).toHaveLength(0);
    await client.query('delete from sd_model_collaborators where invited_email = $1', [world.removed.email]);
    expect((await draftAs('removed')).rows).toHaveLength(0);
    const anon = await tryQuery(() => db.asAnon('select * from sd_shared_interview_draft($1)', [world.modelId]));
    expect(anon.ok).toBe(false);
  });

  test('the session table itself stays owner-only: no transcript, no writes', async () => {
    const read = await tryQuery(() => db.as(world.viewer, 'select transcript from sd_interview_sessions'));
    expect(read.ok ? read.rows : []).toHaveLength(0);
    const write = await tryQuery(() => db.as(world.editor, "update sd_interview_sessions set extracted_state = '{}'::jsonb returning id"));
    expect(write.ok ? write.rows : []).toHaveLength(0);
    const kept = (await client.query('select extracted_state from sd_interview_sessions')).rows[0].extracted_state;
    expect(kept.variables).toHaveLength(1);
  });

  test('another model\'s draft is not reachable through this model', async () => {
    const r = await tryQuery(() => db.as(world.viewer, 'select * from sd_shared_interview_draft($1)', [world.otherModelId]));
    expect(r.rows).toHaveLength(0);
  });

  test('a viewer can comment on a draft element and a section; a stranger cannot', async () => {
    const add = (who, type, id) => tryQuery(() => db.as(world[who],
      `insert into sd_model_comments(model_id, author_id, author_email, anchor_type, anchor_id, anchor_label, kind, body)
       values ($1, $2, 'x', $3, $4, 'Label', 'comment', 'hello') returning id`, [world.modelId, world[who].id, type, id]));
    expect((await add('viewer', 'draft_element', 'v1')).ok).toBe(true);
    expect((await add('editor', 'draft_group', 'Sales')).ok).toBe(true);
    expect((await add('stranger', 'draft_element', 'v1')).ok).toBe(false);
    expect((await add('viewer', 'nonsense', 'v1')).ok).toBe(false);
  });
});
