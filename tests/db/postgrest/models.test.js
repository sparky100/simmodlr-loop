// Real PostgREST client tests for src/db/models.js. Opt-in: requires
// LOOP_TEST_DATABASE_URL (migrated by `npm run test:db`) and
// LOOP_TEST_POSTGREST_URL (a PostgREST instance pointed at that database).
import { describe, test, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import { connectDb, createDb } from '../integration/harness.js';
import { describePostgrest, POSTGREST_ENABLED, startSupabaseProxy, prepareEnv } from './harness.js';

describePostgrest('src/db/models.js against real PostgREST', () => {
  let client;
  let db;
  let world;
  let proxy;
  let modelsPath = '../../../src/db/models.js';

  beforeAll(async () => {
    client = await connectDb();
    db = createDb(client);
    proxy = await startSupabaseProxy(process.env.LOOP_TEST_POSTGREST_URL);
  });
  afterAll(async () => {
    await proxy?.close();
    await client?.end();
  });
  beforeEach(async () => {
    await db.reset();
    world = await db.seedModelWorld();
  });
  afterEach(() => { vi.unstubAllEnvs(); });

  async function modelsAs(who) {
    prepareEnv(proxy.url, who ? world[who] : null);
    return import(modelsPath);
  }

  test('createModel, getModel, getModelJsons, getModels and public visibility go through PostgREST', async () => {
    const owner = await modelsAs('owner');
    const created = await owner.createModel(world.owner.id, 'Probe model', 'A description', {
      stocks: [{ id: 's1', name: 'Stock', initialEquation: '1' }], flows: [], auxiliaries: [], constants: [],
    }, ['tag-a']);
    expect(created.error).toBeNull();
    expect(created.data).toMatchObject({ name: 'Probe model', description: 'A description', user_id: world.owner.id, tags: ['tag-a'] });
    expect(created.data.row_version).toBe(1);
    const id = created.data.id;

    const fetched = await owner.getModel(id);
    expect(fetched.error).toBeNull();
    expect(fetched.data.name).toBe('Probe model');
    const list = await owner.getModels(world.owner.id);
    expect(list.error).toBeNull();
    expect(list.data.some(m => m.id === id)).toBe(true);
    const jsons = await owner.getModelJsons([id]);
    expect(jsons.data[0].model_json.stocks[0].name).toBe('Stock');

    // A public model is visible to a signed-in stranger through getPublicModels,
    // and a private one is not.
    await client.query('update sd_models set is_public = true where id = $1', [id]);
    const stranger = await modelsAs('stranger');
    const pub = await stranger.getPublicModels(world.stranger.id);
    expect(pub.data.map(m => m.id)).toEqual([id]);
    const mine = await stranger.getModels(world.stranger.id);
    expect(mine.data.some(m => m.id === id)).toBe(false);

    const duplicated = await owner.duplicateModel(id, world.owner.id);
    expect(duplicated.error).toBeNull();
    expect(duplicated.data.name).toBe('Probe model (copy)');
    const removed = await owner.deleteModel(duplicated.data.id);
    expect(removed.error).toBeNull();
  });

  test('optimistic concurrency returns the typed conflict and denial errors', async () => {
    const owner = await modelsAs('owner');
    // world.modelId is the seeded model with editor/viewer collaborators and row_version 1.
    const id = world.modelId;

    const first = await owner.updateModel(id, { description: 'first' }, 1);
    expect(first.error).toBeNull();
    expect(first.data.row_version).toBe(2);

    const stale = await owner.updateModel(id, { description: 'stale' }, 1);
    expect(stale.error?.code).toBe('SD_VERSION_CONFLICT');
    expect(stale.error?.latest.row_version).toBe(2);

    const editor = await modelsAs('editor');
    const edited = await editor.updateModel(id, { description: 'by editor' }, 2);
    expect(edited.error).toBeNull();
    expect(edited.data.row_version).toBe(3);

    const viewer = await modelsAs('viewer');
    const denied = await viewer.updateModel(id, { description: 'by viewer' }, 3);
    expect(denied.error?.code).toBe('SD_UPDATE_DENIED');
    expect(denied.error?.latest.row_version).toBe(3);

    // updateModelField retries a stale version once.
    const field = await owner.updateModelField(id, { tags: ['retry'] }, 1);
    expect(field.error).toBeNull();
    expect(field.data.tags).toEqual(['retry']);
    expect(field.data.row_version).toBe(4);
  });

  test('collaborators: owner manages invites, invitee reads their own role', async () => {
    const owner = await modelsAs('owner');
    const list = await owner.getCollaborators(world.modelId);
    expect(list.error).toBeNull();
    expect(list.data.map(c => c.role).sort()).toEqual(['editor', 'viewer', 'viewer']);

    const invited = await owner.inviteCollaborator(world.modelId, world.owner.id, 'new@x.test', 'viewer');
    expect(invited.error).toBeNull();
    expect(invited.data.role).toBe('viewer');

    const editor = await modelsAs('editor');
    const refused = await editor.inviteCollaborator(world.modelId, world.editor.id, 'nope@x.test', 'viewer');
    expect(refused.error).not.toBeNull();

    const changed = await owner.updateCollaboratorRole(invited.data.id, 'editor');
    expect(changed.error).toBeNull();
    expect(changed.data.role).toBe('editor');
    const removed = await owner.removeCollaborator(invited.data.id);
    expect(removed.error).toBeNull();

    const editorRole = await modelsAs('editor');
    expect(await editorRole.getMyCollaboratorRole(world.modelId)).toBe('editor');
    const viewer = await modelsAs('viewer');
    expect(await viewer.getMyCollaboratorRole(world.modelId)).toBe('viewer');
    const stranger = await modelsAs('stranger');
    expect(await stranger.getMyCollaboratorRole(world.modelId)).toBe(null);
  });

  test('scenarios: owner/editor write through PostgREST; viewer can read and cannot write', async () => {
    const owner = await modelsAs('owner');
    const made = await owner.createScenario(world.modelId, world.owner.id, 'Base', { c1: 2 }, 'why');
    expect(made.error).toBeNull();
    expect(made.data.overrides).toEqual({ c1: 2 });
    expect(made.data.description).toBe('why');

    const editor = await modelsAs('editor');
    const editorMade = await editor.createScenario(world.modelId, world.editor.id, 'Editor case');
    expect(editorMade.error).toBeNull();

    const viewer = await modelsAs('viewer');
    const read = await viewer.getScenarios(world.modelId);
    expect(read.data.map(s => s.name).sort()).toEqual(['Base', 'Editor case']);
    const viewerWrite = await viewer.createScenario(world.modelId, world.viewer.id, 'Blocked');
    expect(viewerWrite.error).not.toBeNull();

    const stranger = await modelsAs('stranger');
    expect((await stranger.getScenarios(world.modelId)).data).toEqual([]);

    // Editor updates their own scenario; owner cannot update a collaborator's
    // scenario by plain update, but migration 023 lets the model owner delete it.
    const editorUpdate = await editor.updateScenario(editorMade.data.id, { name: 'Renamed' });
    expect(editorUpdate.data.name).toBe('Renamed');
    const ownerUpdate = await owner.updateScenario(editorMade.data.id, { name: 'Hijack' });
    expect(ownerUpdate.error).not.toBeNull();
    const ownerDelete = await owner.deleteScenario(editorMade.data.id);
    expect(ownerDelete.error).toBeNull();
    expect((await owner.getScenarios(world.modelId)).data.map(s => s.name)).toEqual(['Base']);
  });

  test('runs: owner and editor create, viewers read, immutable fields stay protected', async () => {
    const owner = await modelsAs('owner');
    const run = await owner.createRun({
      model_id: world.modelId, user_id: world.owner.id, model_snapshot: { stocks: [] },
      engine_version: '0.7.0', base_seed: 42, experiment_config: { stopTime: 10 },
    });
    expect(run.error).toBeNull();
    expect(run.data.run_label).toBe('');

    const editor = await modelsAs('editor');
    const editorRun = await editor.createRun({
      model_id: world.modelId, user_id: world.editor.id, model_snapshot: { stocks: [] },
      engine_version: '0.7.0', base_seed: 43, experiment_config: {},
    });
    expect(editorRun.error).toBeNull();

    const viewer = await modelsAs('viewer');
    const runs = await viewer.getRuns(world.modelId, { limit: 1, offset: 0 });
    expect(runs.error).toBeNull();
    expect(runs.data).toHaveLength(1);
    expect(runs.count).toBe(2);
    const viewerCreate = await viewer.createRun({
      model_id: world.modelId, user_id: world.viewer.id, model_snapshot: {}, engine_version: '0.7.0', base_seed: 1, experiment_config: {},
    });
    expect(viewerCreate.error).not.toBeNull();

    const updated = await owner.updateRun(run.data.id, { run_label: 'Baseline', notes: 'checked', ignored: 'x' });
    expect(updated.error).toBeNull();
    expect(updated.data).toMatchObject({ run_label: 'Baseline', notes: 'checked' });

    const stranger = await modelsAs('stranger');
    expect((await stranger.getRuns(world.modelId)).data).toEqual([]);
    const found = await owner.searchRuns({ query: 'Basel' });
    expect(found.data.map(r => r.run_label)).toEqual(['Baseline']);
  });

  test('model versions and interview sessions respect ownership and collaborator rules', async () => {
    const owner = await modelsAs('owner');
    const v1 = await owner.createModelVersion(world.modelId, world.owner.id, 'v1', { stocks: [] });
    expect(v1.error).toBeNull();
    expect(v1.data.label).toBe('v1');

    const editor = await modelsAs('editor');
    const ev = await editor.createModelVersion(world.modelId, world.editor.id, 'editor v', {});
    expect(ev.error).toBeNull();
    const renamed = await editor.renameModelVersion(ev.data.id, 'editor renamed');
    expect(renamed.data.label).toBe('editor renamed');

    const viewer = await modelsAs('viewer');
    const versions = await viewer.getModelVersions(world.modelId);
    expect(versions.data).toHaveLength(2);
    const stranger = await modelsAs('stranger');
    expect((await stranger.getModelVersions(world.modelId)).data).toEqual([]);

    const session = await owner.createInterviewSession(world.modelId, world.owner.id, 'causal_mapping');
    expect(session.error).toBeNull();
    expect(session.data.active_strategy).toBe('causal_mapping');
    const editorSession = await editor.createInterviewSession(world.modelId, world.editor.id);
    expect(editorSession.error).not.toBeNull();
  });
});
