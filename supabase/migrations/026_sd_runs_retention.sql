-- sd_runs: keep automatic runs to the newest 50 per model, and refuse a single
-- run whose results are huge.
--
-- Every run is saved (with the model snapshot and full results), so a model
-- that is run all day grew without limit. Rule after this migration:
--   * after a run is saved, the model's older AUTOMATIC runs beyond the newest
--     50 are deleted. A run is kept for ever if it is archived, has notes, or
--     has a name the person gave it. "Automatic" means: no label, or the label
--     the app writes itself ("<model> — 27 Dec 2026 — <seed>"), or a slider or
--     scenario run.
--   * a run whose results are over 25 MB (as stored) is refused with a plain
--     message instead of being written.
--
-- Not applied to old rows by this file: each model is trimmed the next time
-- one of its runs is saved. To trim everything at once, run
--   select sd_prune_runs(id) from sd_models;
-- No table shapes change.

create or replace function sd_prune_runs(p_model_id uuid, p_keep integer default 50)
returns integer language plpgsql security definer set search_path = public as $$
declare
  removed integer;
begin
  with automatic as (
    select id,
           row_number() over (order by run_at desc, id desc) as rn
      from sd_runs
     where model_id = p_model_id
       and archived = false
       and notes = ''
       and (
         run_label = ''
         or run_label ~ ' — [0-9]{2} [A-Za-z]{3,4} [0-9]{4} — -?[0-9]+$'
         or experiment_config->>'sourceType' in ('slider', 'scenario')
       )
  ),
  gone as (
    delete from sd_runs r using automatic a
     where r.id = a.id and a.rn > p_keep
    returning 1
  )
  select count(*) into removed from gone;
  return removed;
end;
$$;

-- Only the trigger below and the database owner call this.
revoke all on function sd_prune_runs(uuid, integer) from public, anon, authenticated;

create or replace function sd_runs_after_insert_prune()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform sd_prune_runs(new.model_id, 50);
  return null;
end;
$$;

drop trigger if exists sd_runs_prune on sd_runs;
create trigger sd_runs_prune
  after insert on sd_runs
  for each row execute function sd_runs_after_insert_prune();

create or replace function sd_runs_before_insert_size()
returns trigger language plpgsql as $$
begin
  if new.results is not null and pg_column_size(new.results) > 25 * 1024 * 1024 then
    raise exception 'sd_runs: this run is too large to save (over 25 MB of results). Record fewer variables or use a larger step.';
  end if;
  return new;
end;
$$;

drop trigger if exists sd_runs_size_cap on sd_runs;
create trigger sd_runs_size_cap
  before insert on sd_runs
  for each row execute function sd_runs_before_insert_size();
