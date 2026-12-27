import { describe, test, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { describeDb, connectDb, createDb, expectError, affected } from './harness.js';
import { randomUUID } from 'node:crypto';

describeDb('get_published_simulator and published payload', () => {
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

  const privateModelJson = {
    stocks: [{ id: 's1', name: 'Stock', initialEquation: '10' }],
    flows: [], auxiliaries: [], constants: [], tableFunctions: [],
    subscriptRanges: [], goals: [{ id: 'g1', label: 'Goal' }],
    subModels: [], sectors: [],
    experimentDefaults: { stopTime: 10, dt: 0.25 },
    outputGroups: [{ id: 'og1', name: 'Outcomes', variableIds: ['s1'] }],
    causalLinks: [{ id: 'cl1', fromId: 's1', toId: 's1', polarity: '+' }],
    notes: 'private working notes',
    tests: [{ id: 't1' }],
    loopNames: { L1: 'private loop name' },
    graph: { nodes: {}, edges: [] },
    openQuestions: [{ id: 'q1' }],
    annotations: [{ id: 'a1' }],
    evidence: [{ id: 'ev1', description: 'Data', dataPoints: [{ time: 0, value: 1 }] }],
    assumptions: [{ id: 'as1', text: 'Assumption' }],
    backingLinks: [{ id: 'bk1', recordType: 'assumption', recordId: 'as1', targetType: 'variable', targetId: 's1' }],
  };

  async function seedPublished(settings = {}) {
    await client.query('update sd_models set model_json = $1::jsonb where id = $2', [JSON.stringify(privateModelJson), world.modelId]);
    const caseA = randomUUID();
    const caseB = randomUUID();
    await db.as(world.owner,
      "insert into sd_scenarios(id, model_id, user_id, name, overrides) values ($1, $2, $3, 'Case A', '{\"c1\":2}'::jsonb), ($4, $2, $3, 'Case B', '{\"c1\":3}'::jsonb)",
      [caseA, world.modelId, world.owner.id, caseB]);
    const defaults = {
      title: 'Public title',
      description: 'Public description',
      exposed_params: ['c1'],
      exposed_outputs: ['s1'],
      exposed_scenarios: [caseA],
      public_notes: 'About this model',
      headline_outputs: ['s1'],
      results_fingerprint: 'abc123',
      include_evidence: false,
      offer_downloads: true,
      enabled: true,
    };
    const s = { ...defaults, ...settings };
    await db.as(world.owner,
      `insert into sd_published_simulators
         (model_id, title, description, exposed_params, exposed_outputs, exposed_scenarios,
          public_notes, headline_outputs, results_fingerprint, include_evidence, offer_downloads, enabled)
       values ($1, $2, $3, $4::jsonb, $5::jsonb, $6::jsonb, $7, $8::jsonb, $9, $10, $11, $12)`,
      [world.modelId, s.title, s.description, JSON.stringify(s.exposed_params), JSON.stringify(s.exposed_outputs),
        JSON.stringify(s.exposed_scenarios), s.public_notes, JSON.stringify(s.headline_outputs), s.results_fingerprint,
        s.include_evidence, s.offer_downloads, s.enabled]);
    return { caseA, caseB };
  }

  test('anon can read an enabled simulator, with only the public payload fields', async () => {
    await seedPublished();
    const { rows } = await db.asAnon('select public.get_published_simulator($1) as p', [world.modelId]);
    const p = rows[0].p;
    expect(p).toBeTruthy();
    expect(p.modelId).toBe(world.modelId);
    expect(p.title).toBe('Public title');
    expect(p.description).toBe('Public description');
    expect(p.publicNotes).toBe('About this model');
    expect(p.exposedParams).toEqual(['c1']);
    expect(p.exposedOutputs).toEqual(['s1']);
    expect(p.headlineOutputs).toEqual(['s1']);
    expect(p.resultsFingerprint).toBe('abc123');
    expect(p.includesEvidence).toBe(false);
    expect(p.offerDownloads).toBe(true);
    expect(p.includesNotes).toBeUndefined();
    expect(p.model.id).toBe(world.modelId);
    expect(p.model.model_json).toEqual({
      stocks: privateModelJson.stocks,
      flows: [], auxiliaries: [], constants: [], tableFunctions: [],
      subscriptRanges: [], goals: privateModelJson.goals, subModels: [], sectors: [],
      experimentDefaults: privateModelJson.experimentDefaults,
      outputGroups: privateModelJson.outputGroups,
      causalLinks: privateModelJson.causalLinks,
    });
  });

  test('private model_json keys never reach the public payload', async () => {
    await seedPublished();
    const { rows } = await db.asAnon('select public.get_published_simulator($1) as p', [world.modelId]);
    const mj = rows[0].p.model.model_json;
    for (const key of ['notes', 'tests', 'loopNames', 'graph', 'openQuestions', 'annotations', 'evidence', 'assumptions', 'backingLinks']) {
      expect(key in mj, key).toBe(false);
    }
    const text = JSON.stringify(rows[0].p);
    expect(text).not.toContain('private working notes');
    expect(text).not.toContain('private loop name');
    expect(text).not.toContain('dataPoints');
  });

  test('evidence and assumptions are sent only when include_evidence is on, with data series stripped', async () => {
    await seedPublished({ include_evidence: true });
    const { rows } = await db.asAnon('select public.get_published_simulator($1) as p', [world.modelId]);
    const mj = rows[0].p.model.model_json;
    expect(rows[0].p.includesEvidence).toBe(true);
    expect(mj.evidence).toEqual([{ id: 'ev1', description: 'Data', dataPointCount: 1 }]);
    expect(mj.assumptions).toEqual(privateModelJson.assumptions);
    expect(mj.backingLinks).toEqual(privateModelJson.backingLinks);
    expect('notes' in mj).toBe(false);
    expect('tests' in mj).toBe(false);
  });

  test('the public payload lists only exposed scenarios, read live from sd_scenarios', async () => {
    const { caseA, caseB } = await seedPublished();
    const { rows } = await db.asAnon('select public.get_published_simulator($1) as p', [world.modelId]);
    expect(rows[0].p.exposedScenarios.map(s => s.name)).toEqual(['Case A']);
    // Editing the scenario changes the payload without touching the simulator row.
    await db.as(world.owner, "update sd_scenarios set name = 'Renamed case', description = 'new' where id = $1", [caseA]);
    const { rows: changed } = await db.asAnon('select public.get_published_simulator($1) as p', [world.modelId]);
    expect(changed[0].p.exposedScenarios[0]).toMatchObject({ id: caseA, name: 'Renamed case', description: 'new' });
    expect(changed[0].p.exposedScenarios.some(s => s.id === caseB)).toBe(false);
  });

  test('disabled or unknown simulators return null, without revealing whether an id exists', async () => {
    await seedPublished({ enabled: false });
    expect((await db.asAnon('select public.get_published_simulator($1) as p', [world.modelId])).rows[0].p).toBeNull();
    expect((await db.asAnon('select public.get_published_simulator($1) as p', [randomUUID()])).rows[0].p).toBeNull();
  });

  test('owner manages the simulator; editor and viewer cannot read or write its row', async () => {
    await seedPublished();
    expect(await affected(db.as(world.editor, "update sd_published_simulators set title = 'hijack' where model_id = $1", [world.modelId]))).toBe(0);
    expect(await affected(db.as(world.editor, 'select model_id from sd_published_simulators'))).toBe(0);
    expect(await affected(db.as(world.viewer, 'select model_id from sd_published_simulators'))).toBe(0);
    expect(await affected(db.as(world.owner, 'select model_id from sd_published_simulators'))).toBe(1);
    const { rows: before } = await client.query('select updated_at from sd_published_simulators where model_id = $1', [world.modelId]);
    await db.as(world.owner, "update sd_published_simulators set title = 'New' where model_id = $1", [world.modelId]);
    const { rows: after } = await client.query('select updated_at from sd_published_simulators where model_id = $1', [world.modelId]);
    expect(new Date(after[0].updated_at).getTime()).toBeGreaterThanOrEqual(new Date(before[0].updated_at).getTime());
  });

  test('published-results storage objects can be written only under a model the caller owns', async () => {
    const name = `${world.modelId}/abc123/baseline.json.gz`;
    const res = await db.as(world.owner,
      "insert into storage.objects(bucket_id, name) values ('published-results', $1)",
      [name]);
    expect(res.rowCount).toBe(1);
    await expectError(
      db.as(world.editor, "insert into storage.objects(bucket_id, name) values ('published-results', $1)", [`${world.modelId}/abc123/other.json.gz`]),
      /row-level security/i,
    );
    await expectError(
      db.as(world.owner, "insert into storage.objects(bucket_id, name) values ('published-results', $1)", [`${randomUUID()}/abc123/other.json.gz`]),
      /row-level security/i,
    );
  });
  test('an owner can list and delete the files under their own model, nobody else can see or remove them', async () => {
    const name = `${world.modelId}/abc123/baseline.json.gz`;
    await client.query("insert into storage.objects(bucket_id, name) values ('published-results', $1)", [name]);
    const seen = async who => (await db.as(who, "select name from storage.objects where bucket_id = 'published-results' and name like $1", [`${world.modelId}/%`])).rows.length;
    expect(await seen(world.owner)).toBe(1);
    expect(await seen(world.editor)).toBe(0);
    expect(await seen(world.stranger)).toBe(0);
    await db.as(world.editor, "delete from storage.objects where bucket_id = 'published-results' and name = $1", [name]);
    expect(await seen(world.owner)).toBe(1);
    await db.as(world.owner, "delete from storage.objects where bucket_id = 'published-results' and name = $1", [name]);
    expect(await seen(world.owner)).toBe(0);
  });
});
