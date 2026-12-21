-- Security hardening for collaborator-visible tables (Loop).
--
-- Found by executing the RLS integration tests against a real Postgres:
-- `for all using (auth.uid() = user_id)` policies implicitly reuse the USING
-- expression as the INSERT check. Any signed-in user could therefore insert
-- a row with their own user_id pointing at someone else's model: a run, a
-- saved model version, or an interview session on a model they cannot see.
-- Collaborator insert policies likewise checked only the model relationship,
-- not that the row's user_id was the caller.
--
-- Rules made explicit here, matching the intent already documented in 003 and
-- 021:
--   * sd_runs / sd_model_versions / sd_interview_sessions: insert only by the
--     model owner, or (runs and versions) an editor collaborator, and always
--     with user_id = auth.uid().
--   * sd_scenarios: the model owner can delete any scenario on their model
--     (matching the "model owner read" policy from 021 and the proposal
--     delete guard, which already assumed the owner could delete).
--
-- No table shapes change and existing rows are unaffected.

-- sd_runs ------------------------------------------------------------------
drop policy if exists "sd_runs: owner full access" on sd_runs;
create policy "sd_runs: owner full access"
  on sd_runs for all
  using (auth.uid() = user_id)
  with check (
    auth.uid() = user_id
    and exists (
      select 1 from sd_models m
      where m.id = model_id
        and (m.user_id = auth.uid() or sd_is_collaborator(m.id, 'editor'))
    )
  );

drop policy if exists "sd_runs: collaborator editor insert" on sd_runs;
create policy "sd_runs: collaborator editor insert"
  on sd_runs for insert
  with check (user_id = auth.uid() and sd_is_collaborator(model_id, 'editor'));

-- sd_model_versions ---------------------------------------------------------
drop policy if exists "sd_model_versions: owner full access" on sd_model_versions;
create policy "sd_model_versions: owner full access"
  on sd_model_versions for all
  using (auth.uid() = user_id)
  with check (
    auth.uid() = user_id
    and exists (
      select 1 from sd_models m
      where m.id = model_id
        and (m.user_id = auth.uid() or sd_is_collaborator(m.id, 'editor'))
    )
  );

drop policy if exists "sd_model_versions: collaborator editor insert" on sd_model_versions;
create policy "sd_model_versions: collaborator editor insert"
  on sd_model_versions for insert
  with check (user_id = auth.uid() and sd_is_collaborator(model_id, 'editor'));

-- sd_interview_sessions -----------------------------------------------------
drop policy if exists "sd_interview_sessions: owner full access" on sd_interview_sessions;
create policy "sd_interview_sessions: owner full access"
  on sd_interview_sessions for all
  using (auth.uid() = user_id)
  with check (
    auth.uid() = user_id
    and exists (
      select 1 from sd_models m
      where m.id = model_id and m.user_id = auth.uid()
    )
  );

-- sd_scenarios: owner can clean up any scenario on their own model ----------
drop policy if exists "sd_scenarios: model owner delete" on sd_scenarios;
create policy "sd_scenarios: model owner delete"
  on sd_scenarios for delete
  using (exists (select 1 from sd_models m where m.id = model_id and m.user_id = auth.uid()));
