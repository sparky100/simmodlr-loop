import { describe, test, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { describeDb, connectDb, createDb, expectError, affected } from './harness.js';
import { randomUUID } from 'node:crypto';

describeDb('RLS, guards and decide_proposal for scenario proposals', () => {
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

  async function propose(user, { modelId = world.modelId, status = 'open', tier = 'viewer' } = {}) {
    const row = {
      id: randomUUID(),
      modelId,
      userId: user.id,
      name: 'Proposal',
      proposedBy: user.id,
      status,
    };
    // Viewer: policy requires proposed_by/user_id/status to be the caller and open.
    // Editor: may insert an ordinary scenario through the collaborator write policy,
    // or a proposal through the collaborator propose policy.
    return db.as(user,
      `insert into sd_scenarios(id, model_id, user_id, name, overrides, proposed_by, proposal_status, base_row_version)
       values ($1, $2, $3, $4, '{"c1":2}'::jsonb, $5, $6, 3)
       returning *`,
      [row.id, row.modelId, row.userId, row.name, row.proposedBy, row.status]);
  }

  test('viewers, editors and the owner can open a proposal; a stranger cannot', async () => {
    expect((await propose(world.viewer)).rows[0].proposal_status).toBe('open');
    expect((await propose(world.editor)).rows[0].proposal_status).toBe('open');
    expect((await propose(world.owner)).rows[0].proposal_status).toBe('open');
    await expectError(propose(world.stranger), /row-level security/i);
  });

  test('a removed collaborator cannot propose; an editor may create an ordinary scenario', async () => {
    await client.query('delete from sd_model_collaborators where invited_email = $1', [world.removed.email]);
    await expectError(propose(world.removed), /row-level security/i);
    const res = await db.as(world.editor,
      "insert into sd_scenarios(model_id, user_id, name) values ($1, $2, 'Ordinary') returning *",
      [world.modelId, world.editor.id]);
    expect(res.rows[0].proposal_status).toBeNull();
    expect(res.rows[0].proposed_by).toBeNull();
  });

  test('a plain scenario cannot be turned into a proposal, and a proposal requires open status at insert', async () => {
    const ordinary = await db.as(world.editor,
      "insert into sd_scenarios(model_id, user_id, name) values ($1, $2, 'Ordinary') returning *",
      [world.modelId, world.editor.id]);
    await expectError(
      db.as(world.editor, "update sd_scenarios set proposal_status = 'open' where id = $1", [ordinary.rows[0].id]),
      /cannot become a proposal/,
    );
    await expectError(propose(world.viewer, { status: 'adopted' }), /opened by its author with status open/);
  });

  test('the owner and collaborators read scenarios on the model; a stranger does not', async () => {
    const ordinary = await db.as(world.editor,
      "insert into sd_scenarios(model_id, user_id, name) values ($1, $2, 'Editor scenario') returning *",
      [world.modelId, world.editor.id]);
    expect((await db.as(world.owner, 'select id from sd_scenarios where id = $1', [ordinary.rows[0].id])).rowCount).toBe(1);
    // 003's collaborator read policy still lets any collaborator read scenarios on the model.
    expect((await db.as(world.viewer, 'select id from sd_scenarios where id = $1', [ordinary.rows[0].id])).rowCount).toBe(1);
    expect((await db.as(world.stranger, 'select id from sd_scenarios where model_id = $1', [world.modelId])).rowCount).toBe(0);
    // Viewer sees their own proposal (owner-full-access policy on user_id).
    const own = await propose(world.viewer);
    expect((await db.as(world.viewer, 'select id from sd_scenarios where id = $1', [own.rows[0].id])).rowCount).toBe(1);
  });

  test('the author can edit or withdraw an open proposal; someone else cannot', async () => {
    const p = (await propose(world.viewer)).rows[0];
    expect((await db.as(world.viewer, "update sd_scenarios set name = 'Better name' where id = $1", [p.id])).rowCount).toBe(1);
    // Other users do not see the row through their write policy, so the update touches 0 rows.
    expect(await affected(db.as(world.owner, "update sd_scenarios set name = 'Hijacked' where id = $1", [p.id]))).toBe(0);
    expect(await affected(db.as(world.owner, "update sd_scenarios set proposal_status = 'adopted' where id = $1", [p.id]))).toBe(0);
    expect(await affected(db.as(world.editor, "update sd_scenarios set proposal_status = 'withdrawn' where id = $1", [p.id]))).toBe(0);
    const withdrawn = await db.as(world.viewer, "update sd_scenarios set proposal_status = 'withdrawn' where id = $1 returning *", [p.id]);
    expect(withdrawn.rows[0].proposal_status).toBe('withdrawn');
    expect(withdrawn.rows[0].decided_by).toBe(world.viewer.id);
    await expectError(db.as(world.viewer, "update sd_scenarios set name = 'After withdraw' where id = $1", [p.id]), /cannot be changed/);
  });

  test('only the model owner can decide a proposal, and the decision freezes it', async () => {
    const p = (await propose(world.viewer)).rows[0];
    await expectError(
      db.as(world.editor, 'select public.decide_proposal($1, $2, $3)', [p.id, 'adopted', 'ok']),
      /Only the model owner can decide/,
    );
    await expectError(
      db.as(world.owner, 'select public.decide_proposal($1, $2, $3)', [p.id, 'maybe', 'ok']),
      /adopted or declined/,
    );
    const decided = await db.as(world.owner, "select * from public.decide_proposal($1, 'adopted', 'looks good')", [p.id]);
    expect(decided.rows[0].proposal_status).toBe('adopted');
    expect(decided.rows[0].decided_by).toBe(world.owner.id);
    expect(decided.rows[0].decision_note).toBe('looks good');
    await expectError(
      db.as(world.owner, "select public.decide_proposal($1, 'declined', 'again')", [p.id]),
      /already adopted/,
    );
    await expectError(db.as(world.viewer, "update sd_scenarios set name = 'frozen' where id = $1", [p.id]), /cannot be changed/);
  });

  test('a decided proposal can only be deleted by the model owner', async () => {
    const p = (await propose(world.viewer)).rows[0];
    await db.as(world.owner, "select public.decide_proposal($1, 'declined', 'no')", [p.id]);
    await expectError(db.as(world.viewer, 'delete from sd_scenarios where id = $1', [p.id]), /Only the model owner can delete a decided proposal/);
    expect((await db.as(world.owner, 'delete from sd_scenarios where id = $1', [p.id])).rowCount).toBe(1);
  });
});
