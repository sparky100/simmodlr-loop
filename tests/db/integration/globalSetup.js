// Applies the test bootstrap and every Supabase migration to a fresh
// database before the db-integration project runs.
//
// Opt-in: when LOOP_TEST_DATABASE_URL is unset the project's tests skip
// themselves (see harness.js) and this setup does nothing, so `npm test`
// stays DB-free. CI (and local runs with Docker/Postgres) set the URL and
// run `npm run test:db`.
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { Client } from 'pg';

const url = process.env.LOOP_TEST_DATABASE_URL;

export default async function setup() {
  if (!url) return;

  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    // Start from a clean database so migrations run in production order.
    await client.query('drop schema if exists storage cascade');
    await client.query('drop schema if exists auth cascade');
    await client.query('drop schema if exists public cascade');
    await client.query('create schema public');

    const root = resolve(process.cwd());
    const bootstrap = readFileSync(resolve(root, 'tests/db/integration/bootstrap.sql'), 'utf8');
    await client.query(bootstrap);

    const migrationsDir = resolve(root, 'supabase/migrations');
    const files = readdirSync(migrationsDir).filter(f => /^\d+_.*\.sql$/.test(f)).sort();
    for (const file of files) {
      const sql = readFileSync(resolve(migrationsDir, file), 'utf8');
      try {
        await client.query(sql);
      } catch (err) {
        throw new Error(`Migration ${file} failed: ${err.message}`);
      }
    }

    // Supabase's default privileges did not necessarily apply to objects
    // created by earlier migrations on a vanilla Postgres; grant table/sequence
    // access the way Supabase does so policies (not missing privileges) are
    // what the tests exercise. Function grants stay as the migrations set them.
    await client.query('grant usage on schema public to anon, authenticated, service_role');
    await client.query('grant select, insert, update, delete on all tables in schema public to anon, authenticated');
    await client.query('grant all on all sequences in schema public to anon, authenticated');
    await client.query('grant usage on schema storage to anon, authenticated');
    await client.query('grant select, insert, update, delete on all tables in schema storage to anon, authenticated');

    // PostgREST login role used by the optional `test:db:postgrest` project.
    // It can switch into anon/authenticated based on the JWT role claim. Local/CI
    // Postgres uses trust auth, so no password is stored here.
    await client.query(`
      do $$ begin
        create role authenticator noinherit login;
      exception when duplicate_object then null; end $$;
      grant anon, authenticated to authenticator;
      grant usage on schema public, storage to authenticator;
      notify pgrst, 'reload schema';
    `);
  } finally {
    await client.end();
  }
}
