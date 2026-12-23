import { describe, test, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { describeDb, connectDb, createDb } from './harness.js';

describeDb('database schema after migrations 001-024', () => {
  let client;
  let db;

  beforeAll(async () => {
    client = await connectDb();
    db = createDb(client);
  });
  afterAll(async () => { await client.end(); });
  beforeEach(async () => { await db.reset(); });

  test('every table the client layer uses exists', async () => {
    const { rows } = await client.query(
      "select tablename from pg_tables where schemaname = 'public'",
    );
    const tables = new Set(rows.map(r => r.tablename));
    for (const name of [
      'sd_models', 'sd_runs', 'sd_scenarios', 'sd_model_versions',
      'sd_model_collaborators', 'sd_interview_sessions', 'sd_published_simulators',
      'sd_model_comments',
    ]) {
      expect(tables.has(name), name).toBe(true);
    }
  });

  test('every row-level security table has RLS enabled', async () => {
    const { rows } = await client.query(`
      select c.relname
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r'
        and c.relname like 'sd_%' and not c.relrowsecurity
    `);
    expect(rows.map(r => r.relname)).toEqual([]);
  });

  test('the latest columns from later migrations are present', async () => {
    const { rows } = await client.query(`
      select table_name, column_name from information_schema.columns
      where table_schema = 'public'
    `);
    const cols = new Set(rows.map(r => `${r.table_name}.${r.column_name}`));
    for (const name of [
      'sd_models.row_version',
      'sd_models.is_locked',
      'sd_scenarios.proposal_status',
      'sd_scenarios.proposed_by',
      'sd_scenarios.base_row_version',
      'sd_published_simulators.exposed_scenarios',
      'sd_published_simulators.include_evidence',
      'sd_published_simulators.offer_downloads',
      'sd_published_simulators.headline_outputs',
      'sd_published_simulators.public_notes',
      'sd_published_simulators.results_fingerprint',
      'sd_model_comments.kind',
      'sd_model_comments.anchor_type',
      'sd_interview_sessions.formalised_at',
    ]) {
      expect(cols.has(name), name).toBe(true);
    }
  });

  test('the public read RPC is executable by anon, sensitive RPCs are not', async () => {
    const { rows } = await client.query(`
      select
        has_function_privilege('anon', 'public.get_published_simulator(uuid)', 'EXECUTE') as pub_anon,
        has_function_privilege('anon', 'public.sd_is_collaborator(uuid, text)', 'EXECUTE') as collab_anon,
        has_function_privilege('anon', 'public.sd_comment_role(uuid)', 'EXECUTE') as comment_role_anon,
        has_function_privilege('anon', 'public.get_admin_app_usage()', 'EXECUTE') as admin_anon,
        has_function_privilege('authenticated', 'public.decide_proposal(uuid, text, text)', 'EXECUTE') as decide_auth
    `);
    expect(rows[0]).toEqual({
      pub_anon: true,
      collab_anon: false,
      comment_role_anon: false,
      admin_anon: false,
      decide_auth: true,
    });
  });

  test('the published-results storage bucket and owner write policies exist', async () => {
    const { rows: buckets } = await client.query("select id, public from storage.buckets where id = 'published-results'");
    expect(buckets).toEqual([{ id: 'published-results', public: true }]);
    const { rows: policies } = await client.query(
      "select policyname from pg_policies where schemaname = 'storage' and tablename = 'objects'",
    );
    const names = policies.map(p => p.policyname);
    expect(names).toEqual(expect.arrayContaining([
      'published-results: owner writes',
      'published-results: owner replaces',
      'published-results: owner deletes',
    ]));
  });
});
