// Shared helpers for the real-Postgres integration tests.
//
// The tests are opt-in: they run only when LOOP_TEST_DATABASE_URL points at a
// database that was just prepared by globalSetup.js. Without it every test
// file passes as "skipped", so the normal `npm test` remains DB-free.
import { Client } from 'pg';
import { randomUUID } from 'node:crypto';

export const DB_ENABLED = Boolean(process.env.LOOP_TEST_DATABASE_URL);

export const describeDb = DB_ENABLED ? describe : describe.skip;

export async function connectDb() {
  const client = new Client({ connectionString: process.env.LOOP_TEST_DATABASE_URL });
  await client.connect();
  return client;
}

/**
 * Small wrapper around a pg client that can act as an authenticated user
 * (identified by the request.jwt.claims setting, as Supabase does), as anon,
 * or as the superuser for setup and assertions.
 */
export function createDb(client) {
  async function asRole(role, claims, sql, params = []) {
    await client.query('reset role');
    await client.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify(claims || {})]);
    await client.query(`set role ${role}`);
    try {
      return await client.query(sql, params);
    } finally {
      await client.query('reset role');
    }
  }

  const users = new Map();

  async function createUser(key, { email = `${key}@x.test`, role = 'user' } = {}) {
    const id = randomUUID();
    await client.query('insert into auth.users(id, email) values ($1, $2)', [id, email]);
    await client.query(
      'insert into public.profiles(id, email, role) values ($1, $2, $3)',
      [id, email, role],
    );
    const user = { key, id, email };
    users.set(key, user);
    return user;
  }

  // Owner/editor/viewer/stranger/removed helper set used by most tests.
  async function seedModelWorld() {
    const owner = await createUser('owner');
    const editor = await createUser('editor');
    const viewer = await createUser('viewer');
    const stranger = await createUser('stranger');
    const removed = await createUser('removed');

    const modelId = randomUUID();
    await client.query(
      "insert into public.sd_models(id, user_id, name, model_json) values ($1, $2, 'Model', '{\"stocks\":[{\"id\":\"s1\",\"name\":\"S\",\"initialEquation\":\"1\"}]}'::jsonb)",
      [modelId, owner.id],
    );
    const otherModelId = randomUUID();
    await client.query(
      "insert into public.sd_models(id, user_id, name, model_json) values ($1, $2, 'Other', '{}'::jsonb)",
      [otherModelId, owner.id],
    );
    await client.query(
      `insert into public.sd_model_collaborators(model_id, invited_by, invited_email, role)
       values ($1, $2, $3, 'editor'), ($1, $2, $4, 'viewer'), ($1, $2, $5, 'viewer')`,
      [modelId, owner.id, editor.email, viewer.email, removed.email],
    );

    return { owner, editor, viewer, stranger, removed, modelId, otherModelId };
  }

  async function as(user, sql, params = []) {
    return asRole('authenticated', { sub: user.id, email: user.email }, sql, params);
  }
  async function asUser(key, sql, params = []) {
    const user = users.get(key);
    if (!user) throw new Error(`Unknown test user ${key}`);
    return as(user, sql, params);
  }
  async function asAnon(sql, params = []) {
    return asRole('anon', {}, sql, params);
  }

  async function reset() {
    await client.query('reset role');
    // Everything cascades from auth.users or is a top-level table; truncate
    // each sd_ table explicitly as well in case a table has no auth FK.
    const { rows } = await client.query(
      "select tablename from pg_tables where schemaname = 'public' and (tablename like 'sd_%' or tablename in ('profiles','des_models','projects'))",
    );
    const tables = rows.map(r => `public."${r.tablename}"`);
    if (tables.length) await client.query(`truncate table ${tables.join(', ')} cascade`);
    await client.query('truncate table auth.users cascade');
    await client.query('truncate table storage.objects cascade');
    // The published-results bucket is inserted by migration 019 and is part
    // of the schema, not test data; leave it in place.
  }

  return { client, users, createUser, seedModelWorld, as, asUser, asAnon, asRole, reset };
}

/** Return the result of a query that may be rejected by RLS/guards, without throwing. */
export async function tryQuery(run) {
  try {
    const res = await run();
    return { ok: true, rows: res.rows || [], rowCount: res.rowCount ?? 0, res };
  } catch (err) {
    return { ok: false, error: err.message, rows: [], rowCount: 0 };
  }
}

/** Run a SQL statement expecting it to be rejected; returns the error message. */
export async function expectError(promise, match) {
  try {
    await promise;
  } catch (err) {
    if (match && !match.test(err.message)) {
      throw new Error(`Expected error matching ${match}, got: ${err.message}`);
    }
    return err.message;
  }
  throw new Error('Expected the statement to fail, but it succeeded');
}

/** Run a query that must be blocked: either a row-level-security error or zero rows. */
export async function expectBlocked(promise) {
  try {
    const res = await promise;
    if (res.rowCount === 0 || (Array.isArray(res.rows) && res.rows.length === 0)) return 'blocked';
    throw new Error(`Expected the query to be blocked, but it returned ${res.rowCount ?? res.rows.length} rows`);
  } catch (err) {
    if (/permission denied|row-level security|violates|blocked/i.test(err.message)) return err.message;
    throw err;
  }
}

/** Run an UPDATE/DELETE and return the affected row count. */
export async function affected(promise) {
  const res = await promise;
  return res.rowCount;
}
