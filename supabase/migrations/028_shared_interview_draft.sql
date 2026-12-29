-- Share the Interview's draft map with the model's collaborators, read-only.
--
-- sd_interview_sessions stays owner-only (migrations 006 and 023): its
-- transcript is a half-finished conversation, a different sharing question
-- from a finished model. What a collaborator needs is the picture the
-- interview has drawn so far, which is extracted_state (elements, links,
-- sections, boundary, purpose, assumptions). This function returns only that,
-- for the model's most recent session, and only to someone with access to
-- the model (owner, editor or viewer, the same test as comments).
--
-- It is the only way in. No policy is added to the table, so the transcript
-- cannot be read by a collaborator, and nothing here can write.

create or replace function sd_shared_interview_draft(p_model_id uuid)
returns table (extracted_state jsonb, updated_at timestamptz, formalised_at timestamptz)
language sql stable security definer set search_path = public as $$
  select s.extracted_state, s.updated_at, s.formalised_at
  from sd_interview_sessions s
  join sd_models m on m.id = s.model_id and m.user_id = s.user_id
  where s.model_id = p_model_id
    and sd_comment_role(p_model_id) is not null
  order by s.updated_at desc
  limit 1;
$$;

revoke execute on function sd_shared_interview_draft(uuid) from public, anon;
grant  execute on function sd_shared_interview_draft(uuid) to authenticated;
