import { test, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { describeDb, connectDb, createDb, tryQuery } from './harness.js';

// Automatic runs are trimmed to the newest 50 per model; named, noted and
// archived runs stay, and so do other models' runs.
describeDb('sd_runs retention (migration 026)', () => {
  let client;
  let db;
  let world;

  beforeAll(async () => { client = await connectDb(); db = createDb(client); });
  afterAll(async () => { await client.end(); });
  beforeEach(async () => { await db.reset(); world = await db.seedModelWorld(); });

  const autoLabel = seed => `Model — 27 Dec 2026 — ${seed}`;
  async function addRun(modelId, minutesAgo, { label = '', notes = '', archived = false, config = {} } = {}) {
    await client.query(
      `insert into sd_runs(model_id, user_id, model_snapshot, engine_version, base_seed, experiment_config, results, run_at, run_label, notes, archived)
       values ($1, $2, '{}'::jsonb, '0.7.1', 1, $3::jsonb, '{"x":1}'::jsonb, now() - ($4 || ' minutes')::interval, $5, $6, $7)`,
      [modelId, world.owner.id, JSON.stringify(config), String(minutesAgo), label, notes, archived],
    );
  }
  const count = async modelId => Number((await client.query('select count(*) from sd_runs where model_id = $1', [modelId])).rows[0].count);

  test('keeps the newest 50 automatic runs', async () => {
    for (let i = 0; i < 55; i++) await addRun(world.modelId, 1000 - i, { label: autoLabel(i) });
    expect(await count(world.modelId)).toBe(50);
    const oldest = (await client.query('select min(run_at) m, now() n from sd_runs where model_id = $1', [world.modelId])).rows[0];
    expect(new Date(oldest.n) - new Date(oldest.m)).toBeLessThan(1000 * 60 * 996);
  });

  test('keeps named, noted, archived runs however old, and other models untouched', async () => {
    await addRun(world.modelId, 5000, { label: 'Best case for the board' });
    await addRun(world.modelId, 5001, { label: autoLabel(1), notes: 'check this' });
    await addRun(world.modelId, 5002, { label: autoLabel(2), archived: true });
    await addRun(world.otherModelId, 5003, { label: autoLabel(3) });
    for (let i = 0; i < 52; i++) await addRun(world.modelId, i, { label: i % 2 ? '' : autoLabel(i), config: i % 3 ? {} : { sourceType: 'slider' } });
    expect(await count(world.modelId)).toBe(53);
    expect(await count(world.otherModelId)).toBe(1);
    const labels = (await client.query("select run_label from sd_runs where model_id = $1 and run_label = 'Best case for the board'", [world.modelId])).rows;
    expect(labels).toHaveLength(1);
  });

  test('a collaborator editor saving a run also trims the owner\'s old runs', async () => {
    for (let i = 0; i < 50; i++) await addRun(world.modelId, 1000 - i, { label: autoLabel(i) });
    const res = await tryQuery(() => db.as(world.editor,
      `insert into sd_runs(model_id, user_id, model_snapshot, engine_version, base_seed, experiment_config, results, run_label)
       values ($1, $2, '{}'::jsonb, '0.7.1', 1, '{}'::jsonb, '{}'::jsonb, '')`, [world.modelId, world.editor.id]));
    expect(res.ok).toBe(true);
    expect(await count(world.modelId)).toBe(50);
  });

  test('a signed-in user cannot call the prune function directly', async () => {
    const res = await tryQuery(() => db.as(world.owner, 'select sd_prune_runs($1)', [world.modelId]));
    expect(res.ok).toBe(false);
  });

  test('a run with results over 25 MB is refused with a plain message', async () => {
    const res = await tryQuery(() => client.query(
      `insert into sd_runs(model_id, user_id, model_snapshot, engine_version, base_seed, experiment_config, results)
       values ($1, $2, '{}'::jsonb, '0.7.1', 1, '{}'::jsonb, to_jsonb(array(select md5(g::text) from generate_series(1, 900000) g)))`,
      [world.modelId, world.owner.id]));
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/too large to save/);
    expect(await count(world.modelId)).toBe(0);
  });
});
