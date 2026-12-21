# Row-security checks for model comments and proposals

> **Superseded by the automated suite.** The exhaustive checks from `run.py`
> and `run_proposals.py` are now ported to
> `tests/db/integration/commentsRlsExhaustive.test.js` and
> `tests/db/integration/proposalsRlsExhaustive.test.js` (updated for migration
> 023's model-owner delete policy) and run in CI through `npm run test:db`,
> against real PostgreSQL migrations 001–023. The scripts below remain only as
> historical manual coverage; they do not need to be run.

The Vitest suite mocks Supabase, so originally it could not test row security.
This script ran the real policies and guard trigger in a throwaway local
Postgres, with `auth.uid()` and `auth.jwt()` stubbed from a session setting the
way Supabase does it. It signs in as an owner, editor, viewer, a
non-collaborator and a removed collaborator, and checks who can read, comment,
reply, edit, resolve and delete.

It is a stand-in, not the live project: run it as well as, not instead of, a
check against staging.

```sh
psql -c "create database t"
for f in 00_stubs.sql 01_collaborators.sql 02_scenarios.sql ../../migrations/020_model_comments.sql ../../migrations/021_scenario_proposals.sql; do psql -d t -v ON_ERROR_STOP=1 -f $f; done
pip install psycopg2-binary && python3 run.py && python3 run_proposals.py   # PGHOST / PGPORT if not the defaults
```

`01_collaborators.sql` is the table and helper from migration 003, copied so
the stubs do not need the whole schema. Expect `FAILS 0` from each script.
