import { describe, test, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { describeDb, connectDb, createDb, expectError, expectBlocked, affected } from './harness.js';
import { randomUUID } from 'node:crypto';

describeDb('RLS and triggers on core tables', () => {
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

  describe('sd_models', () => {
    test('owner, editor and viewer read the model; stranger and anon do not', async () => {
      expect((await db.as(world.owner, 'select id from sd_models')).rowCount).toBe(2);
      expect((await db.as(world.editor, 'select id from sd_models')).rows.map(r => r.id)).toEqual([world.modelId]);
      expect((await db.as(world.viewer, 'select id from sd_models')).rows.map(r => r.id)).toEqual([world.modelId]);
      expect((await db.as(world.stranger, 'select id from sd_models')).rowCount).toBe(0);
      await expectBlocked(db.asAnon('select id from sd_models'));
    });

    test('a public model is readable by a signed-in stranger', async () => {
      await client.query('update sd_models set is_public = true where id = $1', [world.modelId]);
      expect((await db.as(world.stranger, 'select id from sd_models')).rows.map(r => r.id)).toEqual([world.modelId]);
    });

    test('only the owner and an editor can update; viewers, strangers and anon cannot', async () => {
      expect(await affected(db.as(world.owner, "update sd_models set description = 'o' where id = $1", [world.modelId]))).toBe(1);
      expect(await affected(db.as(world.editor, "update sd_models set description = 'e' where id = $1", [world.modelId]))).toBe(1);
      expect(await affected(db.as(world.viewer, "update sd_models set description = 'v' where id = $1", [world.modelId]))).toBe(0);
      expect(await affected(db.as(world.stranger, "update sd_models set description = 's' where id = $1", [world.modelId]))).toBe(0);
      await expectBlocked(db.asAnon("update sd_models set description = 'a' where id = $1", [world.modelId]));
    });

    test('collaborators cannot delete the model; the owner can', async () => {
      expect(await affected(db.as(world.editor, 'delete from sd_models where id = $1', [world.modelId]))).toBe(0);
      expect(await affected(db.as(world.viewer, 'delete from sd_models where id = $1', [world.modelId]))).toBe(0);
      expect(await affected(db.as(world.owner, 'delete from sd_models where id = $1', [world.otherModelId]))).toBe(1);
    });

    test('a stranger cannot insert a model attributed to someone else', async () => {
      const ownId = randomUUID();
      await db.as(world.stranger, 'insert into sd_models(id, user_id, name) values ($1, $2, $3)', [ownId, world.stranger.id, 'Mine']);
      await expectError(
        db.as(world.stranger, 'insert into sd_models(id, user_id, name) values ($1, $2, $3)', [randomUUID(), world.owner.id, 'Forged']),
        /row-level security/i,
      );
    });

    test('row_version and updated_at advance automatically on update', async () => {
      const before = (await client.query('select row_version, updated_at from sd_models where id = $1', [world.modelId])).rows[0];
      await db.as(world.owner, "update sd_models set description = 'changed' where id = $1", [world.modelId]);
      const after = (await client.query('select row_version, updated_at from sd_models where id = $1', [world.modelId])).rows[0];
      expect(after.row_version).toBe(before.row_version + 1);
      expect(new Date(after.updated_at).getTime()).toBeGreaterThanOrEqual(new Date(before.updated_at).getTime());
    });
  });

  describe('sd_model_collaborators', () => {
    test('the owner sees invites, an invitee sees their own row, a stranger sees none', async () => {
      expect((await db.as(world.owner, 'select id from sd_model_collaborators')).rowCount).toBe(3);
      const own = await db.as(world.editor, 'select invited_email from sd_model_collaborators');
      expect(own.rows).toEqual([{ invited_email: world.editor.email }]);
      expect((await db.as(world.stranger, 'select id from sd_model_collaborators')).rowCount).toBe(0);
    });

    test('only the owner can invite or remove collaborators', async () => {
      const newEmail = 'new@x.test';
      await expectError(
        db.as(world.editor, "insert into sd_model_collaborators(model_id, invited_by, invited_email, role) values ($1, $2, $3, 'viewer')", [world.modelId, world.editor.id, newEmail]),
        /row-level security/i,
      );
      await db.as(world.owner, "insert into sd_model_collaborators(model_id, invited_by, invited_email, role) values ($1, $2, $3, 'viewer')", [world.modelId, world.owner.id, newEmail]);
      expect(await affected(db.as(world.editor, "delete from sd_model_collaborators where invited_email = $1", [newEmail]))).toBe(0);
      expect(await affected(db.as(world.owner, "delete from sd_model_collaborators where invited_email = $1", [newEmail]))).toBe(1);
    });
  });

  describe('sd_runs and immutability', () => {
    async function createRun(user, id = randomUUID()) {
      await db.as(user,
        `insert into sd_runs(id, model_id, user_id, model_snapshot, engine_version, base_seed, experiment_config)
         values ($1, $2, $3, '{"stocks":[]}'::jsonb, '0.7.0', 42, '{}'::jsonb)`,
        [id, world.modelId, user.id]);
      return id;
    }

    test('viewer reads runs, editor inserts, viewer and stranger cannot insert', async () => {
      const runId = await createRun(world.owner);
      expect(await affected(db.as(world.editor, 'select id from sd_runs where id = $1', [runId]))).toBe(1);
      expect(await affected(db.as(world.viewer, 'select id from sd_runs where id = $1', [runId]))).toBe(1);
      expect(await affected(db.as(world.stranger, 'select id from sd_runs where id = $1', [runId]))).toBe(0);
      await createRun(world.editor);
      await expectError(createRun(world.viewer), /row-level security/i);
    });

    test('immutable run fields cannot be changed; notes can', async () => {
      const runId = await createRun(world.owner);
      await expectError(
        db.as(world.owner, "update sd_runs set model_snapshot = '{\"stocks\":[1]}'::jsonb where id = $1", [runId]),
        /immutable fields/,
      );
      await expectError(
        db.as(world.owner, "update sd_runs set engine_version = '9' where id = $1", [runId]),
        /immutable fields/,
      );
      await expectError(
        db.as(world.owner, "update sd_runs set base_seed = 7 where id = $1", [runId]),
        /immutable fields/,
      );
      expect(await affected(db.as(world.owner, "update sd_runs set notes = 'hello', archived = true where id = $1", [runId]))).toBe(1);
    });

    test('results and narrative can be set once, not changed afterwards', async () => {
      const runId = await createRun(world.owner);
      await db.as(world.owner, "update sd_runs set results = '{\"a\":1}'::jsonb, narrative_text = 'first' where id = $1", [runId]);
      await expectError(
        db.as(world.owner, "update sd_runs set results = '{\"a\":2}'::jsonb where id = $1", [runId]),
        /results field cannot be modified/,
      );
      await expectError(
        db.as(world.owner, "update sd_runs set narrative_text = 'second' where id = $1", [runId]),
        /narrative_text cannot be modified/,
      );
    });
  });

  describe('sd_model_versions', () => {
    async function createVersion(user, id = randomUUID(), modelId = world.modelId) {
      await db.as(user,
        "insert into sd_model_versions(id, model_id, user_id, model_json, label) values ($1, $2, $3, '{\"stocks\":[]}'::jsonb, 'v')",
        [id, modelId, user.id]);
      return id;
    }

    test('owner and viewer read versions; editor can add one; viewer cannot', async () => {
      const ownerVersion = await createVersion(world.owner);
      const editorVersion = await createVersion(world.editor);
      expect((await db.as(world.owner, 'select id from sd_model_versions')).rowCount).toBe(2);
      expect((await db.as(world.viewer, 'select id from sd_model_versions')).rowCount).toBe(2);
      expect((await db.as(world.stranger, 'select id from sd_model_versions')).rowCount).toBe(0);
      await expectError(createVersion(world.viewer), /row-level security/i);
      expect(ownerVersion).toBeTruthy();
      expect(editorVersion).toBeTruthy();
    });

    test('model_json is immutable; label can be renamed by its author; owner can delete another author version', async () => {
      const editorVersion = await createVersion(world.editor);
      await expectError(
        db.as(world.editor, "update sd_model_versions set model_json = '{\"x\":1}'::jsonb where id = $1", [editorVersion]),
        /immutable fields/,
      );
      expect(await affected(db.as(world.editor, "update sd_model_versions set label = 'renamed' where id = $1", [editorVersion]))).toBe(1);
      expect(await affected(db.as(world.owner, 'select id from sd_model_versions where id = $1', [editorVersion]))).toBe(1);
      expect(await affected(db.as(world.owner, 'delete from sd_model_versions where id = $1', [editorVersion]))).toBe(1);
    });
  });

  describe('sd_interview_sessions', () => {
    test('only the owner can read or write interview sessions', async () => {
      const id = randomUUID();
      await db.as(world.owner,
        'insert into sd_interview_sessions(id, model_id, user_id) values ($1, $2, $3)',
        [id, world.modelId, world.owner.id]);
      expect((await db.as(world.owner, 'select id from sd_interview_sessions')).rowCount).toBe(1);
      for (const user of [world.editor, world.viewer, world.stranger]) {
        expect((await db.as(user, 'select id from sd_interview_sessions')).rowCount).toBe(0);
        await expectError(
          db.as(user, 'insert into sd_interview_sessions(id, model_id, user_id) values ($1, $2, $3)', [randomUUID(), world.modelId, user.id]),
          /row-level security/i,
        );
      }
    });
  });

  describe('sd_published_simulators table', () => {
    test('only the model owner can read or write the published row', async () => {
      const id = randomUUID();
      await db.as(world.owner,
        'insert into sd_published_simulators(id, model_id, title) values ($1, $2, $3)',
        [id, world.modelId, 'Published']);
      expect((await db.as(world.owner, 'select id from sd_published_simulators')).rowCount).toBe(1);
      for (const user of [world.editor, world.viewer, world.stranger]) {
        expect((await db.as(user, 'select id from sd_published_simulators')).rowCount).toBe(0);
        await expectError(
          db.as(user, 'insert into sd_published_simulators(id, model_id, title) values ($1, $2, $3)', [randomUUID(), world.modelId, 'x']),
          /row-level security/i,
        );
      }
      await expectBlocked(db.asAnon('select id from sd_published_simulators'));
    });
  });
});
