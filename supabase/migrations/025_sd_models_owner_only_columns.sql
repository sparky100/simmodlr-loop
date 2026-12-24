-- sd_models: an editor collaborator may change a model's content, not who owns
-- it, who can see it, or whether it is locked.
--
-- Found by running the RLS tests against a real Postgres. 003's
-- "sd_models: collaborator editor update" policy has a USING clause and no
-- WITH CHECK, so Postgres applies the same test to the new row, and that test
-- (is this caller an editor of this model id?) cannot see which columns
-- changed. A signed-in editor could therefore, in a single UPDATE:
--   * set user_id to themselves, taking the model from its owner (who then has
--     no access) and gaining delete and publish rights;
--   * set is_public = true, listing the model in Public Models for every
--     signed-in user;
--   * set is_locked = false together with a content change, because 007's
--     lock check only looked at rows that were locked before AND after the
--     update.
--
-- Rules after this migration:
--   * user_id, is_public and is_locked change only when the caller is the
--     model's owner (old.user_id). Statements with no signed-in user (the SQL
--     editor, migrations, the service role) are not restricted.
--   * A locked model's content (model_json, name, description) cannot change
--     in that same statement even if it also unlocks the model. Unlock first,
--     then edit: the owner does this in two steps in the app already.
--
-- No table shapes change and existing rows are unaffected.

create or replace function sd_models_owner_only_columns()
returns trigger language plpgsql set search_path = public as $$
begin
  if auth.uid() is null or auth.uid() = old.user_id then
    return new;
  end if;
  if new.user_id is distinct from old.user_id then
    raise exception 'sd_models: only the owner can transfer a model';
  end if;
  if new.is_public is distinct from old.is_public then
    raise exception 'sd_models: only the owner can change whether a model is public';
  end if;
  if new.is_locked is distinct from old.is_locked then
    raise exception 'sd_models: only the owner can lock or unlock a model';
  end if;
  return new;
end;
$$;

drop trigger if exists sd_models_owner_only_columns on sd_models;
create trigger sd_models_owner_only_columns
  before update on sd_models
  for each row execute function sd_models_owner_only_columns();

create or replace function sd_models_lock_check()
returns trigger language plpgsql set search_path = public as $$
begin
  if old.is_locked and (
    new.model_json  is distinct from old.model_json or
    new.name        is distinct from old.name or
    new.description is distinct from old.description
  ) then
    raise exception 'sd_models: model is locked and cannot be edited';
  end if;
  return new;
end;
$$;
