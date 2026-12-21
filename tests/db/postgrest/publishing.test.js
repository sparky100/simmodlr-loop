// Real PostgREST RPC/table tests for the published simulator client module.
import { describe, test, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import { connectDb, createDb } from '../integration/harness.js';
import { describePostgrest, startSupabaseProxy, prepareEnv } from './harness.js';

describePostgrest('src/db/publishedSimulators.js against real PostgREST', () => {
  let client;
  let db;
  let world;
  let proxy;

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
    await client.query('update sd_models set model_json = $1::jsonb where id = $2', [JSON.stringify({
      stocks: [{ id: 's1', name: 'Stock', initialEquation: '1' }],
      flows: [], auxiliaries: [], constants: [{ id: 'c1', name: 'Rate', value: 2 }],
      tableFunctions: [], subscriptRanges: [], goals: [{ id: 'g1', label: 'Goal' }],
      subModels: [], sectors: [], experimentDefaults: { stopTime: 10 },
      outputGroups: [{ id: 'og1', name: 'Main', variableIds: ['s1'] }],
      causalLinks: [{ id: 'cl1', fromId: 'c1', toId: 's1', polarity: '+' }],
      notes: 'private notes', tests: [{ id: 't1' }], loopNames: { L1: 'secret loop' }, graph: { nodes: {} },
      evidence: [{ id: 'ev1', description: 'Data', dataPoints: [{ time: 0, value: 1 }] }],
      assumptions: [{ id: 'as1', text: 'Assume' }],
      backingLinks: [{ id: 'b1', recordType: 'assumption', recordId: 'as1', targetType: 'variable', targetId: 's1' }],
    }), world.modelId]);
  });
  afterEach(() => { vi.unstubAllEnvs(); });

  async function clientAs(who) {
    prepareEnv(proxy.url, who ? world[who] : null);
    return import('../../../src/db/publishedSimulators.js');
  }

  test('owner saves settings, anon reads the public payload, private keys never leave the database', async () => {
    const scenarioId = (await client.query(
      "insert into sd_scenarios(model_id, user_id, name, overrides) values ($1, $2, 'High demand', '{\"c1\":4}'::jsonb) returning id",
      [world.modelId, world.owner.id],
    )).rows[0].id;

    const owner = await clientAs('owner');
    const saved = await owner.saveSimulatorSettings(world.modelId, {
      title: 'Published title', description: 'Published description', exposedParams: ['c1'], exposedOutputs: ['s1'],
      headlineOutputs: ['s1'], exposedScenarios: [scenarioId], publicNotes: 'About this model',
      includeEvidence: true, offerDownloads: true, enabled: true,
    });
    expect(saved.error).toBeNull();
    expect(saved.data.title).toBe('Published title');
    expect(saved.data.exposed_scenarios).toEqual([scenarioId]);

    const settings = await owner.getSimulatorSettings(world.modelId);
    expect(settings.error).toBeNull();
    expect(settings.data.headline_outputs).toEqual(['s1']);
    expect(settings.data.enabled).toBe(true);

    const anon = await clientAs(null);
    const pub = await anon.getPublishedSimulator(world.modelId);
    expect(pub.error).toBeNull();
    expect(pub.data).toMatchObject({
      modelId: world.modelId, title: 'Published title', description: 'Published description',
      publicNotes: 'About this model', exposedParams: ['c1'], exposedOutputs: ['s1'],
      headlineOutputs: ['s1'], includesEvidence: true, offerDownloads: true,
    });
    expect(pub.data.exposedScenarios).toEqual([{ id: scenarioId, name: 'High demand', description: null, overrides: { c1: 4 } }]);
    const mj = pub.data.model.model_json;
    expect(mj.stocks[0].name).toBe('Stock');
    expect(mj.goals).toEqual([{ id: 'g1', label: 'Goal' }]);
    expect(mj.causalLinks).toEqual([{ id: 'cl1', fromId: 'c1', toId: 's1', polarity: '+' }]);
    expect(mj.evidence).toEqual([{ id: 'ev1', description: 'Data', dataPointCount: 1 }]);
    expect(mj.assumptions).toEqual([{ id: 'as1', text: 'Assume' }]);
    expect(mj.notes).toBeUndefined();
    expect(mj.tests).toBeUndefined();
    expect(mj.loopNames).toBeUndefined();
    expect(JSON.stringify(pub.data)).not.toContain('private notes');
  });

  test('a disabled simulator reads as null, and only the owner can write settings', async () => {
    const owner = await clientAs('owner');
    await owner.saveSimulatorSettings(world.modelId, { enabled: false, title: 'Off' });
    const anon = await clientAs(null);
    expect((await anon.getPublishedSimulator(world.modelId)).data).toBeNull();
    expect((await anon.getPublishedSimulator('00000000-0000-0000-0000-000000000001')).data).toBeNull();

    const editor = await clientAs('editor');
    const refused = await editor.saveSimulatorSettings(world.modelId, { title: 'Hijack' });
    expect(refused.error).not.toBeNull();
    const viewer = await clientAs('viewer');
    expect((await viewer.getSimulatorSettings(world.modelId)).data).toBeNull();

    const removed = await owner.deleteSimulatorSettings(world.modelId);
    expect(removed.error).toBeNull();
    expect((await owner.getSimulatorSettings(world.modelId)).data).toBeNull();
  });
});
