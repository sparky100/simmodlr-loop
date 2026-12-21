// Exhaustive port of the manual supabase/tests/model_comments_rls/run_proposals.py
// checks into the real-Postgres Vitest project, updated for migration 023's
// model-owner delete policy (the final shipped behaviour).
import { describe, test, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { describeDb, connectDb, createDb, tryQuery, affected } from './harness.js';

describeDb('exhaustive RLS, guard and decide_proposal checks for proposals', () => {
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
  const denied = r => !r.ok || (r.rowCount === 0 && r.rows.length === 0);

  function propose(who, { modelId = world.modelId, proposedBy = world[who].id, status = 'open', base = 3, overrides = '{"k":1}' } = {}) {
    return runAs(who)(
      `insert into sd_scenarios
         (model_id, user_id, name, overrides, description, proposed_by, proposal_status, base_row_version)
       values ($1, $2, 'p', $3::jsonb, 'why', $4, $5, $6) returning id`,
      [modelId, world[who].id, overrides, proposedBy, status, base],
    );
  }
  function plain(who, modelId = world.modelId) {
    return runAs(who)("insert into sd_scenarios(model_id, user_id, name) values ($1, $2, 's') returning id",
      [modelId, world[who].id]);
  }

  test('who can open proposals and ordinary scenarios, and identity recording', async () => {
    const pv = await propose('viewer');
    expect(pv.ok, 'viewer can propose').toBe(true);
    expect((await propose('editor')).ok, 'editor can propose').toBe(true);
    expect((await propose('owner')).ok, 'owner can propose').toBe(true);
    expect((await propose('stranger')).ok, 'stranger cannot propose').toBe(false);
    await admin('delete from sd_model_collaborators where invited_email=$1', [world.removed.email]);
    expect((await propose('removed')).ok, 'removed collaborator cannot propose').toBe(false);
    expect((await propose('viewer', { modelId: world.otherModelId })).ok, 'cannot propose on inaccessible model').toBe(false);
    expect((await propose('viewer', { proposedBy: world.owner.id })).ok, 'cannot propose as someone else').toBe(false);
    expect((await propose('viewer', { status: 'adopted' })).ok, 'cannot open proposal already adopted').toBe(false);

    const vid = pv.rows[0].id;
    const email = await runAs('owner')('select proposed_by_email from sd_scenarios where id=$1', [vid]);
    expect(email.rows[0].proposed_by_email).toBe(world.viewer.email);

    expect((await plain('viewer')).ok, 'viewer cannot add ordinary scenario').toBe(false);
    expect((await plain('stranger')).ok, 'stranger cannot attach scenario').toBe(false);
    expect((await plain('editor')).ok, 'editor can add ordinary scenario').toBe(true);
    expect((await plain('owner')).ok, 'owner can add ordinary scenario').toBe(true);
  });

  test('visibility: owner and collaborators read the model scenarios; stranger reads none', async () => {
    const pv = await propose('viewer');
    await propose('editor');
    await propose('owner');
    await plain('editor');
    await plain('owner');
    const vid = pv.rows[0].id;
    expect((await runAs('owner')('select id from sd_scenarios where id=$1', [vid])).rows).toHaveLength(1);
    expect((await runAs('owner')('select id from sd_scenarios')).rows).toHaveLength(5);
    expect((await runAs('viewer')('select id from sd_scenarios')).rows).toHaveLength(5);
    expect((await runAs('stranger')('select id from sd_scenarios')).rows).toEqual([]);
  });

  test('deciding: only the model owner, decisions record and freeze', async () => {
    const pv = await propose('viewer');
    const pe = await propose('editor');
    const vid = pv.rows[0].id;
    const eid = pe.rows[0].id;

    expect((await runAs('viewer')("update sd_scenarios set proposal_status='adopted' where id=$1", [vid])).ok,
      'proposer cannot adopt own proposal').toBe(false);
    expect((await runAs('viewer')("update sd_scenarios set decision_note='fine' where id=$1", [vid])).ok,
      'proposer cannot set decision note').toBe(false);
    for (const who of ['editor', 'viewer', 'stranger']) {
      expect((await runAs(who)("select decide_proposal($1,'adopted')", [vid])).ok,
        `${who} cannot decide`).toBe(false);
    }
    expect((await runAs('owner')("select decide_proposal($1,'maybe')", [vid])).ok,
      'owner cannot decide nonsense status').toBe(false);
    const ordinary = await plain('editor');
    expect((await runAs('owner')('select decide_proposal($1,$2)', [ordinary.rows[0].id, 'adopted'])).ok,
      'owner cannot decide ordinary scenario').toBe(false);

    const declined = await runAs('owner')("select * from decide_proposal($1,'declined','not now')", [vid]);
    expect(declined.ok, 'owner declines with note').toBe(true);
    const row = await runAs('owner')(
      'select proposal_status, decided_by, decision_note, decided_at is not null as has_at from sd_scenarios where id=$1',
      [vid],
    );
    expect(row.rows[0]).toEqual({
      proposal_status: 'declined', decided_by: world.owner.id, decision_note: 'not now', has_at: true,
    });
    expect((await runAs('owner')("select decide_proposal($1,'adopted')", [vid])).ok,
      'decided proposal cannot be decided again').toBe(false);
    expect((await runAs('viewer')("update sd_scenarios set name='x' where id=$1", [vid])).ok,
      'decided proposal frozen for author').toBe(false);
    expect(denied(await runAs('viewer')("update sd_scenarios set proposal_status='adopted' where id=$1", [eid])),
      'nobody else can adopt by plain update').toBe(true);
    const stillOpen = await runAs('owner')('select proposal_status from sd_scenarios where id=$1', [eid]);
    expect(stillOpen.rows[0].proposal_status).toBe('open');
  });

  test('withdrawing: only the author, while open; withdrawn freezes', async () => {
    const pe = await propose('editor');
    const eid = pe.rows[0].id;
    expect((await runAs('editor')("update sd_scenarios set overrides='{\"k\":2}' where id=$1", [eid])).ok,
      'author edits open proposal').toBe(true);
    expect((await runAs('editor')('update sd_scenarios set base_row_version=99 where id=$1', [eid])).ok,
      'author cannot change base version').toBe(false);
    expect((await runAs('editor')('update sd_scenarios set proposed_by=$1 where id=$2', [world.owner.id, eid])).ok,
      'author cannot reassign').toBe(false);
    expect(denied(await runAs('viewer')("update sd_scenarios set proposal_status='withdrawn' where id=$1", [eid])),
      'someone else cannot withdraw').toBe(true);
    expect((await runAs('editor')("update sd_scenarios set proposal_status='withdrawn' where id=$1", [eid])).ok,
      'author withdraws own').toBe(true);
    expect((await runAs('editor')("update sd_scenarios set proposal_status='open' where id=$1", [eid])).ok,
      'withdrawn cannot reopen').toBe(false);
    expect((await runAs('owner')("select decide_proposal($1,'adopted')", [eid])).ok,
      'withdrawn cannot be adopted').toBe(false);

    const sid = (await plain('editor')).rows[0].id;
    expect((await runAs('editor')("update sd_scenarios set proposal_status='open', proposed_by=$1 where id=$2",
      [world.editor.id, sid])).ok, 'ordinary scenario cannot become proposal').toBe(false);
    expect((await runAs('editor')("update sd_scenarios set name='renamed' where id=$1", [sid])).ok,
      'editors edit own ordinary scenario').toBe(true);
  });

  test('deleting: decided proposals protected, migration 023 model-owner delete, removed collaborator', async () => {
    const pv = (await propose('viewer')).rows[0].id;
    await runAs('owner')("select decide_proposal($1,'declined','no')", [pv]);
    expect((await runAs('viewer')('delete from sd_scenarios where id=$1', [pv])).ok,
      'proposer cannot delete decided proposal').toBe(false);
    // Migration 023 added "sd_scenarios: model owner delete" — the owner can
    // clean up a collaborator's scenario/proposal on their own model.
    expect((await runAs('owner')('delete from sd_scenarios where id=$1', [pv])).ok,
      'model owner can delete collaborator proposal (023)').toBe(true);
    expect(await affected(runAs('owner')('select id from sd_scenarios where id=$1', [pv]).then(r => r.res))).toBe(0);

    const adopted = (await propose('viewer')).rows[0].id;
    expect((await runAs('owner')("select decide_proposal($1,'adopted')", [adopted])).ok, 'owner adopts').toBe(true);
    expect((await runAs('viewer')('delete from sd_scenarios where id=$1', [adopted])).ok,
      'proposer cannot delete adopted record').toBe(false);

    const open = (await propose('viewer')).rows[0].id;
    expect((await runAs('viewer')('delete from sd_scenarios where id=$1', [open])).rowCount,
      'proposer deletes own open proposal').toBe(1);

    const rem = (await propose('viewer')).rows[0].id;
    await admin('delete from sd_model_collaborators where invited_email=$1', [world.viewer.email]);
    expect(denied(await runAs('viewer')("update sd_scenarios set proposal_status='withdrawn' where id=$1", [rem])),
      'removed viewer cannot withdraw').toBe(true);
    const own = await runAs('viewer')('select user_id from sd_scenarios');
    expect(own.rows.length).toBeGreaterThan(0);
    expect(own.rows.every(r => r.user_id === world.viewer.id), 'removed viewer reads only own old rows').toBe(true);
  });
});
