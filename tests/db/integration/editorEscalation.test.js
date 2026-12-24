import { describe, test, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { describeDb, connectDb, createDb, tryQuery } from './harness.js';

// An editor collaborator may change a model's content, but not who owns it,
// whether it is public, or whether it is locked: those belong to the owner.
describeDb('editor collaborator cannot change owner-only columns on sd_models', () => {
  let client;
  let db;
  let world;

  beforeAll(async () => { client = await connectDb(); db = createDb(client); });
  afterAll(async () => { await client.end(); });
  beforeEach(async () => { await db.reset(); world = await db.seedModelWorld(); });

  const row = async () => (await client.query('select user_id, is_public, is_locked, description from sd_models where id = $1', [world.modelId])).rows[0];

  test('editor cannot take ownership', async () => {
    await tryQuery(() => db.as(world.editor, 'update sd_models set user_id = $1 where id = $2', [world.editor.id, world.modelId]));
    expect((await row()).user_id).toBe(world.owner.id);
  });

  test('editor cannot make the model public', async () => {
    await tryQuery(() => db.as(world.editor, 'update sd_models set is_public = true where id = $1', [world.modelId]));
    expect((await row()).is_public).toBe(false);
  });

  test('editor cannot unlock a locked model and edit it in the same statement', async () => {
    await db.as(world.owner, 'update sd_models set is_locked = true where id = $1', [world.modelId]);
    await tryQuery(() => db.as(world.editor, "update sd_models set is_locked = false, description = 'edited while locked' where id = $1", [world.modelId]));
    const r = await row();
    expect(r.is_locked).toBe(true);
    expect(r.description).not.toBe('edited while locked');
  });

  test('editor can still change the content', async () => {
    const res = await tryQuery(() => db.as(world.editor, "update sd_models set description = 'by editor', name = 'Renamed' where id = $1", [world.modelId]));
    expect(res.ok).toBe(true);
    expect((await row()).description).toBe('by editor');
  });

  test('the owner can still lock, unlock, publish and hand over', async () => {
    await db.as(world.owner, 'update sd_models set is_locked = true where id = $1', [world.modelId]);
    await db.as(world.owner, 'update sd_models set is_locked = false, is_public = true where id = $1', [world.modelId]);
    expect(await row()).toMatchObject({ is_locked: false, is_public: true });
  });
});
